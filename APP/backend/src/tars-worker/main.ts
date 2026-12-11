import { env } from "src/config/env";
import { getTarsPortalConfig } from "src/modules/integrations/tars-portal/tars-portal.config";
import { createTarsFinesCycle } from "src/modules/integrations/tars-portal/fines/tars-fines.cycle";
import { createWorkerId } from "src/tars-worker/worker-id";
import { createWorkerRunner } from "src/tars-worker/runner";
import { shutdownBrowserContexts } from "src/tars-worker/browser/context-manager";
import {
  buildWorkerDbApp,
  createDbWorkerTransport,
} from "src/tars-worker/transport/db.transport";
import { createHttpWorkerTransport } from "src/tars-worker/transport/http.transport";

async function main(): Promise<void> {
  process.env.SCHEDULER_ENABLED = "false";
  const config = getTarsPortalConfig();
  if (config.transport === "http") {
    if (process.env.DATABASE_URL?.trim()) {
      throw new Error("HTTP TARS worker must not receive DATABASE_URL");
    }
    delete process.env.TARS_SECRET_KEY;
    delete process.env.AUTH_SECRET;
  }
  const workerId = createWorkerId();
  const concurrency = config.concurrency;
  let stopping = false;

  const dbApp = config.transport === "http" ? null : await buildWorkerDbApp();
  const transport =
    config.transport === "http" ? createHttpWorkerTransport() : createDbWorkerTransport(dbApp!);

  const finesCycle =
    dbApp && config.finesEnabled ? createTarsFinesCycle(dbApp) : null;
  const finesPollMs = env.TARS_FINES_PULL_INTERVAL_HOURS * 60 * 60 * 1000;
  const lifecyclePollMs = env.TARS_LIFECYCLE_POLL_INTERVAL_MS;
  let lastFinesPollAt = 0;
  let lastLifecyclePollAt = 0;
  let lastEgressScheduleAt = Date.now();
  let lifecycleInFlight = false;

  const runner = createWorkerRunner({
    transport,
    workerId,
    prisma: dbApp?.prisma,
    app: dbApp ?? undefined,
    notify: dbApp?.notify,
    log: (msg, meta) => {
      process.stdout.write(`${JSON.stringify({ msg, workerId, ...meta })}\n`);
    },
  });

  const shutdown = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    process.stdout.write(`${JSON.stringify({ msg: "tars-worker shutting down", signal, workerId })}\n`);
    await shutdownBrowserContexts();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));

  process.stdout.write(
    `${JSON.stringify({ msg: "tars-worker started", workerId, concurrency, transport: config.transport })}\n`,
  );

  const scheduleEgress = async () => {
    if (dbApp) {
      const { runPortalEgressMaintenanceIfDue } = await import(
        "src/modules/integrations/tars-portal/portal-egress.scheduler"
      );
      await runPortalEgressMaintenanceIfDue(dbApp.prisma, true);
      return;
    }
    if (transport.scheduleEgressChecks) await transport.scheduleEgressChecks();
  };
  void scheduleEgress().catch((err) => {
    process.stdout.write(
      `${JSON.stringify({ msg: "tars-egress schedule failed", workerId, error: String(err) })}\n`,
    );
  });

  while (!stopping) {
    if (config.finesEnabled && Date.now() - lastFinesPollAt >= finesPollMs) {
      lastFinesPollAt = Date.now();
      const runCycle = finesCycle
        ? () => finesCycle.runTarsFinesCycle()
        : () =>
            "runFinesCycle" in transport && typeof transport.runFinesCycle === "function"
              ? transport.runFinesCycle()
              : Promise.resolve();
      void Promise.resolve(runCycle()).catch((err) => {
        process.stdout.write(
          `${JSON.stringify({ msg: "tars-fines cycle failed", workerId, error: String(err) })}\n`,
        );
      });
    }
    if (!lifecycleInFlight && Date.now() - lastLifecyclePollAt >= lifecyclePollMs) {
      lastLifecyclePollAt = Date.now();
      lifecycleInFlight = true;
      const runLifecycle =
        dbApp != null
          ? async () => {
              const { createTarsLifecycleCycle } = await import(
                "src/modules/integrations/tars/tars-lifecycle.cycle"
              );
              return createTarsLifecycleCycle(dbApp).runTarsCycle();
            }
          : () =>
              "runLifecycleCycle" in transport &&
              typeof transport.runLifecycleCycle === "function"
                ? transport.runLifecycleCycle()
                : Promise.resolve();
      void Promise.resolve(runLifecycle())
        .catch((err) => {
          process.stdout.write(
            `${JSON.stringify({ msg: "tars-lifecycle cycle failed", workerId, error: String(err) })}\n`,
          );
        })
        .finally(() => {
          lifecycleInFlight = false;
        });
    }
    if (Date.now() - lastEgressScheduleAt >= 60 * 60 * 1000) {
      lastEgressScheduleAt = Date.now();
      void scheduleEgress().catch(() => undefined);
    }
    const workers = Array.from({ length: concurrency }, () => runner.runOnce());
    const results = await Promise.all(workers);
    if (!results.some(Boolean)) {
      await new Promise((r) => setTimeout(r, 1500));
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});