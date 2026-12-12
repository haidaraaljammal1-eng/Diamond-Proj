/**
 * Worker evidence keys name a directory inside the tars-evidence namespace.
 * The worker generates them as `<jobId>-<label>-<attempt>` where jobId is the
 * portal job UUID it currently holds. A caller-supplied key must never escape
 * the evidence directory (no separators, no dot segments, no absolute paths)
 * and must name the job it belongs to so the API can bind the write to the
 * worker holding that job's lease.
 */

const JOB_ID_PREFIX_RE =
  /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/;
const SAFE_TAIL_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

export const EVIDENCE_KEY_MAX_LENGTH = 256;

/**
 * Extract the owning portal job id from an evidence key, or null when the key
 * is not a confined, job-bound evidence key. Rejects traversal (`..`, `/`,
 * `\`), absolute paths, foreign namespaces, and oversized keys.
 */
export function parseEvidenceKeyJobId(evidenceKey: string): string | null {
  if (typeof evidenceKey !== "string") return null;
  if (evidenceKey.length === 0 || evidenceKey.length > EVIDENCE_KEY_MAX_LENGTH) return null;
  if (evidenceKey.includes("/") || evidenceKey.includes("\\")) return null;
  if (evidenceKey.includes("..")) return null;
  const match = JOB_ID_PREFIX_RE.exec(evidenceKey);
  if (!match) return null;
  const jobId = match[0].toLowerCase();
  const tail = evidenceKey.slice(match[0].length);
  if (!tail.startsWith("-")) return null;
  if (!SAFE_TAIL_RE.test(tail.slice(1))) return null;
  return jobId;
}
