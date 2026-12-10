import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Page } from "playwright";
import { env } from "src/config/env";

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
): Promise<{ evidenceKey: string; dir: string }> {
  const base = path.join(storageRoot(), "tars-evidence", key);
  await mkdir(base, { recursive: true });
  const shot = path.join(base, "screenshot.png");
  await page.screenshot({ path: shot, fullPage: false });
  const html = maskInputsInHtml(await page.content());
  await writeFile(path.join(base, "page.html"), html, "utf8");
  return { evidenceKey: key, dir: base };
}