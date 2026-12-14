// Isolated RC3 transport test. No portal, job queue or external network route.
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const os = require("node:os");
const { randomUUID } = require("node:crypto");
const { spawn, execFileSync } = require("node:child_process");
const { once } = require("node:events");
const { setTimeout: sleep } = require("node:timers/promises");
const assert = require("node:assert/strict");

async function test() {
  const root = fs.realpathSync(process.argv[2]);
  const installed = process.argv[3] === "--installed";
  const home = installed
    ? path.join(process.env.ProgramData, "DiamondUAEWorker")
    : path.join(fs.mkdtempSync(path.join(os.tmpdir(), "RC3 link ")), "DiamondUAEWorker");
  const state = path.join(home, "state");
  const deviceFile = path.join(home, "device.txt");
  if (!installed) {
    fs.mkdirSync(state, { recursive: true });
    fs.writeFileSync(deviceFile, randomUUID() + "\r\n");
  }
  const device = fs.readFileSync(deviceFile, "utf8").trim();
  const uuid =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  assert.match(device, uuid);
  const readConfig = () =>
    JSON.parse(fs.readFileSync(path.join(home, "config.json"), "utf8"));
  if (installed) {
    const original = readConfig();
    assert.equal(original.Device, device);
    if (
      original.Mode !== "DEMO" ||
      original.Url !== "http://127.0.0.1:54866/api/v1/tars-worker"
    )
      throw Error("Unexpected test installation");
  }
  const token = randomUUID();
  let requests = 0,
    rejected = 0,
    child,
    exit;
  const server = http.createServer((req, res) => {
    req.resume();
    if (
      req.method !== "POST" ||
      req.url !== "/api/v1/tars-worker/device-health" ||
      req.headers.authorization !== "Bearer " + token
    ) {
      rejected++;
      res.writeHead(403);
      return res.end();
    }
    requests++;
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ data: { accepted: true, poll: false } }));
  });
  async function listen(port) {
    server.listen(port, "127.0.0.1");
    await once(server, "listening");
  }
  async function waitFor(expected, since) {
    const file = path.join(state, "health.json");
    const until = Date.now() + 100000;
    while (Date.now() < until) {
      await sleep(350);
      if (child) assert.equal(child.exitCode, null);
      if (!fs.existsSync(file)) continue;
      const snapshot = fs.readFileSync(file, "utf8");
      assert(!snapshot.includes(token));
      const h = JSON.parse(snapshot);
      if (Date.parse(h.updated) <= since || h.connectivity !== expected) continue;
      if (expected === "ONLINE" && !(Date.parse(h.lastHeartbeat) > since)) continue;
      if (expected === "OFFLINE") assert.equal(h.error, "API_UNAVAILABLE");
      assert.equal(h.device, device);
      assert.equal(typeof h.workerId, "string");
      assert(h.workerId.startsWith(device + "."));
      assert.match(h.workerId.slice(device.length + 1), uuid);
      assert.equal(h.mode, "DEMO");
      assert.equal(h.browser, "OK");
      assert.equal(h.job, "IDLE");
      assert.equal(h.version, "1.0.0-rc.3");
      console.log(h.updated, expected, h.browser);
      return h;
    }
    throw Error("Timeout waiting for " + expected);
  }
  try {
    await listen(0);
    const port = server.address().port;
    const url = "http://127.0.0.1:" + port + "/api/v1/tars-worker";
    const start = Date.now();
    // Both paths use the corrected source writer. Never edit the pinned RC3 installation.
    const setup = installed
      ? [
          "if((Get-Content config.json -Raw|ConvertFrom-Json).Mode -ne 'DEMO'){throw 'Not a DEMO installation'}",
        ]
      : [
          // Only the disposable console test substitutes service control.
          "$env:ProgramData=Split-Path -Parent $PWD.Path",
          "function Restart-Service { param($Name) if($Name -cne 'DiamondUAEWorker'){throw 'Wrong service'} }",
        ];
    execFileSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-Command",
        [
          "$ErrorActionPreference='Stop'",
          "$cfg=[Console]::In.ReadToEnd()|ConvertFrom-Json",
          ...setup,
          ". $env:RC3_CONFIG_WRITER",
          "if((Read-WorkerDeviceId $PWD.Path) -cne $cfg.Device){throw 'Device mismatch'}",
          "Save-WorkerConfig $cfg.Url DEMO (ConvertTo-SecureString $cfg.Secret -AsPlainText -Force)",
        ].join(";"),
      ],
      {
        cwd: home,
        env: {
          ...process.env,
          RC3_CONFIG_WRITER: path.resolve(__dirname, "../package/Config.ps1"),
        },
        input: JSON.stringify({
          Device: device,
          Mode: "DEMO",
          Url: url,
          Secret: token,
        }),
      },
    );
    const saved = readConfig();
    assert.equal(typeof saved.Device, "string");
    assert.equal(saved.Device, device);
    if (!installed) {
      child = spawn(path.join(root, "host.exe"), ["--console-demo", home], {
        cwd: root,
        windowsHide: true,
      });
      exit = once(child, "exit");
    }
    const first = await waitFor("ONLINE", start);
    assert(requests > 0);
    const before = requests;
    const closed = once(server, "close");
    server.close();
    server.closeAllConnections();
    await closed;
    const down = await waitFor("OFFLINE", Date.now());
    assert.equal(down.workerId, first.workerId);
    await listen(port);
    const last = await waitFor("ONLINE", Date.now());
    assert.equal(last.workerId, first.workerId);
    assert(requests > before);
    assert.equal(rejected, 0);
    console.log("PASS authenticated recovery in the same execution instance");
    if (installed) {
      console.log(
        "Use the maintenance window. Finish with Start, then close the window.",
      );
      const window = spawn(
        "powershell.exe",
        ["-NoProfile", "-STA", "-File", path.join(root, "Dashboard.ps1")],
        { stdio: "inherit" },
      );
      assert.equal((await once(window, "exit"))[0], 0);
      await waitFor("ONLINE", Date.now());
      assert.equal(rejected, 0);
    } else {
      child.stdin.end();
      assert.equal((await exit)[0], 0);
    }
  } finally {
    child?.stdin.end();
    server.close();
    server.closeAllConnections();
  }
}
test().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
