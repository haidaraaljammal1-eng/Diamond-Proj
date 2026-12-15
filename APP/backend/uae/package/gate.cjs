"use strict";
const { createInterface } = require("node:readline");
const { randomUUID, randomBytes } = require("node:crypto");
const { join } = require("node:path");
async function probe() {
  const b = await require("playwright").chromium.launch({
    headless: true,
    timeout: 45000,
  });
  try {
    const page = await b.newPage();
    if ((await page.evaluate(() => 2 + 2)) !== 4) throw Error();
  } finally {
    await b.close();
  }
}
if (process.argv[2] === "browser") {
  probe().then(
    () => console.log("Chromium OK"),
    () => process.exit(1),
  );
} else {
  const rl = createInterface({ input: process.stdin });
  const abort = new AbortController();
  rl.once("close", () => abort.abort());
  rl.once("line", (line) => {
    const {
      Config: { Device, Mode, Url },
      State,
      Key,
    } = JSON.parse(line);
    if(require("node:fs").existsSync(join(__dirname,"discovery-only"))&&(Mode!=="DISCOVERY"||!Url.startsWith("https://")))process.exit(2);
    if (
      !["DEMO", "DISCOVERY", "LIVE_READ_ONLY"].includes(Mode) ||
      !/^(https:\/\/[a-z0-9.-]+(:\d+)?|http:\/\/127\.0\.0\.1:\d+)\/api\/v1\/tars-worker$/i.test(
        Url,
      ) ||
      (Mode === "DEMO" && !Url.startsWith("http://127.0.0.1:"))
    )
      process.exit(2);
    Object.assign(process.env, {
      TARS_WORKER_STANDALONE: "true",
      TARS_WORKER_TRANSPORT: "http",
      TARS_WORKER_CONCURRENCY: "1",
      TARS_WORKER_API_URL: Url,
      DIAMOND_INSTANCE: Device + "." + randomUUID(),
      FILE_STORAGE_DIR: State,
      TARS_PORTAL_FINES_ENABLED: "false",
      TARS_PORTAL_ENABLED: "false",
    });
    if (Mode === "DEMO")
      Object.assign(process.env, {
        NODE_ENV: "test",
        TARS_PORTAL_ENABLED: "true",
        TARS_PORTAL_DRY_RUN_DEFAULT: "false",
        TARS_PORTAL_ALLOW_TEST_BASE_URL_OVERRIDE: "true",
        TARS_PORTAL_TEST_BASE_URL_ALLOWLIST: "127.0.0.1:18787",
        TARS_PORTAL_SELECTORS_FILE: join(__dirname, "synthetic-selectors.json"),
      });
    for (const name of [
      "JWT_ACCESS_SECRET",
      "JWT_REFRESH_SECRET",
      "COOKIE_SECRET",
      "TWO_FACTOR_ENCRYPTION_KEY",
    ])
      process.env[name] = randomBytes(32).toString("hex");
    require("./engine.cjs")
      .run(
        Device,
        Mode,
        Buffer.from(Key, "base64").toString("utf16le"),
        join(State, "health.json"),
        abort.signal,
        probe,
      )
      .then(
        () => process.exit(0),
        () => process.exit(1),
      );
  });
}
