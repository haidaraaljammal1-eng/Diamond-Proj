import { fixtureDocuments } from "tests/fixtures/uae-documents";
import { env } from "src/config/env";
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, readFileSync, mkdtempSync, mkdirSync } from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";
import { setTimeout as sleep } from "node:timers/promises";
import { hashToken } from "src/lib/security/tokens";
import { companyId } from "tests/helpers/operating-company";
import { buildWorkerDbApp } from "src/tars-worker/transport/db.transport";
import { startFakeTarsPortal } from "tests/fixtures/fake-tars-portal/server";
import { createPortalJobQueue } from "src/modules/integrations/tars-portal/portal-job.queue";
import { createPortalAccountService } from "src/modules/integrations/tars-portal/portal-account.service";
import {
  currentChallenge,
  storeStaffLoginOtp,
} from "src/modules/integrations/tars-portal/portal-login-otp";
import { typedPayload } from "tests/fixtures/uae-create";
import type { TarsPortalJobKind } from "@prisma/client";

test("packaged host to Fastify, Postgres and fixed synthetic portal", async () => {
  assert.equal(process.env.NODE_ENV, "test");
  assert.equal(process.env.RUN_INTEGRATION, "true");
  assert.equal(new URL(process.env.DATABASE_URL!).hostname, "127.0.0.1");
  assert.equal(new URL(process.env.DATABASE_URL!).pathname, "/haidara_test");
  assert.ok(
    env.TARS_SECRET_KEY.trim().length >= 32,
    "preload tests/helpers/integration-bootstrap.ts (or set TARS_SECRET_KEY ≥32 chars before Node starts)",
  );
  delete process.env.TARS_LEGACY_FIXTURES;
  process.env.TARS_UAE_SYNTHETIC = "true";
  const root = path.resolve(
    process.env.DIAMOND_TEST_PAYLOAD ?? "../../../Diamond-UAE-Worker-1.0.0-rc.5/payload",
  );
  const scm = process.env.DIAMOND_TEST_SCM === "true";
  if (!scm && existsSync(path.join(root, "acceptance-only"))) {
    assert.fail(
      `console-demo packaged test cannot use acceptance-only payload (${root}); use a dev extraction without acceptance-only (default rc.5 payload) or DIAMOND_TEST_SCM=true after Install.ps1`,
    );
  }
  const home = scm
    ? path.join(process.env.ProgramData!, "DiamondUAEWorker")
    : mkdtempSync(path.join(tmpdir(), "Diamond test "));
  if (scm) {
    assert.ok(
      !existsSync(path.join(home, "config.json")),
      "SCM acceptance requires a fresh staged install",
    );
  } else mkdirSync(path.join(home, "state"));
  const device = scm ? readFileSync(path.join(home, "device.txt"), "utf8").trim() : randomUUID(),
    prefix = "cxk_" + randomBytes(4).toString("hex"),
    key = prefix + "." + randomBytes(24).toString("hex");

  const app = await buildWorkerDbApp(),
    db = app.prisma;
  const portal = await startFakeTarsPortal(18787);
  const ui = process.env.DIAMOND_STAFF_BROWSER === "true" && !scm;
  let staff: Awaited<ReturnType<typeof import("./fixtures/uae-staff-ui").staffBrowser>> | undefined;
  let child: ReturnType<typeof spawn> | undefined;
  try {
    const company = await companyId(db, "ELITE");
    process.env.TARS_UAE_DEVICES = JSON.stringify([{ device, prefix, company, mode: "DEMO" }]);
    await db.apiKey.create({
      data: {
        name: "synthetic-" + prefix,
        prefix,
        secretHash: hashToken(key),
        scopes: ["tars.worker"],
        allBranches: true,
      },
    });
    const accounts = createPortalAccountService(db),
      queue = createPortalJobQueue(db);
    for (const kind of ["TARS"] as const) {
      await accounts.upsertAccount(company, kind, { enabled: true, dryRun: false });
      await accounts.setCredentials(company, kind, {
        username: "synthetic",
        password: "synthetic",
      });
    }
    const url = await app.listen({ port: ui ? 56961 : 0, host: "127.0.0.1" });
    if (ui) staff = await (await import("./fixtures/uae-staff-ui")).staffBrowser(db, company);
    execFileSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-Command",
        `Add-Type -AssemblyName System.Security
    $cfg=[Console]::In.ReadToEnd()|ConvertFrom-Json
    $cfg.Secret=[Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Protect([Text.Encoding]::Unicode.GetBytes($cfg.Secret),$null,'LocalMachine'))
    [IO.File]::WriteAllText((Join-Path $PWD 'config.json'),($cfg|ConvertTo-Json -Compress))`,
      ],
      {
        cwd: home,
        input: JSON.stringify({
          Device: device,
          Mode: "DEMO",
          Url: url + "/api/v1/tars-worker",
          Secret: key,
        }),
      },
    );
    let exit: Promise<any[]> | undefined;
    if (scm) {
      execFileSync("sc.exe", ["start", "DiamondUAEWorker"]);
    } else {
      child = spawn(path.join(root, "host.exe"), ["--console-demo", home], {
        cwd: root,
        windowsHide: true,
        stdio: ["pipe", "ignore", "ignore"],
      });
      exit = once(child, "exit");
    }
    const file = path.join(home, "state", "health.json");
    const health = () => (existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {});
    async function run(
      kind: TarsPortalJobKind,
      channel: "TARS" | "SALIK" = "TARS",

      uncertain = false,
    ) {
      const create = kind === "CREATE_RENTAL";
      const id = randomUUID();
      const payload = create
        ? typedPayload({
            additionalDriver: { name: "Test Driver", nationality: "Test", license: "SYN-2" },
            company: { companyId: company, companyCode: "ELITE" },
            contract: { contractId: id, contractNumber: "P8-TEST" },
          })
        : {
            externalRentalDid: "did-fake-P8-TEST",
            endDate: "2026-12-16",
            amount: "25",
            mileage: 120,
            rangeFrom: "2026-06-15T00:00:00Z",
            rangeTo: "2026-06-16T00:00:00Z",
          };
      if (create) await fixtureDocuments(app, company, id);
      const job = await queue.enqueue({
        companyId: company,
        portal: channel,
        kind,
        dedupeKey: "uae-demo:" + id,
        contractId: create ? id : null,
        contractNumber: "P8-TEST",
        stage: null,
        maxAttempts: 1,
        payload: {
          ...payload,
          portalBaseUrl: "https://example.invalid",
          ...(uncertain
            ? {
                submissionIntent: {
                  phase: "UPDATE",
                  recordedAt: new Date().toISOString(),
                },
              }
            : {}),
        },
      });
      const deadline = Date.now() + 95000;
      let sent = false;
      while (Date.now() < deadline) {
        await sleep(350);
        if (child) assert.equal(child.exitCode, null, "Host exited");
        const row = await db.tarsPortalJob.findUniqueOrThrow({ where: { id: job.id } });
        const account = await accounts.getAccount(company, channel);
        if (!sent && (row.status === "WAITING_OTP" || account?.sessionStatus === "WAITING_OTP")) {
          assert.equal(create, false);
          const challenge = await currentChallenge(db, company, channel);
          assert.ok(challenge);
          if (staff) await staff.submit();
          else await storeStaffLoginOtp(db, company, channel, "123456", challenge.challengeId);
          sent = true;
        }
        if (!["QUEUED", "RUNNING", "WAITING_OTP"].includes(row.status)) {
          console.log("CASE", kind, channel, row.status, row.errorCode ?? "OK", sent ? "OTP" : "");
          assert.equal(row.status, uncertain ? "FAILED" : "SUCCEEDED");
          if (uncertain) assert.equal(row.errorCode, "UNKNOWN_OUTCOME");
          if (create) assert.equal(sent, false);
          if (kind === "EGRESS_CHECK") {
            assert.ok(row.evidenceKey);
            const html = readFileSync(
              path.join(env.FILE_STORAGE_DIR, "tars-evidence", row.evidenceKey, "page.html"),
              "utf8",
            );
            assert.match(html, /^<p>Synthetic checkpoint [a-z/]+<\/p>$/);
          }
          if (kind.endsWith("_RENTAL")) assert.ok((row.payload as any).submissionIntent);
          return row.result as Record<string, unknown>;
        }
      }
      throw Error("Timeout " + kind + " " + health().error + " " + health().job);
    }
    await run("EGRESS_CHECK");
    await run("LOGIN");
    assert.equal((await run("LOGIN")).reused, true);
    assert.equal((await run("CREATE_RENTAL", "TARS")).externalRentalDid, "did-fake-P8-TEST");
    for (const op of ["UPDATE_RENTAL", "RETURN_RENTAL", "SETTLE_RENTAL", "CANCEL_RENTAL"] as const)
      await run(op);
    const fines = await run("PULL_FINES");
    assert.ok(Number(fines.created ?? 0) + Number(fines.duplicated ?? 0) > 0);
    await run("UPDATE_RENTAL", "TARS", true);
    const uncertainDeadline = Date.now() + 8_000;
    while (Date.now() < uncertainDeadline && health().uncertain !== 1) {
      await sleep(250);
    }
    assert.equal(health().uncertain, 1);
    assert.equal(health().ok, 10);
    assert.ok(!readFileSync(file, "utf8").includes(key));
    if (child) {
      child.stdin!.end();
      assert.equal((await exit!)[0], 0);
    } else {
      const acceptance = spawn(
        "powershell.exe",
        ["-NoProfile", "-File", path.join(root, "Acceptance.ps1"), "-RestartCheck", "-CrashCheck"],
        { stdio: "inherit" },
      );
      // Keep the API event loop responsive while the SCM checks poll it.
      assert.equal((await once(acceptance, "exit"))[0], 0);
    }
  } finally {
    if (scm)
      execFileSync("powershell.exe", ["-NoProfile", "-Command", "Stop-Service DiamondUAEWorker"]);
    child?.stdin?.end();
    if (child && child.exitCode === null) {
      await sleep(1500);
      if (child.exitCode === null) child.kill();
    }
    await staff?.close();
    await portal.close();
    await app.close();
  }
});
