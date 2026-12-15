// Run from APP/backend after npm ci. Supply a fresh output directory.
const fs = require("fs"),
  path = require("path"),
  crypto = require("crypto"),
  { execFileSync: exec } = require("child_process");
const out = path.resolve(process.argv[2]),
  dir = path.join(out, "payload");
const discovery = process.argv[4] === "--discovery-only";
const acceptance = process.argv[4] === "--acceptance";
if (process.argv[4] && !["--discovery-only", "--acceptance", "stage"].includes(process.argv[4]))
  throw Error("Invalid package type");
if ((discovery || acceptance) && process.argv[3] === "final") throw Error("Fresh output required");
const workerVersion = acceptance ? "1.0.0-rc.6.1.2" : "1.0.0-rc.6";
const name =
  "Diamond-UAE-Worker-" +
  workerVersion +
  (discovery ? "-discovery" : acceptance ? "-acceptance" : "") +
  "-win-x64";
if (process.version !== "v24.18.0" || process.platform !== "win32" || process.arch !== "x64")
  throw Error("Use Node v24.18.0 Windows x64");
const copy = (from, to) => fs.cpSync(from, path.join(dir, to), { recursive: true });
const go = (target, file, flags = "") =>
  exec(
    "go",
    ["build", "-trimpath", "-buildvcs=false", "-ldflags", "-s -w " + flags, "-o", file, "./" + target],
    { cwd: "uae", stdio: "inherit" },
  );
const sha = (f) => crypto.createHash("sha256").update(fs.readFileSync(f)).digest("hex");
if (process.argv[3] !== "final") {
  fs.mkdirSync(out);
  copy("uae/package", ".");
  copy(process.execPath, "node.exe");
  copy(process.argv[3], "licenses/node.txt");
  copy(path.join(exec("go", ["env", "GOROOT"]).toString().trim(), "LICENSE"), "licenses/go.txt");
  copy(
    path.join(exec("go", ["env", "GOMODCACHE"]).toString().trim(), "golang.org/x/sys@v0.42.0/LICENSE"),
    "licenses/sys.txt",
  );
  for (const p of ["playwright", "playwright-core"]) copy("node_modules/" + p, "node_modules/" + p);
  const revision = require("../node_modules/playwright-core/browsers.json").browsers.find(
    (b) => b.name === "chromium-headless-shell",
  ).revision;
  const shell = "chromium_headless_shell-" + revision;
  copy(path.join(process.env.LOCALAPPDATA, "ms-playwright", shell), "browsers/" + shell);
}
go("host", path.join(dir, "host.exe"));
copy("uae/package", ".");
const result = require("esbuild").buildSync({
  entryPoints: ["src/tars-worker/windows.ts"],
  define: {
    DIAMOND_DISCOVERY_ONLY: String(discovery),
    DIAMOND_ACCEPTANCE: String(acceptance),
  },
  platform: "node",
  bundle: true,
  target: "node24",
  outfile: path.join(dir, "engine.cjs"),
  alias: {
    "@prisma/client": "./uae/prisma-errors.cjs",
    ...(acceptance
      ? {
          "src/tars-worker/flows/lookup-agreement.read":
            "./src/tars-worker/flows/lookup-agreement.read.office.ts",
        }
      : {}),
  },
  external: ["playwright"],
  metafile: true,
});
const dependencies = {};
for (const root of new Set(
  Object.keys(result.metafile.inputs)
    .filter((i) => i.startsWith("node_modules/"))
    .map((i) => i.match(/^.*node_modules\/(?:@[^/]+\/)?[^/]+/)[0]),
)) {
  const info = JSON.parse(fs.readFileSync(root + "/package.json"));
  const id = info.name + "@" + info.version;
  dependencies[id] = info.license ?? "see upstream notice";
  const files = fs.readdirSync(root);
  const notice =
    files.find((f) => /^licen[sc]e/i.test(f)) ??
    files.find((f) => /^readme/i.test(f)) ??
    "package.json";
  copy(root + "/" + notice, "licenses/" + id.replaceAll("/", "_") + ".txt");
}
const inputs = Object.keys(result.metafile.inputs);
if (discovery) {
  if (inputs.some((i) => /\/(flows|selectors|fixtures)\/|windows-synthetic/.test(i)))
    throw Error("Synthetic dependency in discovery build");
  fs.writeFileSync(path.join(dir, "discovery-only"), "Health only");
  for (const file of ["Dashboard.ps1", "Admin.ps1", "gate.cjs"]) {
    const dest = path.join(dir, file);
    let text = fs.readFileSync(dest, "utf8");
    if (file === "gate.cjs")
      text = text.replace(
        /    if \(Mode === "DEMO"\)[\s\S]*?    for \(const name/,
        "    for (const name",
      );
    else
      text = text
        .replace(",'LIVE_READ_ONLY','DEMO'", "")
        .replace("DISCOVERY, LIVE_READ_ONLY or DEMO", "DISCOVERY");
    fs.writeFileSync(dest, text);
  }
} else if (acceptance) {
  if (inputs.some((i) => /windows-synthetic|fake-tars|fixtures\//.test(i)))
    throw Error("Synthetic dependency in acceptance build");
  if (!inputs.some((i) => i.endsWith("login.flow.ts") || i.endsWith("login.flow.js")))
    throw Error("Real adapter missing");
  if (!inputs.some((i) => i.includes("tars.selectors"))) throw Error("Selector registry missing");
  const engineText = fs.readFileSync(path.join(dir, "engine.cjs"), "utf8");
  if (engineText.includes("TARS_ACCEPTANCE_HARNESS") || engineText.includes("harnessMatches"))
    throw Error("Test harness path in acceptance build");
  fs.writeFileSync(path.join(dir, "acceptance-only"), "Real adapter. Mutations disabled.");
  const gate = path.join(dir, "gate.cjs");
  fs.writeFileSync(
    gate,
    fs
      .readFileSync(gate, "utf8")
      .replace(
        'if(require("node:fs").existsSync(join(__dirname,"discovery-only"))&&(Mode!=="DISCOVERY"||!Url.startsWith("https://")))process.exit(2);',
        'if(require("node:fs").existsSync(join(__dirname,"discovery-only"))&&(Mode!=="DISCOVERY"||!Url.startsWith("https://")))process.exit(2);\n    if(require("node:fs").existsSync(join(__dirname,"acceptance-only"))&&(Mode==="DEMO"||!Url.startsWith("https://")||!["DISCOVERY","LIVE_READ_ONLY"].includes(Mode)))process.exit(2);',
      )
      .replace(
        /    if \(Mode === "DEMO"\)[\s\S]*?    for \(const name/,
        "    for (const name",
      ),
  );
  const config = path.join(dir, "Config.ps1");
  fs.writeFileSync(
    config,
    fs.readFileSync(config, "utf8").replace(
      "if((Test-Path -LiteralPath \"$PSScriptRoot\\discovery-only\") -and ($mode -cne 'DISCOVERY' -or !$url.StartsWith('https://'))){throw 'HTTPS discovery only'}",
      "if((Test-Path -LiteralPath \"$PSScriptRoot\\discovery-only\") -and ($mode -cne 'DISCOVERY' -or !$url.StartsWith('https://'))){throw 'HTTPS discovery only'}\r\n  if((Test-Path -LiteralPath \"$PSScriptRoot\\acceptance-only\") -and ($mode -eq 'DEMO' -or !$url.StartsWith('https://'))){throw 'Acceptance package rejects DEMO and non-HTTPS configuration'}",
    ),
  );
  const dash = path.join(dir, "Dashboard.ps1");
  fs.writeFileSync(
    dash,
    fs
      .readFileSync(dash, "utf8")
      .replace(
        "@('DISCOVERY','LIVE_READ_ONLY','DEMO')",
        "@('DISCOVERY','LIVE_READ_ONLY')",
      ),
  );
  const install = path.join(dir, "Install.ps1");
  const installText = fs.readFileSync(install, "utf8");
  const installNeedle = "$dest=Join-Path $base ([guid]::NewGuid().ToString())";
  if (!installText.includes(installNeedle)) throw Error("Install script marker missing");
  fs.writeFileSync(
    install,
    installText.replace(
      installNeedle,
      "if((Test-Path -LiteralPath \"$PSScriptRoot\\acceptance-only\") -and (Test-Path -LiteralPath \"$data\\config.json\")){\n if((Get-Content -LiteralPath \"$data\\config.json\" -Raw | ConvertFrom-Json).Mode -eq 'DEMO'){throw 'Inherited DEMO configuration is rejected'}\n}\n" +
        installNeedle,
    ),
  );
} else copy("tests/fixtures/fake-tars-portal/selectors.json", "synthetic-selectors.json");
fs.writeFileSync(
  path.join(dir, "build.json"),
  JSON.stringify(
    {
      name,
      discoveryOnly: discovery,
      acceptanceOnly: acceptance,
      go: exec("go", ["version"]).toString().trim(),
      node: process.version,
      playwright: require("playwright/package.json").version,
      headlessShell: 1243,
      lock: sha("package-lock.json"),
      engine: sha(path.join(dir, "engine.cjs")),
      flows: Object.keys(result.metafile.inputs).filter((i) => i.endsWith(".flow.ts")),
      dependencies,
    },
    null,
    2,
  ),
);
const keys = Object.keys(
  require("esbuild")
    .buildSync({
      entryPoints: ["src/tars-worker/selectors/tars.selectors.ts"],
      platform: "node",
      bundle: true,
      write: false,
    })
    .outputFiles.reduce(
      (mod, f) => {
        new Function("module", f.text)(mod);
        return mod;
      },
      { exports: {} },
    ).exports.TARS_PORTAL_SELECTORS,
);
fs.writeFileSync(
  path.join(dir, "selectors.template.json"),
  JSON.stringify(Object.fromEntries(keys.map((k) => [k, ""])), null, 2),
);
// Allow only reviewed toolkit sources. Never ship an operator's local worksheet.
// In a two-step build, initialize the exclusive output once at finalization.
if (process.argv[4] !== "stage") {
  for (const file of ["AnyDesk.md", "evidence.cjs", "portal.template.json", "check-profile.cjs"])
    copy("uae/discovery/" + file, "discovery/" + file);
  copy(path.join(dir, "selectors.template.json"), "discovery/selectors.template.json");
  exec(process.execPath, [
    path.join(dir, "discovery/evidence.cjs"),
    "init",
    path.join(dir, "discovery/observations.template.json"),
  ]);
}
exec(path.join(dir, "node.exe"), [path.join(dir, "gate.cjs"), "browser"], {
  cwd: dir,
  stdio: "inherit",
  env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: path.join(dir, "browsers") },
});
// Chromium can open debug.log next to the development binary during the smoke test.
const trace = path.join(
  dir,
  "browsers",
  "chromium_headless_shell-1243",
  "chrome-headless-shell-win64",
  "debug.log",
);
if (fs.existsSync(trace)) fs.unlinkSync(trace);
if (process.argv[4] === "stage") process.exit();
const all = fs
  .readdirSync(dir, { recursive: true })
  .filter((i) => i !== "SHA256SUMS" && fs.statSync(path.join(dir, i)).isFile())
  .sort();
if (all.some((f) => /\.(log|env|bak|db|sqlite|sqlite3)$/i.test(f)))
  throw Error("Runtime data in payload");
if (fs.readdirSync(dir).some((f) => f.includes("%"))) throw Error("Unexpanded path in runtime");
const manifest = path.join(dir, "SHA256SUMS");
fs.writeFileSync(
  manifest,
  all.map((i) => sha(path.join(dir, i)) + "  " + i.replaceAll("\\", "/")).join("\n") + "\n",
);
const zip = path.join(out, name + ".zip"),
  exe = path.join(out, name + "-Setup.exe");
go("setup", exe, "-X main.digest=" + sha(manifest));
exec("tar.exe", ["-a", "-cf", zip, "-C", dir, ...fs.readdirSync(dir)], {
  stdio: "inherit",
});
fs.appendFileSync(exe, fs.readFileSync(zip));
fs.writeFileSync(
  path.join(out, "SHA256SUMS"),
  [manifest, zip, exe].map((f) => sha(f) + "  " + path.relative(out, f)).join("\n") + "\n",
);
