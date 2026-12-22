import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const backendRoot = join(dirname(fileURLToPath(import.meta.url)), "../..");
const repoRoot = join(backendRoot, "..");

test("official Docker build stages set a 4096 MB Node heap", () => {
  const backend = readFileSync(join(backendRoot, "Dockerfile"), "utf8");
  const backendBuild = backend.split("AS build")[1]?.split("FROM")[0] ?? "";
  assert.match(backendBuild, /NODE_OPTIONS=--max-old-space-size=4096/);
  const backendRunner = backend.split("AS runner")[1] ?? "";
  assert.equal(/NODE_OPTIONS/.test(backendRunner), false);

  const frontend = readFileSync(join(repoRoot, "frontend/Dockerfile"), "utf8");
  for (const stage of ["AS deps", "AS build"]) {
    const chunk = frontend.split(stage)[1]?.split("FROM")[0] ?? "";
    assert.match(chunk, /NODE_OPTIONS=--max-old-space-size=4096/);
  }
  const frontendRunner = frontend.split("AS runner")[1] ?? "";
  assert.equal(/NODE_OPTIONS/.test(frontendRunner), false);
});