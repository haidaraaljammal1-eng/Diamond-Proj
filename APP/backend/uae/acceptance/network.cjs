// Isolated transport test. No portal, job queue or external network route.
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
  const build = JSON.parse(fs.readFileSync(path.join(root, "build.json"), "utf8"));
  const version = /^Diamond-UAE-Worker-(1\.0\.0-rc\.[345])-win-x64$/.exec(build.name)?.[1];
  assert(version, "Unknown package");
  const dashboard = version !== "1.0.0-rc.3";
  if (installed) assert(!dashboard, "Installed test only supports retained RC3");
  const compat = process.argv[3] === "--compat";
  if (compat)
    assert(dashboard && process.argv.length === 6, "Expected RC4 --compat RC2 RC3");
  const home = installed
    ? path.join(process.env.ProgramData, "DiamondUAEWorker")
    : path.join(
        fs.mkdtempSync(path.join(os.tmpdir(), dashboard ? "RC4 link " : "RC3 link ")),
        "DiamondUAEWorker",
      );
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
  function startConsole(dir) {
    child = spawn(path.join(dir, "host.exe"), ["--console-demo", home], {
      cwd: dir,
      windowsHide: true,
    });
    exit = once(child, "exit");
  }
  async function waitFor(expected, since, release = version) {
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
      assert.equal(h.version, release);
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
    // RC4 exercises packaged controls. RC3 uses only the corrected source writer.
    const setup = installed
      ? [
          "if((Get-Content config.json -Raw|ConvertFrom-Json).Mode -ne 'DEMO'){throw 'Not a DEMO installation'}",
        ]
      : [
          // Only the disposable console test substitutes service control.
          "$env:ProgramData=Split-Path -Parent $PWD.Path",
          "function Restart-Service { param($Name) if($Name -cne 'DiamondUAEWorker'){throw 'Wrong service'} }",
        ];
    const report = execFileSync(
      "powershell.exe",
      dashboard
        ? [
            "-NoProfile",
            "-STA",
            "-File",
            path.join(__dirname, "dashboard-save.test.ps1"),
            "-Payload",
            root,
          ]
        : [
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
        timeout: 30000,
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
    if (dashboard) console.log(report.toString().trim());
    const saved = readConfig();
    assert.equal(saved.Mode, "DEMO");
    assert.equal(saved.Url, url);
    assert(!JSON.stringify(saved).includes(token));
    assert.equal(typeof saved.Device, "string");
    assert.equal(saved.Device, device);
    if (!installed) startConsole(root);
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
      if (compat) {
        // Test the same DPAPI file with extracted hosts. No SCM or installer actions.
        const config = path.join(home, "config.json");
        const original = fs.readFileSync(config);
        const instances = new Set([first.workerId]);
        for (const n of [2, 3, 4, 3, 2]) {
          const dir = n === 4 ? root : fs.realpathSync(process.argv[n + 2]);
          const prior = requests;
          const since = Date.now();
          startConsole(dir);
          const fresh = await waitFor("ONLINE", since, "1.0.0-rc." + n);
          assert(!instances.has(fresh.workerId));
          instances.add(fresh.workerId);
          assert(requests > prior && rejected === 0);
          child.stdin.end();
          assert.equal((await exit)[0], 0);
          assert(fs.readFileSync(config).equals(original));
          console.log(
            "PASS console RC" + n,
            "unchanged protected configuration and fresh instance",
          );
        }
      }
    }
  } finally {
    child?.stdin.end();
    server.close();
    server.closeAllConnections();
    if (!installed && (!child || child.exitCode !== null)) {
      for (const file of ["config.json", "device.txt", "state/health.json"])
        fs.rmSync(path.join(home, file), { force: true });
    }
  }
}
test().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
