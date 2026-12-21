/**
 * Runs each integration test file in its own Node process with a fresh
 * haidara_test reset, so suites cannot pollute one another.
 */
import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import path from "node:path";
import { buildIntegrationProcessEnv } from "../tests/helpers/integration-harness";

const backendRoot = process.cwd();
const integrationDir = path.join(backendRoot, "tests", "integration");
const allFiles = readdirSync(integrationDir)
  .filter((name) => name.endsWith(".test.ts"))
  .sort();
const requestedArgs = process.argv
  .slice(2)
  .map((arg) => path.basename(arg.trim()))
  .filter(Boolean);
const files =
  requestedArgs.length > 0
    ? requestedArgs.map((name) => {
        if (!allFiles.includes(name)) {
          console.error(`Unknown integration test file: ${name}`);
          process.exit(1);
        }
        return name;
      })
    : allFiles;

interface FileRunResult {
  file: string;
  status: "pass" | "fail" | "prepare_failed";
  tests: number;
  pass: number;
  fail: number;
  cancelled: number;
  skipped: number;
  todo: number;
}

function parseNodeTestSummary(
  output: string,
): Pick<FileRunResult, "tests" | "pass" | "fail" | "cancelled" | "skipped" | "todo"> {
  const readLast = (label: string): number => {
    const matches = [...output.matchAll(new RegExp(`ℹ ${label}\\s+(\\d+)`, "gm"))];
    const last = matches[matches.length - 1];
    return last ? Number.parseInt(last[1]!, 10) : 0;
  };
  return {
    tests: readLast("tests"),
    pass: readLast("pass"),
    fail: readLast("fail"),
    cancelled: readLast("cancelled"),
    skipped: readLast("skipped"),
    todo: readLast("todo"),
  };
}

async function runPrepare(env: NodeJS.ProcessEnv, maxAttempts = 3): Promise<{ ok: boolean; output: string }> {
  let combined = "";
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const prepare = spawnSync("npx", ["tsx", "scripts/reset-integration-database.ts"], {
      cwd: backendRoot,
      stdio: "pipe",
      shell: true,
      env,
      encoding: "utf8",
    });
    const chunk = `${prepare.stdout ?? ""}${prepare.stderr ?? ""}`;
    combined += chunk;
    if (prepare.status === 0) {
      if (attempt > 1) {
        process.stdout.write(`prepare succeeded on attempt ${attempt}\n`);
      }
      return { ok: true, output: combined };
    }
    const diag = `status=${String(prepare.status)} signal=${String(prepare.signal)} error=${prepare.error?.message ?? "none"}`;
    const retryable =
      chunk.trim().length === 0 ||
      Boolean(prepare.error) ||
      /deadlock|could not obtain lock|connection terminated|foreign key constraint|P2003|user_roles_roleId_fkey|role_permissions_roleId_fkey|vehicles_companyId_fkey|ECONNRESET|ETIMEDOUT/i.test(
        chunk,
      );
    if (retryable && attempt < maxAttempts) {
      process.stdout.write(`prepare attempt ${attempt} failed (${diag}); retrying...\n`);
      await new Promise((resolve) => setTimeout(resolve, attempt * 1000));
      continue;
    }
    process.stdout.write(`${chunk}\n[prepare failed: ${diag}]\n`);
    return { ok: false, output: combined };
  }
  return { ok: false, output: combined };
}

async function main(): Promise<void> {
  let integrationEnv: NodeJS.ProcessEnv;
  try {
    integrationEnv = buildIntegrationProcessEnv(process.env);
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }

  const results: FileRunResult[] = [];

  for (const file of files) {
    console.log(`\n=== ${file} ===`);
    const prepare = await runPrepare(integrationEnv);
    if (!prepare.ok) {
      results.push({
        file,
        status: "prepare_failed",
        tests: 0,
        pass: 0,
        fail: 0,
        cancelled: 0,
        skipped: 0,
        todo: 0,
      });
      continue;
    }

    const test = spawnSync(
      "npx",
      [
        "tsx",
        "--import",
        "./tests/helpers/integration-bootstrap.ts",
        "--test",
        path.join("tests", "integration", file),
      ],
      { cwd: backendRoot, stdio: "pipe", env: integrationEnv, shell: true, encoding: "utf8" },
    );
    const output = `${test.stdout ?? ""}${test.stderr ?? ""}`;
    process.stdout.write(output);
    const summary = parseNodeTestSummary(output);
    const fileFailed = test.status !== 0 || summary.fail > 0 || summary.cancelled > 0;
    results.push({
      file,
      status: fileFailed ? "fail" : "pass",
      ...summary,
    });
  }

  const discoveredFiles = files.length;
  const executedFiles = results.filter((row) => row.status !== "prepare_failed").length;
  const prepareFailedFiles = results.filter((row) => row.status === "prepare_failed").length;
  const failedFiles = results.filter((row) => row.status === "fail").length;
  const passedFiles = results.filter((row) => row.status === "pass").length;
  const totalTests = results.reduce((sum, row) => sum + row.tests, 0);
  const totalPass = results.reduce((sum, row) => sum + row.pass, 0);
  const totalFail = results.reduce((sum, row) => sum + row.fail, 0);
  const totalCancelled = results.reduce((sum, row) => sum + row.cancelled, 0);
  const totalSkipped = results.reduce((sum, row) => sum + row.skipped, 0);
  const totalTodo = results.reduce((sum, row) => sum + row.todo, 0);
  const unaccounted = totalTests - (totalPass + totalFail + totalCancelled + totalSkipped + totalTodo);

  console.log("\n=== Integration sweep summary ===");
  console.log(`discovered files: ${discoveredFiles}`);
  console.log(`executed files:   ${executedFiles}`);
  console.log(`passed files:     ${passedFiles}`);
  console.log(`failed files:     ${failedFiles}`);
  console.log(`prepare failed:   ${prepareFailedFiles}`);
  console.log(`tests total:      ${totalTests}`);
  console.log(`pass:             ${totalPass}`);
  console.log(`fail:             ${totalFail}`);
  console.log(`cancelled:        ${totalCancelled}`);
  console.log(`skipped:          ${totalSkipped}`);
  console.log(`todo:             ${totalTodo}`);
  console.log(`unaccounted:      ${unaccounted}`);
  console.log("\nPer file:");
  for (const row of results) {
    const status =
      row.status === "prepare_failed"
        ? "PREPARE_FAIL"
        : row.status === "fail"
          ? row.fail === 0 && row.cancelled > 0
            ? "CANCELLED"
            : "FAIL"
          : row.skipped > 0
            ? "PASS*"
            : "PASS";
    console.log(
      `  ${row.file.padEnd(48)} ${status.padEnd(12)} tests=${String(row.tests).padStart(3)} pass=${String(row.pass).padStart(3)} fail=${String(row.fail).padStart(2)} cancel=${String(row.cancelled).padStart(2)} skip=${String(row.skipped).padStart(2)}`,
    );
  }

  const exitFailures = prepareFailedFiles + failedFiles;
  process.exit(exitFailures > 0 ? 1 : 0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
