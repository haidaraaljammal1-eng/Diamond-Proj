import { getTarsPortalConfig } from "src/modules/integrations/tars-portal/tars-portal.config";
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
  const workerId = createWorkerId();
  const concurrency = config.concurrency;
  let stopping = false;

  const transport =
    config.transport === "http"
      ? createHttpWorkerTransport()
      : createDbWorkerTransport(await buildWorkerDbApp());

  const runner = createWorkerRunner({
    transport,
    workerId,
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

  while (!stopping) {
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