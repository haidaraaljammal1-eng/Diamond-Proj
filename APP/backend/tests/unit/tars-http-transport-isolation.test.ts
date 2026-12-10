import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

describe("tars http worker transport", () => {
  test("remote transport module does not import Prisma or DATABASE", () => {
    const source = readFileSync(
      path.join(import.meta.dirname, "../../src/tars-worker/transport/http.transport.ts"),
      "utf8",
    );
    assert.doesNotMatch(source, /from ["']@prisma\/client["']/);
    assert.doesNotMatch(source, /PrismaClient/);
    assert.doesNotMatch(source, /DATABASE_URL/);
    assert.doesNotMatch(source, /buildWorkerDbApp/);
    assert.ok(source.includes("runLifecycleCycle"));
    assert.ok(source.includes("runFinesCycle"));
  });
});