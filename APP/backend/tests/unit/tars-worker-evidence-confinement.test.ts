import { test, before } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, existsSync, readFileSync } from "node:fs";
import { rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const JOB_ID = "3f6b8f9e-1a2b-4c5d-8e9f-0a1b2c3d4e5f";
const OTHER_JOB_ID = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";

process.env.FILE_STORAGE_DIR = mkdtempSync(path.join(os.tmpdir(), "tars-evidence-confine-"));

let parseEvidenceKeyJobId: (key: string) => string | null;
let createService: typeof import("src/modules/integrations/tars-portal/routes/external/v1/tars-worker/worker-http.service").createTarsWorkerHttpService;

before(async () => {
  ({ parseEvidenceKeyJobId } = await import(
    "src/modules/integrations/tars-portal/routes/external/v1/tars-worker/evidence-key"
  ));
  ({ createTarsWorkerHttpService: createService } = await import(
    "src/modules/integrations/tars-portal/routes/external/v1/tars-worker/worker-http.service"
  ));
});

test("parser accepts worker-generated keys and extracts the job id", () => {
  assert.equal(parseEvidenceKeyJobId(`${JOB_ID}-login-ok-1`), JOB_ID);
  assert.equal(parseEvidenceKeyJobId(`${JOB_ID}-egress-0`), JOB_ID);
  assert.equal(parseEvidenceKeyJobId(`${JOB_ID}-create-dry-2`), JOB_ID);
  assert.equal(parseEvidenceKeyJobId(`${JOB_ID.toUpperCase()}-login-ok-1`), JOB_ID);
});

test("parser rejects traversal, absolute, foreign, and oversized keys", () => {
  for (const key of [
    "../escape",
    `${JOB_ID}-../escape`,
    `${JOB_ID}-a/../../b`,
    `${JOB_ID}-..`,
    `/etc/${JOB_ID}-x`,
    `${JOB_ID}-a/b`,
    `${JOB_ID}-a\\b`,
    "no-job-prefix",
    `${JOB_ID}`,
    `${JOB_ID}-`,
    `${JOB_ID}-has space`,
    `${JOB_ID}-${"a".repeat(300)}`,
  ]) {
    assert.equal(parseEvidenceKeyJobId(key), null, `must reject: ${key.slice(0, 60)}`);
  }
});

function serviceWithJob(job: { id: string } | null) {
  const prisma = {
    tarsPortalJob: {
      findFirst: async () => job,
    },
  };
  return createService({ prisma } as never);
}

test("evidence rejects a non-confined key and writes nothing", async () => {
  const svc = serviceWithJob({ id: JOB_ID });
  await assert.rejects(
    svc.evidence({ evidenceKey: `${JOB_ID}-../../escape`, workerId: "w1", html: "x" }),
    /confined/,
  );
  assert.ok(!existsSync(path.join(process.env.FILE_STORAGE_DIR!, "escape")));
});

test("evidence requires the caller to hold the job lease", async () => {
  const svc = serviceWithJob(null); // no job locked by this worker
  await assert.rejects(
    svc.evidence({ evidenceKey: `${JOB_ID}-login-ok-1`, workerId: "w1", html: "x" }),
    /Forbidden/,
  );
  assert.ok(!existsSync(path.join(process.env.FILE_STORAGE_DIR!, "tars-evidence", `${JOB_ID}-login-ok-1`)));
});

test("evidence writes only inside the tars-evidence namespace for the holding worker", async () => {
  const svc = serviceWithJob({ id: JOB_ID });
  const out = await svc.evidence({
    evidenceKey: `${JOB_ID}-login-ok-1`,
    workerId: "w1",
    html: "<html>ok</html>",
    screenshotBase64: Buffer.from("png-bytes").toString("base64"),
  });
  assert.equal(out.ok, true);
  const dir = path.join(process.env.FILE_STORAGE_DIR!, "tars-evidence", `${JOB_ID}-login-ok-1`);
  assert.equal(readFileSync(path.join(dir, "page.html"), "utf8"), "<html>ok</html>");
  assert.equal(readFileSync(path.join(dir, "screenshot.png"), "utf8"), "png-bytes");
  rmSync(dir, { recursive: true, force: true });
});

test("complete/fail reject an evidence key bound to a different job", async () => {
  const svc = serviceWithJob(null);
  await assert.rejects(
    svc.complete({
      jobId: JOB_ID,
      workerId: "w1",
      attempt: 0,
      result: {},
      evidenceKey: `${OTHER_JOB_ID}-login-ok-1`,
    }),
    /confined/,
  );
  await assert.rejects(
    svc.fail({
      jobId: JOB_ID,
      workerId: "w1",
      attempt: 0,
      errorCode: "X",
      evidenceKey: "../anything",
    }),
    /confined/,
  );
});
