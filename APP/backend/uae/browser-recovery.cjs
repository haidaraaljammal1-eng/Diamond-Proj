// Developer-only fault injection. Use an isolated, disposable extraction.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const { randomUUID } = require("node:crypto");
const { spawn, execFileSync } = require("node:child_process");
const { once } = require("node:events");
const { tmpdir } = require("node:os");

async function main() {
  const root = fs.realpathSync(process.argv[2]);
  const home = fs.mkdtempSync(path.join(tmpdir(), "Diamond recovery "));
  fs.mkdirSync(path.join(home, "state"));
  let child, claims = 0, crashed = false, stopping = false;
  const outcomes = [];
  const portal = http.createServer((req, res) => {
    if (req.url === "/geo" && claims === 1 && !crashed) {
      // Only target the direct browser child of our console host's own Node.
      execFileSync("powershell.exe", ["-NoProfile", "-Command", [
        "$ErrorActionPreference='Stop'",
        "$engine=@(Get-CimInstance Win32_Process -Filter ('ParentProcessId='+$env:TEST_HOST_PID) | Where-Object { $_.ExecutablePath -eq (Join-Path $PWD 'node.exe') })",
        "if($engine.Count -ne 1){throw 'Wrong engine'}",
        "$browser=@(Get-CimInstance Win32_Process -Filter ('ParentProcessId='+$engine[0].ProcessId) | Where-Object { $_.Name -eq 'chrome-headless-shell.exe' })",
        "if($browser.Count -ne 1){throw 'Wrong browser'}",
        "$process=Get-Process -Id $browser[0].ProcessId",
        "if(!$process.Path.StartsWith((Join-Path $PWD 'browsers\\'),[StringComparison]::OrdinalIgnoreCase)){throw 'Unexpected browser location'}",
        "Stop-Process -InputObject $process -Force",
      ].join(";")], { cwd: root, env: { ...process.env, TEST_HOST_PID: String(child.pid) } });
      crashed = true;
      return res.destroy();
    }
    if (req.url === "/geo" && claims === 3) {
      stopping = true;
      child.stdin.end();
      return;
    }
    res.end(req.url === "/geo" ? "AE" : "test");
  });
  const api = http.createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw || "{}");
    const route = req.url.split("/").pop();
    let data = { ok: true };
    if (route === "device-health") data = { accepted: true, company: 1, poll: true };
    if (route === "claim" && claims < 3) {
      claims++;
      data = { job: { companyId: 1, portal: "TARS", kind: "EGRESS_CHECK", id: randomUUID(),
        lockedBy: body.workerId, status: "RUNNING", dedupeKey: "uae-demo:"+randomUUID(),
        attempt: 1, maxAttempts: 1, payload: {} } };
    }
    if (route === "complete" || route === "fail") outcomes.push(route);
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({data}));
  });
  try {
    portal.listen(18787, "127.0.0.1");
    await once(portal, "listening");
    api.listen(0, "127.0.0.1");
    await once(api, "listening");
    const config = { Device: randomUUID(), Mode: "DEMO",
      Url: "http://127.0.0.1:"+api.address().port+"/api/v1/tars-worker", Secret: randomUUID() };
    execFileSync("powershell.exe", ["-NoProfile", "-Command", [
      "Add-Type -AssemblyName System.Security",
      "$c=[Console]::In.ReadToEnd()|ConvertFrom-Json",
      "$c.Secret=[Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Protect([Text.Encoding]::Unicode.GetBytes($c.Secret),$null,'LocalMachine'))",
      "[IO.File]::WriteAllText((Join-Path $PWD 'config.json'),($c|ConvertTo-Json -Compress))",
    ].join(";")], { cwd: home, input: JSON.stringify(config) });
    child = spawn(path.join(root,"host.exe"), ["--console-demo",home], {cwd:root, windowsHide:true, timeout:90000});
    const [exit] = await once(child, "exit");
    assert.equal(exit, 0);
    assert.ok(crashed);
    assert.ok(stopping);
    assert.deepEqual(outcomes.slice(0,2), ["fail","complete"]);
    assert.ok(!outcomes.slice(2).includes("complete"));
    console.log("PASS browser crash, next probe success, active shutdown without false completion");
  } finally {
    child?.stdin.end();
    portal.close();
    portal.closeAllConnections();
    api.close();
    api.closeAllConnections();
  }
}
main().catch(e=>{ console.error(e);process.exitCode=1; });
