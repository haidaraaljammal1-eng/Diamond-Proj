import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Prisma } from "@prisma/client";
import { portalJobBackoffMs } from "src/modules/integrations/tars-portal/portal-job.constants";
import { isPortalJobDedupeConflict } from "src/modules/integrations/tars-portal/portal-job.queue";

describe("portal job queue helpers", () => {
  it("applies exponential backoff with a ceiling", () => {
    assert.equal(portalJobBackoffMs(0), 30_000);
    assert.equal(portalJobBackoffMs(1), 30_000);
    assert.equal(portalJobBackoffMs(2), 60_000);
    assert.equal(portalJobBackoffMs(3), 120_000);
    assert.equal(portalJobBackoffMs(10), 15 * 60_000);
  });

  it("detects dedupe-key conflicts for idempotent enqueue", () => {
    const err = new Prisma.PrismaClientKnownRequestError("dup", {
      code: "P2002",
      clientVersion: "test",
    });
    assert.equal(isPortalJobDedupeConflict(err), true);
    assert.equal(isPortalJobDedupeConflict(new Error("other")), false);
  });
});