import type { TarsFineSyncKind, TarsPortalJob, TarsPortalKind } from "@prisma/client";
import type { Prisma } from "@prisma/client";
import type { NormalizedRoadObservationInput } from "src/modules/road-liabilities/road-liability.types";
import type { PortalAccountView } from "src/tars-worker/transport/portal-account-view";

export interface WorkerClaimResult {
  job: TarsPortalJob | null;
}

export interface WorkerCompleteInput {
  jobId: string;
  workerId: string;
  attempt: number;
  result: Prisma.InputJsonValue;
  evidenceKey?: string | null;
}

export interface WorkerFailInput {
  jobId: string;
  workerId: string;
  attempt: number;
  errorCode: string;
  retry: boolean;
  evidenceKey?: string | null;
}

export interface WorkerAccountSecrets {
  username: string;
  password: string;
}

export interface TarsWorkerTransport {
  claim(workerId: string): Promise<WorkerClaimResult>;
  heartbeat(jobId: string, workerId: string): Promise<boolean>;
  complete(input: WorkerCompleteInput): Promise<boolean>;
  fail(input: WorkerFailInput): Promise<boolean>;
  getAccountSecrets(
    companyId: number,
    portal: "TARS" | "SALIK",
    workerId: string,
  ): Promise<WorkerAccountSecrets | null>;
  getSession(companyId: number, portal: "TARS" | "SALIK", workerId: string): Promise<string | null>;
  putSession(
    companyId: number,
    portal: "TARS" | "SALIK",
    storageStateJson: string,
    workerId: string,
  ): Promise<void>;
  uploadEvidence?(input: {
    evidenceKey: string;
    workerId: string;
    html?: string;
    screenshotBase64?: string;
  }): Promise<void>;
  getPortalAccount?(
    companyId: number,
    portal: TarsPortalKind,
    workerId: string,
  ): Promise<PortalAccountView | null>;
  setPortalSessionStatus?(
    companyId: number,
    portal: TarsPortalKind,
    workerId: string,
    patch: {
      sessionStatus: string;
      lastFailureCode?: string | null;
      lastLoginAt?: string | null;
      sessionExpiresAt?: string | null;
    },
  ): Promise<void>;
  markWaitingOtp?(jobId: string, workerId: string, stage?: string | null): Promise<void | boolean>;
  pauseWaitingInput?(
    jobId: string,
    workerId: string,
    input: {
      stage: string;
      externalRentalDid?: string | null;
      result: Prisma.InputJsonValue;
    },
  ): Promise<boolean>;
  consumeRenterOtp?(jobId: string, workerId: string): Promise<string | null>;
  getContractIntegration?(
    contractId: string,
    workerId: string,
  ): Promise<{ externalRentalDid: string | null } | null>;
  ingestObservations?(
    workerId: string,
    input: {
      companyId: number;
      portal: TarsPortalKind;
      syncKind: TarsFineSyncKind;
      observations: NormalizedRoadObservationInput[];
      rejectedCount?: number;
    },
  ): Promise<Record<string, unknown>>;
  notifyLoginOtpRequired?(input: {
    workerId: string;
    jobId: string;
    companyId: number;
    portal: TarsPortalKind;
    companyName: string;
  }): Promise<void>;
  waitLoginOtp?(
    companyId: number,
    portal: TarsPortalKind,
    workerId: string,
    timeoutMs: number,
    pollIntervalMs: number,
  ): Promise<string | null>;
  clearLoginOtp?(companyId: number, portal: TarsPortalKind, workerId: string): Promise<void>;
  recordFinesSyncError?(
    companyId: number,
    kind: TarsFineSyncKind,
    errorCode: string,
    workerId: string,
  ): Promise<void>;
  runFinesCycle?(): Promise<unknown>;
  runLifecycleCycle?(): Promise<unknown>;
  scheduleEgressChecks?(): Promise<unknown>;
  recordSubmissionIntent?(
    jobId: string,
    workerId: string,
    input: { phase: string; contractNumber?: string | null },
  ): Promise<void>;
}