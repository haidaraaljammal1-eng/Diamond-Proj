import type { Prisma, PrismaClient, TarsPortalJobKind } from "@prisma/client";
import { TARS_ERROR_REASONS } from "src/modules/integrations/tars/tars.errors";
import { CREATE_RENTAL_STAGE } from "src/modules/integrations/tars/tars-create-rental.payload";
import { buildReturnRentalJobPayload } from "src/modules/integrations/tars/tars-return-rental.payload";
import { buildCancelRentalJobPayload } from "src/modules/integrations/tars/tars-cancel-rental.payload";
import { createPortalJobQueue } from "src/modules/integrations/tars-portal/portal-job.queue";
import type {
  TarsAsyncStatusResult,
  TarsAuthReadinessResult,
  TarsCompleteContractInput,
  TarsContractAcceptanceInput,
  TarsCreateRentalInput,
  TarsDigitalAcceptanceInput,
  TarsDrivingLicenseInquiryInput,
  TarsDrivingLicenseInquiryResult,
  TarsHandoverEvidenceInput,
  TarsHandoverInput,
  TarsOtpRequestInput,
  TarsOtpRequestResult,
  TarsOtpVerifyInput,
  TarsOtpVerifyResult,
  TarsProvider,
  TarsProviderResult,
  TarsRegisterContractInput,
  TarsReturnEvidenceInput,
  TarsReturnInput,
  TarsCancelRentalInput,
  TarsReturnRentalInput,
  TarsSettleRentalInput,
  TarsUpdateRentalInput,
  TarsUploadAttachmentInput,
  TarsUploadAttachmentResult,
  TarsVehicleIdentityResult,
  TarsVehicleLookupInput,
} from "src/modules/integrations/tars/tars.types";

function safeErrorCode(code: string | null | undefined): string {
  const normalized = (code ?? "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_]/g, "_")
    .slice(0, 64);
  return normalized || TARS_ERROR_REASONS.PROVIDER_ERROR;
}

function idsPayload(
  input: {
    company: { companyId: number };
    contract: { contractId: string };
    vehicle?: { vehicleId: number };
    customer?: { customerId: number };
    correlationSubject?: string;
  },
  extra: Record<string, string | number> = {},
) {
  return {
    companyId: input.company.companyId,
    contractId: input.contract.contractId,
    ...(input.vehicle ? { vehicleId: input.vehicle.vehicleId } : {}),
    ...(input.customer && input.customer.customerId > 0
      ? { customerId: input.customer.customerId }
      : {}),
    ...extra,
  };
}

const OFFICIAL_KIND = {
  CREATE_RENTAL: "CREATE_RENTAL",
  UPDATE_RENTAL: "UPDATE_RENTAL",
  RETURN_RENTAL: "RETURN_RENTAL",
  SETTLE_RENTAL: "SETTLE_RENTAL",
  CANCEL_RENTAL: "CANCEL_RENTAL",
} as const satisfies Record<string, TarsPortalJobKind>;

type OfficialPortalOp = keyof typeof OFFICIAL_KIND;

export class PortalTarsProvider implements TarsProvider {
  readonly name = "portal";
  readonly configured = true;

  private readonly prisma: PrismaClient;
  private readonly queue;

  constructor(
    readonly companyCode: string,
    prisma: PrismaClient,
  ) {
    this.prisma = prisma;
    this.queue = createPortalJobQueue(prisma);
  }

  private unsupported(): TarsProviderResult {
    return { success: false, errorCode: TARS_ERROR_REASONS.NOT_CONFIGURED };
  }

  async checkAuthReadiness(): Promise<TarsAuthReadinessResult> {
    return { ready: true };
  }

  private async enqueueOfficial(
    operationType: OfficialPortalOp,
    input: {
      company: { companyId: number };
      contract: { contractId: string; contractNumber: string };
      vehicle?: { vehicleId: number };
      customer?: { customerId: number };
      correlationSubject?: string;
      stage?: string | null;
      externalRentalDid?: string | null;
    },
    payload: Prisma.InputJsonValue,
  ): Promise<TarsProviderResult> {
    const correlation = input.correlationSubject ?? "v1";
    const dedupeKey = `${operationType}:${input.contract.contractId}:${correlation}`;
    const job = await this.queue.enqueue({
      companyId: input.company.companyId,
      portal: "TARS",
      kind: OFFICIAL_KIND[operationType],
      stage: input.stage ?? null,
      dedupeKey,
      payload,
      contractId: input.contract.contractId,
      contractNumber: input.contract.contractNumber,
      externalRentalDid: input.externalRentalDid ?? null,
    });
    return { accepted: true, providerRequestId: job.id };
  }

  /**
   * Single-job create: the payload is the typed, server-hydrated
   * TarsCreateRentalPayload built at Car-Out time (including its `missing`
   * list). No OPEN/ATTACH staging, no bare IDs.
   */
  async createRental(input: TarsCreateRentalInput): Promise<TarsProviderResult> {
    return this.enqueueOfficial(
      "CREATE_RENTAL",
      {
        company: input.company,
        contract: {
          contractId: input.contract.contractId,
          contractNumber: input.contract.contractNumber,
        },
        stage: CREATE_RENTAL_STAGE,
      },
      input as unknown as Prisma.InputJsonValue,
    );
  }

  async updateRental(input: TarsUpdateRentalInput): Promise<TarsProviderResult> {
    return this.enqueueOfficial(
      "UPDATE_RENTAL",
      { ...input, correlationSubject: input.correlationSubject },
      idsPayload(
        { ...input, correlationSubject: input.correlationSubject },
        { renewalId: input.correlationSubject },
      ),
    );
  }

  async returnRental(input: TarsReturnRentalInput): Promise<TarsProviderResult> {
    return this.enqueueOfficial(
      "RETURN_RENTAL",
      input,
      buildReturnRentalJobPayload(input, {
        damageIn: input.carInDamage,
        vehicleUndamaged: input.vehicleUndamaged,
      }),
    );
  }

  async cancelRental(input: TarsCancelRentalInput): Promise<TarsProviderResult> {
    return this.enqueueOfficial(
      "CANCEL_RENTAL",
      input,
      buildCancelRentalJobPayload({
        companyId: input.company.companyId,
        contractId: input.contract.contractId,
        contractNumber: input.contract.contractNumber,
        externalRentalDid: input.externalRentalDid,
        reason: input.reason,
      }),
    );
  }

  async settleRental(_input: TarsSettleRentalInput): Promise<TarsProviderResult> {
    return { success: false, errorCode: TARS_ERROR_REASONS.SETTLE_EXTERNAL_CLOSE_DISABLED };
  }

  async getAsyncRequestStatus(providerRequestId: string): Promise<TarsAsyncStatusResult> {
    const job = await this.prisma.tarsPortalJob.findUnique({ where: { id: providerRequestId } });
    if (!job) {
      return { status: "FAILED", errorCode: "PORTAL_JOB_NOT_FOUND" };
    }

    switch (job.status) {
      case "QUEUED":
      case "RUNNING":
        return { status: "PENDING" };
      case "WAITING_INPUT":
        return {
          status: "PENDING",
          waitingFor: job.stage?.trim() || "PORTAL_INPUT",
        };
      case "WAITING_OTP":
        return {
          status: "PENDING",
          waitingFor: job.stage?.trim() || "PORTAL_OTP",
        };
      case "SUCCEEDED": {
        const result = (job.result ?? {}) as Record<string, unknown>;
        return {
          status: "SUCCEEDED",
          externalRentalDid:
            typeof result.externalRentalDid === "string" ? result.externalRentalDid : job.externalRentalDid ?? undefined,
          externalReference:
            typeof result.externalReference === "string" ? result.externalReference : undefined,
        };
      }
      case "FAILED":
        return { status: "FAILED", errorCode: safeErrorCode(job.errorCode) };
      default:
        return { status: "PENDING" };
    }
  }

  async requestContractOtp(_input: TarsOtpRequestInput): Promise<TarsOtpRequestResult> {
    return { success: false, errorCode: TARS_ERROR_REASONS.NOT_CONFIGURED };
  }

  async verifyContractOtp(_input: TarsOtpVerifyInput): Promise<TarsOtpVerifyResult> {
    return { success: false, errorCode: TARS_ERROR_REASONS.NOT_CONFIGURED };
  }

  async lookupVehicle(_input: TarsVehicleLookupInput): Promise<TarsVehicleIdentityResult> {
    return { success: false, errorCode: TARS_ERROR_REASONS.NOT_CONFIGURED };
  }

  async registerVehicleIfRequired(_input: TarsVehicleLookupInput): Promise<TarsVehicleIdentityResult> {
    return { success: false, errorCode: TARS_ERROR_REASONS.NOT_CONFIGURED };
  }

  async inquireDrivingLicense(
    _input: TarsDrivingLicenseInquiryInput,
  ): Promise<TarsDrivingLicenseInquiryResult> {
    return { success: false, errorCode: TARS_ERROR_REASONS.NOT_CONFIGURED };
  }

  async uploadAttachment(_input: TarsUploadAttachmentInput): Promise<TarsUploadAttachmentResult> {
    return { success: false, errorCode: TARS_ERROR_REASONS.NOT_CONFIGURED };
  }

  async submitHandoverEvidence(_input: TarsHandoverEvidenceInput): Promise<TarsProviderResult> {
    return this.unsupported();
  }

  async submitReturnEvidence(_input: TarsReturnEvidenceInput): Promise<TarsProviderResult> {
    return this.unsupported();
  }

  async linkDigitalAcceptance(_input: TarsDigitalAcceptanceInput): Promise<TarsProviderResult> {
    return this.unsupported();
  }

  async registerContract(_input: TarsRegisterContractInput): Promise<TarsProviderResult> {
    return this.unsupported();
  }

  async submitContractAcceptance(_input: TarsContractAcceptanceInput): Promise<TarsProviderResult> {
    return this.unsupported();
  }

  async submitHandover(_input: TarsHandoverInput): Promise<TarsProviderResult> {
    return this.unsupported();
  }

  async submitReturn(_input: TarsReturnInput): Promise<TarsProviderResult> {
    return this.unsupported();
  }

  async completeContract(_input: TarsCompleteContractInput): Promise<TarsProviderResult> {
    return this.unsupported();
  }
}