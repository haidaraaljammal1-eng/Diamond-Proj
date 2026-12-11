#!/usr/bin/env node
/**
 * Build standalone HTTP TARS worker image and prove it starts without DATABASE_URL
 * or backend master secrets (smoke only — no live portal).
 */
import { spawn, spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const backendRoot = path.join(root, "APP", "backend");
const compose = path.join(root, "deploy", "docker-compose.tars-worker.yml");
const envExample = path.join(root, "deploy", "tars-worker.env.example");
const image = process.env.TARS_WORKER_IMAGE?.trim() || "diamond-tars-worker:latest";

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: "utf8", shell: true, ...opts });
  if (r.status !== 0) {
    process.stderr.write(r.stderr || r.stdout || "");
    process.exit(r.status ?? 1);
  }
  return r.stdout ?? "";
}

const composeConfig = run("docker", ["compose", "-f", compose, "--profile", "remote-uae", "config"], {
  cwd: path.join(root, "deploy"),
});
if (!composeConfig.includes("tars-worker-http")) {
  console.error("docker compose config missing remote-uae profile service");
  process.exit(1);
}

run("docker", ["build", "-f", "Dockerfile.worker", "-t", image, "."], { cwd: backendRoot });

const workerJwt = "docker-smoke-worker-only-jwt-secret-32c!!";
const baseEnv = [
  "-e",
  "SCHEDULER_ENABLED=false",
  "-e",
  "TARS_WORKER_STANDALONE=true",
  "-e",
  "TARS_WORKER_TRANSPORT=http",
  "-e",
  "TARS_PORTAL_ENABLED=true",
  "-e",
  "TARS_SECRET_KEY=docker-smoke-worker-placeholder-secret-32",
  "-e",
  "TARS_WORKER_API_URL=http://127.0.0.1:9/api/v1/tars-worker",
  "-e",
  "TARS_WORKER_API_KEY=smoke.cxk_smoke_key_for_docker_only",
  "-e",
  "JWT_ACCESS_SECRET=" + workerJwt,
  "-e",
  "JWT_REFRESH_SECRET=" + workerJwt,
  "-e",
  "COOKIE_SECRET=" + workerJwt,
  "-e",
  "TWO_FACTOR_ENCRYPTION_KEY=" + workerJwt,
  "-e",
  "FILE_STORAGE_DIR=/tmp/tars-evidence",
];

const rejectDb = spawnSync(
  "docker",
  [
    "run",
    "--rm",
    ...baseEnv,
    "-e",
    "DATABASE_URL=postgresql://reject@localhost:5432/nope",
    image,
  ],
  { encoding: "utf8", shell: true, timeout: 60_000 },
);
if (rejectDb.status === 0) {
  console.error("expected HTTP worker to reject DATABASE_URL");
  process.exit(1);
}
if (!`${rejectDb.stderr}${rejectDb.stdout}`.includes("DATABASE_URL")) {
  console.error("worker did not fail on DATABASE_URL as expected");
  process.exit(1);
}

await new Promise((resolve, reject) => {
  const child = spawn(
    "docker",
    ["run", "--rm", ...baseEnv, image],
    { shell: true },
  );
  let buf = "";
  const onData = (chunk) => {
    buf += chunk.toString();
    if (buf.includes("tars-worker started") && buf.includes('"transport":"http"')) {
      child.kill("SIGTERM");
    }
  };
  child.stdout.on("data", onData);
  child.stderr.on("data", onData);
  child.on("error", reject);
  child.on("close", (code, signal) => {
    if (buf.includes("tars-worker started")) {
      resolve();
      return;
    }
    reject(new Error(`worker smoke failed (code=${code} signal=${signal}): ${buf.slice(0, 800)}`));
  });
  globalThis.setTimeout(() => {
    child.kill("SIGTERM");
    reject(new Error(`timeout waiting for worker startup log: ${buf.slice(0, 800)}`));
  }, 90_000);
});

console.log("docker tars-worker-http image: OK");
console.log(`env example: ${envExample}`);