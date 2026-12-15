import { createHash } from "node:crypto";
export const slots = [
  "contract",
  "passport",
  "license",
  "identity",
  "driverIdentity",
  "driverLicense",
] as const;
export type DocumentSlot = (typeof slots)[number];
export type JobFile = {
  slot: DocumentSlot;
  jobId: string;
  contractId: string;
  mime: string;
  size: number;
  sha256: string;
  content: string;
};
export type FileRequest = { workerId: string; jobId: string; slot: DocumentSlot };
export const MAX_BYTES = 4 * 1024 * 1024;
export const hashBytes = (b: Buffer) => createHash("sha256").update(b).digest("hex");
export function verifyFile(bytes: Buffer, mime: string) {
  const valid =
    mime === "application/pdf"
      ? bytes.subarray(0, 5).toString() === "%PDF-" && bytes.subarray(-1024).includes("%%EOF")
      : mime === "image/png"
        ? bytes.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex")) &&
          bytes.subarray(-12).includes("IEND")
        : mime === "image/jpeg" &&
          bytes[0] === 255 &&
          bytes[1] === 216 &&
          bytes[2] === 255 &&
          bytes.at(-2) === 255 &&
          bytes.at(-1) === 217;
  if (!valid || bytes.length > MAX_BYTES) throw Error("DOCUMENT_INVALID");
}
export function unpackDocument(
  file: JobFile,
  expected: Pick<JobFile, "jobId" | "contractId" | "slot">,
  allowed: readonly string[],
) {
  if (
    file.slot !== expected.slot ||
    file.jobId !== expected.jobId ||
    file.contractId !== expected.contractId ||
    !allowed.includes(file.mime) ||
    file.content.length > Math.ceil(MAX_BYTES / 3) * 4
  )
    throw Error("DOCUMENT_SCOPE");
  const bytes = Buffer.from(file.content, "base64");
  try {
    verifyFile(bytes, file.mime);
    if (
      bytes.length !== file.size ||
      hashBytes(bytes) !== file.sha256 ||
      bytes.toString("base64") !== file.content
    )
      throw Error("DOCUMENT_INTEGRITY");
    return bytes;
  } catch (error) {
    bytes.fill(0);
    throw error;
  }
}
