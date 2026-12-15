import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Page } from "playwright";
import { env } from "src/config/env";
import type { PortalFlowContext } from "src/tars-worker/flows/flow-context";

const INPUT_RE = /<input\b[^>]*>/gi;
const SENSITIVE_NAME = /(password|otp|token|secret|credential)/i;

export function maskInputsInHtml(html: string): string {
  return html.replace(INPUT_RE, (tag) => {
    if (SENSITIVE_NAME.test(tag)) {
      return tag.replace(/value\s*=\s*("[^"]*"|'[^']*')/i, 'value="***"');
    }
    return tag.replace(/value\s*=\s*("[^"]*"|'[^']*')/i, 'value="***"');
  });
}

function storageRoot(): string {
  const runtime = process.env.FILE_STORAGE_DIR?.trim();
  return runtime || env.FILE_STORAGE_DIR;
}

export async function captureEvidence(
  page: Page,
  key: string,
  ctx?: PortalFlowContext,
): Promise<{ evidenceKey: string; dir: string }> {
  if (process.env.DIAMOND_INSTANCE) {
    if (!ctx?.transport.uploadEvidence) throw Error("No evidence channel");
    // Synthetic diagnostics contain only an allowlisted path, never DOM, query or pixels.
    const path = new URL(page.url()).pathname;
    const label = ["/", "/otp", "/contract", "/home", "/geo", "/fines", "/salik-trips"].includes(path)
      ? path
      : "unknown";
    await ctx.transport.uploadEvidence({
      workerId: ctx.workerId,
      evidenceKey: key,
      html: "<p>Synthetic checkpoint " + label + "</p>",
    });
    return { evidenceKey: key, dir: "" };
  }
  const base = path.join(storageRoot(), "tars-evidence", key);
  await mkdir(base, { recursive: true });
  // Retain a structural count only. Page text, pixels and field values can all carry PII.
  const inputs = await page.locator("input").count();
  const html = "<p>Checkpoint</p>" + '<input disabled value="***">'.repeat(Math.min(inputs, 100));
  const htmlPath = path.join(base, "page.html");
  await writeFile(htmlPath, html, "utf8");
  if (ctx?.transport.uploadEvidence) {
    await ctx.transport.uploadEvidence({
      evidenceKey: key,
      workerId: ctx.workerId,
      html,
    });
  }
  return { evidenceKey: key, dir: base };
}
