import type { TarsPortalJob } from "@prisma/client";
import type { Prisma } from "@prisma/client";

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
  uploadEvidence?(jobId: string, workerId: string, attempt: number, localPath: string): Promise<void>;
  runFinesCycle?(): Promise<unknown>;
  runLifecycleCycle?(): Promise<unknown>;
}