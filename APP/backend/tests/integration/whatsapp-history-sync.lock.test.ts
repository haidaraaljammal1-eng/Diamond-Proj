import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { withHistorySyncRunLock } from "src/modules/whatsapp/whatsapp.history-sync.run-lock";

const RUN =
  process.env.RUN_INTEGRATION === "true" && Boolean(process.env.TEST_DATABASE_URL);

if (!RUN) {
  it("whatsapp history sync advisory lock skipped", { skip: true });
} else {
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL!;

  describe("whatsapp history sync advisory lock", () => {
    const prismaA = new PrismaClient({
      adapter: new PrismaPg({ connectionString: process.env.TEST_DATABASE_URL! }),
    });
    const prismaB = new PrismaClient({
      adapter: new PrismaPg({ connectionString: process.env.TEST_DATABASE_URL! }),
    });
    const runId = randomUUID();

    before(async () => {
      await prismaA.$connect();
      await prismaB.$connect();
    });

    after(async () => {
      await prismaA.$disconnect();
      await prismaB.$disconnect();
    });

    it("allows only one holder per run id and releases with the transaction", async () => {
      let release!: () => void;
      const held = new Promise<void>((resolve) => (release = resolve));
      let entered!: () => void;
      const inside = new Promise<void>((resolve) => (entered = resolve));
      const first = withHistorySyncRunLock(prismaA, runId, async () => {
        entered();
        await held;
        return "first";
      });
      await inside;
      const second = await withHistorySyncRunLock(prismaB, runId, async () => "second");
      assert.deepEqual(second, { acquired: false });
      release();
      assert.deepEqual(await first, { acquired: true, value: "first" });
      const third = await withHistorySyncRunLock(prismaB, runId, async () => "third");
      assert.deepEqual(third, { acquired: true, value: "third" });
    });

    it("a failing holder still releases the lock", async () => {
      await assert.rejects(
        withHistorySyncRunLock(prismaA, runId, async () => {
          throw new Error("batch failed");
        }),
        /batch failed/,
      );
      const next = await withHistorySyncRunLock(prismaB, runId, async () => "after");
      assert.deepEqual(next, { acquired: true, value: "after" });
    });
  });
}
