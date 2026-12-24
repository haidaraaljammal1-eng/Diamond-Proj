import { writeFile, rename } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import {
  bindHttpJob,
  createHttpWorkerTransport,
  fetchJson,
  setServiceCredential,
} from "./transport/http.transport";
declare const DIAMOND_DISCOVERY_ONLY: boolean;
declare const DIAMOND_ACCEPTANCE: boolean;
const synthetic =
  typeof DIAMOND_DISCOVERY_ONLY !== "undefined" && DIAMOND_DISCOVERY_ONLY
    ? null
    : typeof DIAMOND_ACCEPTANCE !== "undefined" && DIAMOND_ACCEPTANCE
      ? null
      : (require("./windows-synthetic") as typeof import("./windows-synthetic"));
const office =
  typeof DIAMOND_ACCEPTANCE !== "undefined" && DIAMOND_ACCEPTANCE
    ? (require("./windows-acceptance") as typeof import("./windows-acceptance"))
    : null;
import type { TarsPortalJob } from "@prisma/client";

const allowed = {
  TARS: [
    "LOGIN",
    "EGRESS_CHECK",
    "CREATE_RENTAL",
    "UPDATE_RENTAL",
    "RETURN_RENTAL",
    "SETTLE_RENTAL",
    "CANCEL_RENTAL",
    "PULL_FINES",
  ],
  SALIK: [] as string[],
};
export async function run(
  device: string,
  mode: string,
  key: string,
  file: string,
  signal: AbortSignal,
  probe: () => Promise<void>,
) {
  if (office && (mode === "DEMO" || !office.lookupBound())) throw Error("DEMO_REJECTED");
  if (!synthetic && !office && mode !== "DISCOVERY") throw Error("DISCOVERY_ONLY");
  setServiceCredential(key);
  const workerId = process.env.DIAMOND_INSTANCE!;
  const http = createHttpWorkerTransport();
  const status = {
    device,
    mode,
    workerId,
    version: "1.0.0-rc.6.1.3",
    connectivity: "STARTING",
    lastHeartbeat: "",
    browser: "PENDING",
    region: "UNVERIFIED",
    session: "NO_SESSION",
    job: "IDLE",
    ok: 0,
    failed: 0,
    uncertain: 0,
    error: "",
    updated: "",
    activity: [] as string[],
    memoryMB: 0,
  };
  let writing = Promise.resolve();
  function save() {
    writing = writing.then(async () => {
      status.updated = new Date().toISOString();
      status.memoryMB = Math.round(process.memoryUsage().rss / 1048576);
      status.activity = [
        ...status.activity.slice(-15),
        [status.updated, status.connectivity, status.job, status.error].join(" "),
      ];
      await writeFile(file + ".tmp", JSON.stringify(status));
      await rename(file + ".tmp", file);
    });
    return writing;
  }
  async function execute(job: TarsPortalJob, company: number) {
    if (
      !synthetic ||
      mode !== "DEMO" ||
      !Number.isSafeInteger(company) ||
      job.companyId !== company ||
      !allowed[job.portal]?.includes(job.kind) ||
      job.lockedBy !== workerId ||
      job.status !== "RUNNING" ||
      !job.dedupeKey.startsWith("uae-demo:") ||
      !/^([a-f0-9]{8}-([a-f0-9]{4}-){3}[a-f0-9]{12})$/i.test(job.id)
    )
      throw Error();
    synthetic.bindDemoPortal(job);
    bindHttpJob(job.id);
    status.job = job.kind;
    await save();
    let acknowledged = false;
    const transport: typeof http = {
      ...http,
      async heartbeat(id, owner) {
        const valid = !signal.aborted && (await http.heartbeat(id, owner));
        if (valid) status.lastHeartbeat = new Date().toISOString();
        else status.connectivity = "LEASE_LOST";
        await save();
        return valid;
      },
      async recordSubmissionIntent(id, owner, input) {
        if (signal.aborted || !(await http.heartbeat(id, owner))) throw Error();
        await http.recordSubmissionIntent!(id, owner, input);
        if (signal.aborted) throw Error();
      },
      async setPortalSessionStatus(company, portal, owner, patch) {
        await http.setPortalSessionStatus!(company, portal, owner, patch);
        status.session = portal + " " + patch.sessionStatus;
        await save();
      },
      async markWaitingOtp(id, owner, destination) {
        const pending = await http.markWaitingOtp!(id, owner, destination);
        status.job = "STAFF_OTP";
        await save();
        return pending;
      },
      async complete(input) {
        acknowledged = await http.complete(input);
        if (acknowledged) {
          status.ok++;
          if (job.kind === "EGRESS_CHECK") status.region = "SYNTHETIC_ONLY";
        }
        return acknowledged;
      },
      async fail(input) {
        const uncertain =
          !!synthetic?.readPortalSubmissionIntent(job) || input.errorCode === "UNKNOWN_OUTCOME";
        acknowledged = await http.fail(
          uncertain ? { ...input, errorCode: "UNKNOWN_OUTCOME", retry: false } : input,
        );
        if (acknowledged) {
          status.failed++;
          if (uncertain) status.uncertain++;
          status.error = uncertain ? "UNKNOWN_OUTCOME" : "FLOW_FAILED";
          if (job.kind === "EGRESS_CHECK") status.region = "DEMO_FAILED";
        }
        return acknowledged;
      },
      async pauseWaitingInput(id, owner, input) {
        acknowledged = await http.pauseWaitingInput!(id, owner, input);
        if (acknowledged) status.error = "WAITING_INPUT";
        return acknowledged;
      },
    };
    try {
      await synthetic.createWorkerRunner({ transport, workerId }).processJob(job);
    } finally {
      if (!acknowledged) {
        status.error = "ACK_MISSING";
        if (synthetic?.readPortalSubmissionIntent(job)) status.uncertain++;
      }
      bindHttpJob();
      status.job = "IDLE";
      await synthetic?.shutdownBrowserContexts();
      await save();
    }
  }
  let nextSalik = 0;
  let salikAbort: AbortController | undefined;
  let salikTask: Promise<void> | undefined;
  signal.addEventListener("abort", () => {
    salikAbort?.abort();
    void office?.shutdownSalik();
  }, { once: true });
  let failures = 0,
    checked = 0;
  signal.addEventListener("abort", () => void synthetic?.shutdownBrowserContexts(), { once: true });
  while (!signal.aborted) {
    if (status.browser !== "OK" || Date.now() - checked > 300000) {
      try {
        await probe();
        status.browser = "OK";
        checked = Date.now();
      } catch {
        status.browser = "FAILED";
      }
    }
    const result = await fetchJson("/device-health", {
      method: "POST",
      idempotencyKey: crypto.randomUUID(),
      body: JSON.stringify({
        workerId,
        mode,
        version: status.version,
        browser: status.browser,
        ok: status.ok,
        failed: status.failed,
        uncertain: status.uncertain,
      }),
    });
    const data = (
      result.body as {
        data?: { accepted: boolean; poll: boolean; salik?: boolean; company: number };
      } | null
    )?.data;
    if (result.ok && data?.accepted === true) {
      failures = 0;
      status.connectivity = "ONLINE";
      status.lastHeartbeat = new Date().toISOString();
      if (["AUTH_DENIED", "API_UNAVAILABLE"].includes(status.error)) status.error = "";
      if (
        office &&
        mode === "LIVE_READ_ONLY" &&
        data.poll === true &&
        status.browser === "OK" &&
        (status.job === "IDLE" || status.job === "SALIK_READ") &&
        !signal.aborted
      ) {
        try {
          const { job } = await http.claim(workerId);
          if (job && !signal.aborted) {
            if (status.job === "SALIK_READ") {
              salikAbort?.abort();
              await salikTask?.catch(() => {});
              bindHttpJob();
              status.job = "IDLE";
            }
            if (
              job.companyId !== data.company ||
              job.lockedBy !== workerId ||
              job.status !== "RUNNING" ||
              office.officeAllows(job, { device, company: data.company }) !== "read"
            ) {
              await http.fail({
                jobId: job.id,
                workerId,
                attempt: job.attempt,
                errorCode: "REAL_MUTATION_NOT_AUTHORIZED",
                retry: false,
              });
              status.failed++;
              status.error = "REAL_MUTATION_NOT_AUTHORIZED";
            } else {
              bindHttpJob(job.id);
              status.job = job.kind;
              await save();
              await office
                .createWorkerRunner({ transport: http, workerId, boundDeviceId: device })
                .processJob(job);
              status.job = "IDLE";
            }
          }
        } catch {
          status.error = "READ_INTERRUPTED";
          status.browser = "PENDING";
        } finally {
          bindHttpJob();
          if (status.job !== "SALIK_READ") status.job = "IDLE";
        }
      }
      if (
        office &&
        mode === "LIVE_READ_ONLY" &&
        data.salik &&
        status.browser === "OK" &&
        !signal.aborted &&
        Date.now() >= nextSalik &&
        status.job === "IDLE" &&
        !salikTask
      ) {
        nextSalik = Date.now() + 60_000;
        salikAbort = new AbortController();
        const salikSignal = AbortSignal.any([signal, salikAbort.signal]);
        bindHttpJob();
        status.job = "SALIK_READ";
        await save();
        salikTask = office
          .pollSalik(workerId, salikSignal)
          .then(() => {
            if (status.error === "SALIK_READ_FAILED") status.error = "";
          })
          .catch(() => {
            status.error = "SALIK_READ_FAILED";
          })
          .finally(() => {
            bindHttpJob();
            status.job = "IDLE";
            salikTask = undefined;
            salikAbort = undefined;
          });
      }
      if (
        synthetic &&
        mode === "DEMO" &&
        data.poll === true &&
        status.browser === "OK" &&
        !signal.aborted
      ) {
        try {
          const { job } = await http.claim(workerId);
          if (job && !signal.aborted) await execute(job, data.company);
        } catch {
          status.error = "DEMO_INTERRUPTED";
          status.browser = "PENDING";
        }
      }
    } else {
      failures++;
      status.connectivity = "OFFLINE";
      status.error = [401, 403].includes(result.status) ? "AUTH_DENIED" : "API_UNAVAILABLE";
    }
    await save();
    await sleep(
      mode === "DEMO" && !failures
        ? 1000
        : Math.min(30000, 5000 * 2 ** Math.min(3, failures)) + Math.random() * 800,
      undefined,
      { signal },
    ).catch(() => {});
  }
  await office?.shutdownSalik();
  await synthetic?.shutdownBrowserContexts();
}
