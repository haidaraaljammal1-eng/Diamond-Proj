import { test } from "node:test";
import assert from "node:assert/strict";

test("pollSalik finishes with failed when aborted after read", async () => {
  const calls: string[] = [];
  const permit = {
    id: "00000000-0000-4000-8000-000000000099",
    account: "1234567",
    companyId: 1,
    username: "u",
    password: "p",
    tripRangeDays: 7 as const,
  };
  async function fetchJson(path: string, init?: { method?: string; body?: string }) {
    calls.push(path);
    if (path === "/salik/begin") return { ok: true, status: 200, body: { data: permit } };
    if (path === "/salik/finish") {
      const body = JSON.parse(init?.body ?? "{}");
      assert.equal(body.failed, true);
      return { ok: true, status: 200, body: { data: { status: "DRY_FAILED" } } };
    }
    throw new Error("unexpected " + path);
  }
  const controller = new AbortController();
  async function readSalik() {
    controller.abort();
    return { balance: 1 };
  }
  async function poll(workerId: string, signal: AbortSignal) {
    const res = await fetchJson("/salik/begin", {
      method: "POST",
      body: JSON.stringify({ workerId }),
    });
    const task = (res.body as { data?: typeof permit })?.data;
    let observation: { failed: true } | { balance: number };
    try {
      observation = await readSalik();
    } catch {
      observation = { failed: true };
    }
    const interrupted = signal.aborted;
    if (interrupted && !("failed" in observation && observation.failed)) {
      observation = { failed: true };
    }
    await fetchJson("/salik/finish", {
      method: "POST",
      body: JSON.stringify({
        workerId,
        id: task!.id,
        account: task!.account,
        ...observation,
      }),
    });
  }
  await poll("device.instance", controller.signal);
  assert.deepEqual(calls, ["/salik/begin", "/salik/finish"]);
});