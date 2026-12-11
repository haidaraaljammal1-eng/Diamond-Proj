import { test } from "node:test";
import assert from "node:assert/strict";

async function pollOnce(
  load: () => Promise<unknown[]>,
  state: { last: string; writes: string[] },
): Promise<"ok" | "failed"> {
  try {
    const rows = await load();
    const payload = JSON.stringify(rows);
    if (payload !== state.last) {
      state.last = payload;
      state.writes.push(payload);
    }
    return "ok";
  } catch {
    return "failed";
  }
}

test("session poll recovers after a transient failure", async () => {
  const state = { last: "", writes: [] as string[] };
  let fail = true;
  const load = async () => {
    if (fail) throw new Error("transient");
    return [{ id: 1 }];
  };
  assert.equal(await pollOnce(load, state), "failed");
  assert.equal(state.writes.length, 0);
  fail = false;
  assert.equal(await pollOnce(load, state), "ok");
  assert.equal(state.writes.length, 1);
  assert.equal(await pollOnce(load, state), "ok");
  assert.equal(state.writes.length, 1);
});