import type { FastifyInstance } from "fastify";
import { AppError } from "src/lib/errors/app-error";
import {
  hashBytes,
  verifyFile,
  MAX_BYTES,
  type FileRequest,
  type JobFile,
} from "../tars/portal-document";
import { createFilesService } from "src/modules/files/files.service";
import { createContractPdfService } from "src/modules/contracts/contract-pdf.service";
import { readPortalSubmissionIntent } from "./portal-external-mutation";
import { portalGloballyEnabled } from "./portal-active.cache";
import { PORTAL_JOB_STALE_MS } from "./portal-job.constants";

type Source = { bytes: Buffer; mime: string };
// Test data is registered by the test process only. No fallback from DEMO to business storage.
export const testFiles = new WeakMap<FastifyInstance["prisma"], Map<string, Source>>();
export async function jobDocument(
  app: FastifyInstance,
  { jobId, workerId, slot }: FileRequest,
): Promise<JobFile> {
  const db = app.prisma;
  async function owned() {
    const job = await db.tarsPortalJob.findFirst({
      where: {
        id: jobId,
        lockedBy: workerId,
        kind: "CREATE_RENTAL",
        portal: "TARS",
        status: { in: ["RUNNING", "WAITING_OTP"] },
        heartbeatAt: { gt: new Date(Date.now() - PORTAL_JOB_STALE_MS) },
      },
    });
    if (
      !job?.contractId ||
      !job.contractNumber ||
      readPortalSubmissionIntent(job) ||
      !portalGloballyEnabled() ||
      !(await db.tarsPortalAccount.findFirst({
        where: {
          companyId: job.companyId,
          portal: "TARS",
          enabled: true,
          leaseOwner: workerId,
          leaseExpiresAt: { gt: new Date() },
        },
      }))
    )
      throw AppError.forbidden();
    const data = job.payload as {
      contract?: { contractId: string; contractNumber: string };
      company?: { companyId: number };
    };
    if (
      data?.contract?.contractId !== job.contractId ||
      data.contract.contractNumber !== job.contractNumber ||
      data.company?.companyId !== job.companyId
    )
      throw AppError.forbidden();
    return { ...job, contractId: job.contractId };
  }
  const job = await owned();
  const { contractId, companyId } = job;
  async function resolve(): Promise<Source> {
    if (process.env.NODE_ENV === "test" && process.env.RUN_INTEGRATION === "true") {
      const item = testFiles.get(db)?.get([companyId, contractId, slot].join(":"));
      if (item) return { ...item, bytes: Buffer.from(item.bytes) };
    }
    if (job.dedupeKey.startsWith("uae-demo:")) throw AppError.forbidden();
    const contract = await db.contract.findFirst({
      where: {
        id: contractId,
        companyId,
        contractNumber: job.contractNumber!,
        status: "ACTIVE",
        customerId: { not: null },
      },
      select: {
        customerId: true,
        acceptance: { select: { acceptedAt: true } },
        officialSignatures: { where: { slot: "HIRER" }, select: { attachmentId: true } },
        documents: { where: { supersededAt: null }, select: { type: true, attachmentId: true } },
      },
    });
    if (!contract?.acceptance || contract.officialSignatures.length !== 1) throw AppError.forbidden();
    if (slot === "contract") {
      const { buffer } = await createContractPdfService(app).generateContractPdf(contractId);
      return { bytes: buffer, mime: "application/pdf" };
    }
    // No authoritative identity or additional-driver attachment relation yet.
    if (slot !== "passport" && slot !== "license") throw AppError.forbidden();
    const docs = contract.documents.filter(
      (d) => d.type === (slot === "passport" ? "PASSPORT" : "DRIVING_LICENSE"),
    );
    if (docs.length !== 1 || !docs[0]?.attachmentId) throw AppError.forbidden();
    const { stream, attachment } = await createFilesService(app).openDownload(docs[0].attachmentId);
    const chunks: Buffer[] = [];
    let size = 0;
    try {
      if (!attachment.checksum || attachment.size > MAX_BYTES) throw AppError.forbidden();
      for await (const part of stream) {
        const chunk = Buffer.from(part);
        size += chunk.length;
        if (size > MAX_BYTES) throw AppError.forbidden();
        chunks.push(chunk);
      }
      const bytes = Buffer.concat(chunks);
      if (bytes.length !== attachment.size || hashBytes(bytes) !== attachment.checksum) {
        bytes.fill(0);
        throw AppError.forbidden();
      }
      return { bytes, mime: attachment.mimeType };
    } finally {
      stream.destroy();
      for (const chunk of chunks) chunk.fill(0);
    }
  }
  const { bytes, mime } = await resolve();
  try {
    verifyFile(bytes, mime);
    const check = await owned();
    if (
      check.contractId !== contractId ||
      check.companyId !== companyId ||
      check.attempt !== job.attempt
    )
      throw AppError.forbidden();
    return {
      jobId,
      contractId,
      slot,
      mime,
      size: bytes.length,
      sha256: hashBytes(bytes),
      content: bytes.toString("base64"),
    };
  } finally {
    bytes.fill(0);
  }
}
