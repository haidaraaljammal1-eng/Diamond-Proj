import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("http worker startup rejects database credentials and drops master secrets", () => {
  const main = readFileSync(new URL("../../src/tars-worker/main.ts", import.meta.url), "utf8");
  assert.match(main, /HTTP TARS worker must not receive DATABASE_URL/);
  assert.match(main, /delete process\.env\.TARS_SECRET_KEY/);
  assert.match(main, /delete process\.env\.AUTH_SECRET/);
  assert.match(main, /config\.transport === "http" \? null : await buildWorkerDbApp/);
});