/**
 * Resets haidara_test, starts isolated backend + production frontend on free ports, runs TARS Playwright visuals.
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { chromium } from "playwright";
import dotenv from "dotenv";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { assertTestDatabaseUrl } from "src/lib/db/integration-database-guard";

const backendRoot = path.resolve(__dirname, "..");
const frontendRoot = path.resolve(backendRoot, "../frontend");

dotenv.config({ path: path.join(backendRoot, ".env") });

async function findFreePort(start = 8030): Promise<number> {
  for (let port = start; port < start + 200; port += 1) {
    const free = await new Promise<boolean>((resolve) => {
      const server = net.createServer();
      server.once("error", () => resolve(false));
      server.listen(port, "127.0.0.1", () => {
        server.close(() => resolve(true));
      });
    });
    if (free) return port;
  }
  throw new Error("No free port found");
}

async function waitHttp(url: string, timeoutMs = 300_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok || res.status === 307 || res.status === 308) return;
    } catch {
      /* retry */
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
  throw new Error(`Timeout waiting for ${url}`);
}

function killChild(child: ChildProcess | null) {
  if (child && !child.killed) {
    try {
      spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore" });
    } catch {
      child.kill();
    }
  }
}

type ApiEnvelope<T> = { data: T };

/** Same Credentials flow as LoginScreen (signIn → NextAuth authorize → session cookie). */
async function credentialsStorageState(
  webPort: number,
  adminPassword: string,
): Promise<{ statePath: string; accessToken: string }> {
  const base = `http://127.0.0.1:${webPort}`;
  const authDir = path.join(frontendRoot, "e2e/.auth");
  fs.mkdirSync(authDir, { recursive: true });
  const statePath = path.join(authDir, "tars-visual.json");

  const browser = await chromium.launch({ channel: "chrome" });
  const context = await browser.newContext({ baseURL: base });
  await context.request.get("/en/login");
  const signInRes = await context.request.post("/api/dev/tars-visual-e2e-session", {
    data: { email: "admin@diamond.test", password: adminPassword },
  });
  const signInBody = (await signInRes.json()) as { ok?: boolean; error?: string };
  if (!signInRes.ok() || !signInBody.ok) {
    throw new Error(`Credentials signIn failed: ${signInBody.error ?? signInRes.status()}`);
  }
  const sessionRes = await context.request.get("/api/auth/session");
  const session = (await sessionRes.json()) as { user?: { email?: string }; accessToken?: string };
  if (!session.user?.email) {
    throw new Error("Login UI succeeded but /api/auth/session has no user");
  }
  if (!session.accessToken) {
    throw new Error("Session has user but no accessToken (staff API calls will hang)");
  }
  const contractsProbe = await context.request.get("/backend-api/contracts?page=1&pageSize=5", {
    headers: { authorization: `Bearer ${session.accessToken}` },
  });
  if (!contractsProbe.ok()) {
    throw new Error(`Contracts probe failed: ${contractsProbe.status()} ${await contractsProbe.text()}`);
  }
  await context.storageState({ path: statePath });
  await browser.close();
  return { statePath, accessToken: session.accessToken };
}

async function adminAccessToken(apiBase: string, adminPassword: string): Promise<string> {
  const loginRes = await fetch(`${apiBase}/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: "admin@diamond.test", password: adminPassword }),
  });
  if (!loginRes.ok) throw new Error(`Admin login failed: ${loginRes.status}`);
  return ((await loginRes.json()) as ApiEnvelope<{ accessToken: string }>).data.accessToken;
}

async function probeTarsSessions(apiBase: string, token: string): Promise<void> {
  const res = await fetch(`${apiBase}/integrations/tars/sessions`, {
    headers: { authorization: `Bearer ${token}`, accept: "application/json" },
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`TARS sessions probe failed: ${res.status} ${text}`);
  const payload = JSON.parse(text) as ApiEnvelope<
    Array<{ sessionStatus: string; challengeId?: string | null }>
  >;
  const waiting = payload.data.filter(
    (row) => row.sessionStatus === "WAITING_OTP" && Boolean(row.challengeId),
  );
  if (waiting.length === 0) {
    throw new Error(`TARS sessions probe missing WAITING_OTP challenge: ${text}`);
  }
}

async function seedContract(apiBase: string, adminPassword: string): Promise<void> {
  const token = await adminAccessToken(apiBase, adminPassword);

  const vehRes = await fetch(`${apiBase}/vehicles`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      companyId: 2,
      vehicleName: `TARS-VISUAL-${Date.now()}`,
      plateNumber: `TV ${Date.now().toString(36).slice(-4)}`,
      dailyRate: 400,
    }),
  });
  if (!vehRes.ok) throw new Error(`Create vehicle failed: ${vehRes.status}`);
  const vehicleId = ((await vehRes.json()) as ApiEnvelope<{ id: number }>).data.id;

  const offerRes = await fetch(`${apiBase}/contracts/offers`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      vehicleId,
      priceType: "DAILY",
      rentalDays: 3,
      agreedAmount: 1500,
      collectionMode: "ELECTRONIC",
    }),
  });
  if (!offerRes.ok) throw new Error(`Create offer failed: ${offerRes.status}`);
}

function seedTarsRestrictedStaff(testUrl: string): void {
  const seed = spawnSync("npx", ["tsx", "scripts/seed-tars-visual-restricted-staff.ts"], {
    cwd: backendRoot,
    env: { ...process.env, DATABASE_URL: testUrl },
    encoding: "utf8",
    shell: true,
  });
  if (seed.status !== 0) {
    process.stderr.write(seed.stderr ?? seed.stdout ?? "");
    throw new Error("seed-tars-visual-restricted-staff failed");
  }
}

function seedTarsPortalWaitingOtp(testUrl: string): void {
  const tarsSecret =
    process.env.TARS_SECRET_KEY?.trim() || "visual-e2e-tars-secret-key-32chars!!";
  const seed = spawnSync("npx", ["tsx", "scripts/seed-tars-visual-portal-state.ts"], {
    cwd: backendRoot,
    env: { ...process.env, DATABASE_URL: testUrl, TARS_SECRET_KEY: tarsSecret },
    encoding: "utf8",
    shell: true,
  });
  if (seed.status !== 0) {
    process.stderr.write(seed.stderr ?? seed.stdout ?? "");
    throw new Error("seed-tars-visual-portal-state failed");
  }
}

async function main(): Promise<void> {
  const testUrl = process.env.TEST_DATABASE_URL?.trim();
  if (!testUrl) {
    console.error("TEST_DATABASE_URL is required (haidara_test)");
    process.exit(1);
  }
  assertTestDatabaseUrl(testUrl);

  const adminPassword = process.env.DEV_ADMIN_PASSWORD ?? "Diamond123!";
  const prepareEnv = {
    ...process.env,
    DATABASE_URL: testUrl,
    SEED_DEV_ADMIN: "true",
    DEV_ADMIN_PASSWORD: adminPassword,
    DEV_ADMIN_EMAIL: process.env.DEV_ADMIN_EMAIL ?? "admin@diamond.test",
  };

  const prepare = spawnSync("npx", ["tsx", "scripts/reset-integration-database.ts"], {
    cwd: backendRoot,
    env: prepareEnv,
    encoding: "utf8",
    shell: true,
  });
  if (prepare.status !== 0) {
    process.stderr.write(prepare.stderr ?? "");
    process.exit(prepare.status ?? 1);
  }

  const apiPort = await findFreePort(8030);
  const webPort = await findFreePort(3130);

  const e2eAuthSecret =
    process.env.TARS_VISUAL_E2E_AUTH_SECRET ??
    "tars-visual-e2e-isolated-auth-secret-do-not-use-in-prod";

  const tarsSecretKey =
    process.env.TARS_SECRET_KEY?.trim() || "visual-e2e-tars-secret-key-32chars!!";

  const backendEnv = {
    ...process.env,
    NODE_ENV: "development",
    PORT: String(apiPort),
    DATABASE_URL: testUrl,
    TARS_SECRET_KEY: tarsSecretKey,
    LOG_LEVEL: "warn",
    RATE_LIMIT_AUTH_MAX: "10000",
    RATE_LIMIT_GLOBAL_MAX: "100000",
    CORS_ORIGINS: `http://127.0.0.1:${webPort},http://localhost:${webPort}`,
  };

  const logDir = path.resolve(backendRoot, "../../_review");
  fs.mkdirSync(logDir, { recursive: true });
  const backendLog = fs.createWriteStream(path.join(logDir, "phase14-visual-backend.log"));
  const frontendLog = fs.createWriteStream(path.join(logDir, "phase14-visual-frontend.log"));

  const backend = spawn("npm", ["run", "dev:server-only"], {
    cwd: backendRoot,
    env: backendEnv,
    stdio: "pipe",
    shell: true,
  });
  backend.stdout?.pipe(backendLog);
  backend.stderr?.pipe(backendLog);

  const isolatedNextDir = path.join(frontendRoot, ".next-tars-visual-e2e");
  fs.rmSync(isolatedNextDir, { recursive: true, force: true });

  const apiOrigin = `http://127.0.0.1:${apiPort}`;
  const frontendEnv: NodeJS.ProcessEnv = {
    ...process.env,
    NODE_ENV: "development",
    TARS_VISUAL_E2E: "1",
    RBAC_E2E_API_PORT: String(apiPort),
    RBAC_E2E_API_PROXY: "true",
    NEXT_PUBLIC_API_URL: apiOrigin,
    API_UPSTREAM_URL: apiOrigin,
    AUTH_URL: `http://127.0.0.1:${webPort}`,
    AUTH_SECRET: e2eAuthSecret,
    AUTH_TRUST_HOST: "true",
    NEXT_DIST_DIR: ".next-tars-visual-e2e",
    NEXT_PUBLIC_API_PROXY: "true",
    NEXT_PUBLIC_DEV_ADMIN_EMAIL: "",
    NEXT_PUBLIC_DEV_ADMIN_PASSWORD: "",
  };
  delete frontendEnv.NEXT_PUBLIC_DEV_ADMIN_EMAIL;
  delete frontendEnv.NEXT_PUBLIC_DEV_ADMIN_PASSWORD;

  let frontend: ChildProcess | null = null;
  let exitCode = 1;
  try {
    const frontendBuild = spawnSync("npx", ["next", "build"], {
      cwd: frontendRoot,
      env: { ...frontendEnv, NODE_ENV: "production" },
      encoding: "utf8",
      shell: true,
    });
    frontendLog.write(frontendBuild.stdout ?? "");
    frontendLog.write(frontendBuild.stderr ?? "");
    if (frontendBuild.status !== 0) {
      throw new Error(
        `TARS visual e2e frontend build failed: ${frontendBuild.stderr || frontendBuild.stdout || frontendBuild.status}`,
      );
    }

    frontend = spawn(
      "npx",
      ["next", "start", "-H", "127.0.0.1", "-p", String(webPort)],
      {
        cwd: frontendRoot,
        env: { ...frontendEnv, NODE_ENV: "production" },
        stdio: ["ignore", "pipe", "pipe"],
        shell: true,
      },
    );
    frontend.stdout?.pipe(frontendLog);
    frontend.stderr?.pipe(frontendLog);
    const apiBase = `http://127.0.0.1:${apiPort}`;
    await waitHttp(`${apiBase}/health`);
    await waitHttp(`http://127.0.0.1:${webPort}/ar/login`);
    await waitHttp(`http://127.0.0.1:${webPort}/api/auth/csrf`);
    await seedContract(apiBase, adminPassword);
    seedTarsRestrictedStaff(testUrl);
    seedTarsPortalWaitingOtp(testUrl);
    await probeTarsSessions(apiBase, await adminAccessToken(apiBase, adminPassword));
    const { statePath: storageStatePath, accessToken } = await credentialsStorageState(
      webPort,
      adminPassword,
    );

    const grep = process.env.PLAYWRIGHT_GREP?.trim();
    const shotDir = path.resolve(backendRoot, "../../_review/phase14-shots");
    fs.mkdirSync(shotDir, { recursive: true });
    const pwEnv = {
      ...process.env,
      PLAYWRIGHT_BASE_URL: `http://127.0.0.1:${webPort}`,
      PLAYWRIGHT_API_URL: apiBase,
      PLAYWRIGHT_STORAGE_STATE: storageStatePath,
      PLAYWRIGHT_BEARER_TOKEN: accessToken,
      PLAYWRIGHT_LOGIN_EMAIL: "admin@diamond.test",
      PLAYWRIGHT_LOGIN_PASSWORD: adminPassword,
      PLAYWRIGHT_RESTRICTED_EMAIL: "tars-restricted@diamond.test",
      PLAYWRIGHT_RESTRICTED_PASSWORD: adminPassword,
      PHASE14_SHOT_DIR: shotDir,
    };
    const pwArgs = [
      "playwright",
      "test",
      "--workers=1",
      ...(grep ? ["-g", `"${grep.replaceAll('"', "")}"`] : []),
      "e2e/tars-status.visual.spec.ts",
      "e2e/tars-session.visual.spec.ts",
      "e2e/tars-phase14.visual.spec.ts",
    ];
    const pw = spawnSync("npx", pwArgs, {
      cwd: frontendRoot,
      env: pwEnv,
      stdio: "inherit",
      shell: true,
    });
    exitCode = pw.status ?? 1;

    process.stdout.write(
      `\n${JSON.stringify({ apiPort, webPort, database: "haidara_test", playwrightExit: exitCode }, null, 2)}\n`,
    );
  } finally {
    killChild(backend);
    killChild(frontend);
  }
  process.exit(exitCode);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});