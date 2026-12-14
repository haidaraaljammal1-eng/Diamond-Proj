// Offline only. No portal URL, arbitrary notes, credential fields or page content.
const fs = require("node:fs");
const assert = require("node:assert/strict");
const steps = [
  "login",
  "staff-otp",
  "renter-otp",
  "human-verification",
  "session-expiry",
  "agency",
  "create",
  "modify",
  "return",
  "closure",
  "settlement",
  "cancellation",
  "traffic-fines",
  "salik",
  "success",
  "validation-error",
  "uncertain-outcome",
  "reconciliation",
];
const enums = {
  status: ["unobserved", "observed", "blocked", "out-of-scope"],
  challenge: ["unknown", "none", "staff-otp", "renter-otp", "captcha", "other-human"],
  boundary: ["unknown", "read", "human-only", "possible-mutation", "irreversible"],
  indicator: [
    "unknown",
    "visible-state",
    "receipt",
    "reference",
    "error",
    "session-ended",
  ],
  recovery: ["unknown", "lookup", "receipt-check", "human-review", "stop"],
  review: ["pending", "recheck", "reviewed"],
};
const template = steps.map((step) => ({
  step,
  ...Object.fromEntries(
    Object.entries(enums).map(([field, choices]) => [field, choices[0]]),
  ),
}));
function validate(records) {
  assert(Array.isArray(records) && records.length === steps.length);
  for (const [index, entry] of records.entries()) {
    assert(entry.step === steps[index]);
    assert.deepEqual(Object.keys(entry).sort(), Object.keys(template[index]).sort());
    for (const [field, choices] of Object.entries(enums))
      assert(choices.includes(entry[field]));
    if (entry.review === "reviewed") {
      assert(entry.status !== "unobserved");
      if (entry.status === "observed")
        assert(entry.boundary !== "unknown" && entry.recovery !== "unknown");
    }
  }
}
try {
  const [action, file] = process.argv.slice(2);
  if (action === "init") {
    fs.writeFileSync(file, JSON.stringify(template, null, 2) + "\n", { flag: "wx" });
    console.log("Created blank worksheet. Keep observations outside source control.");
  } else if (action === "check") {
    assert(fs.statSync(file).size <= 32768);
    const records = JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
    validate(records);
    const remaining = records.filter((entry) => entry.review !== "reviewed").length;
    console.log("Structure valid. Pending review", remaining, "of", steps.length);
    if (remaining) process.exitCode = 2;
  } else if (action === "choices") console.log(JSON.stringify(enums, null, 2));
  else throw Error();
} catch {
  console.error("Worksheet rejected. Use init <new-file>, choices, or check <file>.");
  process.exitCode = 1;
}
