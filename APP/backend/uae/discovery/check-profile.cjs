// Structure only. Does not connect, import observations or activate a worker.
const fs = require("node:fs"),
  assert = require("node:assert/strict");
const template = require("./portal.template.json");
let missing = 0;
function check(obj, shape, section = "") {
  assert(obj && typeof obj === "object" && !Array.isArray(obj));
  assert.deepEqual(Object.keys(obj).sort(), Object.keys(shape).sort());
  for (const [key, expected] of Object.entries(shape)) {
    const v = obj[key];
    if (v === expected) {
      missing++;
      continue;
    }
    if (expected === null) {
      assert(
        Number.isSafeInteger(v) && v > 0 && v <= (key === "challengeSeconds" ? 180 : 4 * 1024 * 1024),
      );
      continue;
    }
    if (typeof expected === "object") {
      check(v, expected, key);
      continue;
    }
    assert(
      typeof v === "string" &&
        v.trim() === v &&
        v.length <= 240 &&
        !/[\r\n\x00]|(?:bearer|cookie|secret|token)=/i.test(v),
    );
    if (section === "trusted") {
      const u = new URL(v);
      assert(
        u.origin === v && u.protocol === "https:" && /^[a-z][a-z0-9.-]+\.[a-z]{2,}$/i.test(u.hostname),
      );
    } else if (section === "paths") assert(/^\/(?!\/)[\w/-]*$/.test(v));
    else if (key === "accepted")
      assert(v.split(",").every((m) => ["application/pdf", "image/png", "image/jpeg"].includes(m)));
    else assert(!/https?:|@|[0-9]{6}|data-testid|[{};]/i.test(v));
  }
}
try {
  const file = process.argv[2];
  assert(fs.statSync(file).size <= 65536);
  check(JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")), template);
  console.log("Structure valid. Unfilled fields", missing, ". No live authorization.");
  if (missing) process.exitCode = 2;
} catch {
  console.error("Invalid discovery record. No observations printed.");
  process.exitCode = 1;
}
