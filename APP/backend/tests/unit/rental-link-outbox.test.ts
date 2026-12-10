import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

test("rental link issued uses ON CONFLICT DO NOTHING outbox insert", () => {
  const source = readFileSync(
    resolve("src/modules/contracts/contracts.service.ts"),
    "utf8",
  );
  assert.match(source, /writeOutboxEventOnConflictDoNothing/);
  assert.match(source, /contract\.rental_link_issued:\$\{contractId\}:first/);
});

test("outbox helper uses PostgreSQL ON CONFLICT DO NOTHING", () => {
  const source = readFileSync(resolve("src/lib/db/outbox.ts"), "utf8");
  assert.match(source, /ON CONFLICT \("dedupeKey"\) DO NOTHING/);
});