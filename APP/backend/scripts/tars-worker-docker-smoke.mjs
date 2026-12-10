#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const compose = path.join(root, "deploy", "docker-compose.tars-worker.yml");
const envExample = path.join(root, "deploy", "tars-worker.env.example");

const config = spawnSync(
  "docker",
  ["compose", "-f", compose, "--profile", "remote-uae", "config"],
  { cwd: path.join(root, "deploy"), encoding: "utf8" },
);
if (config.status !== 0) {
  console.error(config.stderr || config.stdout);
  process.exit(config.status ?? 1);
}
if (!config.stdout.includes("tars-worker-http")) {
  console.error("docker compose config missing remote-uae profile service");
  process.exit(1);
}
console.log("docker compose tars-worker: OK");
console.log(`env example: ${envExample}`);
process.exit(0);