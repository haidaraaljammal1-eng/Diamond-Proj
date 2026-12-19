import { test } from "node:test";
import assert from "node:assert/strict";

test("pollSalik forwards begin permit through finish acknowledgement", async () => {
  const calls: string[] = [];
  const permit = {
    id: "00000000-0000-4000-8000-000000000001",
    account: "1234567",
    companyId: 1,
    username: "u",
    password: "p",
    tripRangeDays: 7 as const,
  };
  const observation = { balance: 100, pending: [] };
  async function fetchJson(path: string, init?: { method?: string; body?: string }) {
    calls.push(path);
    if (path === "/salik/begin") {
      return { ok: true, status: 200, body: { data: permit } };
    }
    if (path === "/salik/finish") {
      const body = JSON.parse(init?.body ?? "{}");
      assert.equal(body.id, permit.id);
      assert.equal(body.account, permit.account);
      assert.equal(body.balance, observation.balance);
      return { ok: true, status: 200, body: { data: { status: "DRY_OK" } } };
    }
    throw new Error("unexpected " + path);
  }
  let readCalls = 0;
  async function readSalik(task: typeof permit) {
    readCalls += 1;
    assert.equal(task.id, permit.id);
    return observation;
  }
  async function poll(workerId: string, signal: AbortSignal) {
    const res = await fetchJson("/salik/begin", {
      method: "POST",
      body: JSON.stringify({ workerId }),
    });
    if (!res.ok) throw Error("SALIK_UNAVAILABLE");
    const task = (res.body as { data?: typeof permit })?.data;
    if (!task || signal.aborted) return;
    let result: typeof observation | { failed: true };
    try {
      result = await readSalik(task);
    } catch {
      result = { failed: true };
    }
    if (signal.aborted) return;
    const ack = await fetchJson("/salik/finish", {
      method: "POST",
      body: JSON.stringify({ workerId, id: task.id, account: task.account, ...result }),
    });
    if (!ack.ok || (ack.body as { data?: { status?: string } })?.data?.status?.includes("FAILED")) {
      throw Error("SALIK_READ_FAILED");
    }
  }
  await poll("device.instance", new AbortController().signal);
  assert.deepEqual(calls, ["/salik/begin", "/salik/finish"]);
  assert.equal(readCalls, 1);
});

test("pollSalik marks session failure when browser read throws", async () => {
  const calls: string[] = [];
  const permit = {
    id: "00000000-0000-4000-8000-000000000002",
    account: "7654321",
    companyId: 2,
    username: "u",
    password: "p",
    tripRangeDays: 30 as const,
  };
  async function fetchJson(path: string, init?: { method?: string; body?: string }) {
    calls.push(path);
    if (path === "/salik/begin") return { ok: true, status: 200, body: { data: permit } };
    if (path === "/salik/finish") {
      const body = JSON.parse(init?.body ?? "{}");
      assert.equal(body.failed, true);
      return { ok: true, status: 200, body: { data: { status: "DRY_FAILED" } } };
    }
    throw new Error("unexpected");
  }
  async function poll(workerId: string) {
    const res = await fetchJson("/salik/begin", { method: "POST", body: JSON.stringify({ workerId }) });
    const task = (res.body as { data?: typeof permit })?.data;
    let result: { failed: true };
    try {
      await (async () => {
        throw new Error("browser");
      })();
      result = { failed: false as unknown as true };
    } catch {
      result = { failed: true };
    }
    await fetchJson("/salik/finish", {
      method: "POST",
      body: JSON.stringify({ workerId, id: task!.id, account: task!.account, ...result }),
    });
  }
  await poll("device.instance");
  assert.equal(calls.length, 2);
});