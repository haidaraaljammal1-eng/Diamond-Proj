import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { corsHeadersForOrigin, isCorsOriginAllowed } from "src/lib/http/cors-origin";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { createContractsService } from "src/modules/contracts/contracts.service";
import {
  CarInDraftPatchSchema,
  CarInPhotoQuerySchema,
  CarInHandoverSchema,
  CarOutDraftPatchSchema,
  CarOutPhotoQuerySchema,
  CarOutHandoverSchema,
  ConfirmPaymentSchema,
  ConfirmRoadLiabilityChargeParam,
  ConfirmRoadLiabilityChargeSchema,
  ContractDetailSchema,
  ContractIdParam,
  ContractLinkIssuedSchema,
  ContractListItemSchema,
  CreateOfferSchema,
  OfficialContractStaffTermsSchema,
  OfficialContractViewSchema,
  OFFICIAL_SIGNATURE_SLOT_PATHS,
  ListContractsQuerySchema,
  PaymentCheckoutSchema,
  ReconcileSchema,
  ReconciliationLineInputSchema,
  ReconciliationLineParam,
  ReconciliationLinkIssuedSchema,
  ReconciliationRoadLiabilitiesSchema,
  FullReconciliationReadSchema,
  RenewSchema,
} from "src/modules/contracts/contracts.schema";
import {
  ContractTarsResponseSchema,
  TarsCloseAgreementBodySchema,
} from "src/modules/integrations/tars/tars.schema";
import { createTarsPortalContractAdminService } from "src/modules/integrations/tars-portal/tars-portal-contract-admin.service";
import { TARS_OFFICIAL_OPERATION_TYPES } from "src/modules/integrations/tars/tars.constants";
import { commonErrorResponses, dataResponse, listResponse } from "src/lib/http/response";
import { PERMISSIONS } from "src/constants/permissions";
import { requireAuth } from "src/lib/context/auth-context";
import { AppError } from "src/lib/errors/app-error";
import { ErrorCode } from "src/constants/error-codes";
import { createStaffDeferredRoadChargeService } from "src/modules/road-liabilities/staff-deferred-road-charge.service";
import { consumeContractPdfBootstrapToken } from "src/modules/contracts/contract-pdf-bootstrap-store";
import { createContractPdfService } from "src/modules/contracts/contract-pdf.service";
import {
  StaffDeferredRegisterResultSchema,
  StaffManualChargeInputSchema,
} from "src/modules/road-liabilities/staff-manual-charge.schema";

import { ManualRegistrationSchema, RecordManualRegistrationSchema } from "src/modules/contracts/manual-registration.schema";
import { createManualRegistrationService } from "src/modules/contracts/manual-registration.service";

const InspectionPhotoParam = ContractIdParam.extend({ photoId: z.string().uuid() });
const PostCloseReceivableParam = ContractIdParam.extend({ receivableId: z.string().uuid() });
const OfficialSignatureStaffParam = ContractIdParam.extend({ slot: z.enum(["hirer", "additional-driver", "sponsor"]) });

export default async function contractsAdminRoutes(fastify: FastifyInstance) {
  const app = fastify.withTypeProvider<ZodTypeProvider>();
  const contracts = createContractsService(fastify);
  const contractPdf = createContractPdfService(fastify);
  const deferredCharges = createStaffDeferredRoadChargeService(fastify);
  // Read-only integration state. Contracts business logic never calls TARS —
  // see DOCU/04-api-contracts/tars-integration.md.
  const tarsPortalContracts = createTarsPortalContractAdminService(fastify);

  app.get(
    "/",
    {
      schema: {
        summary: "List rental contracts",
        operationId: "listContracts",
        tags: ["Contracts"],
        permissions: [PERMISSIONS.CONTRACTS_READ],
        querystring: ListContractsQuerySchema,
        response: { 200: listResponse(ContractListItemSchema), ...commonErrorResponses },
      },
    },
    async (request) => contracts.list(request.query),
  );

  app.get(
    "/:id",
    {
      schema: {
        summary: "Get a rental contract",
        operationId: "getContract",
        tags: ["Contracts"],
        permissions: [PERMISSIONS.CONTRACTS_READ],
        params: ContractIdParam,
        response: { 200: dataResponse(ContractDetailSchema), ...commonErrorResponses },
      },
    },
    async (request) => ({ data: await contracts.get(request.params.id) }),
  );

  app.get(
    "/pdf-render/bootstrap/:token",
    {
      schema: {
        summary: "One-time contract PDF render bootstrap (Playwright)",
        operationId: "getContractPdfRenderBootstrap",
        tags: ["Contracts"],
        params: z.object({ token: z.string().uuid() }),
        response: { 200: z.any(), ...commonErrorResponses },
      },
    },
    async (request) => {
      const payload = consumeContractPdfBootstrapToken(request.params.token);
      if (!payload) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: "PDF render session expired or invalid.",
          statusCode: 404,
        });
      }
      return { data: payload };
    },
  );

  app.get(
    "/:id/pdf",
    {
      schema: {
        summary: "Download official contract PDF (always regenerated from current data)",
        operationId: "getContractPdf",
        tags: ["Contracts"],
        permissions: [PERMISSIONS.CONTRACTS_READ],
        params: ContractIdParam,
        querystring: z.object({ download: z.coerce.boolean().optional() }),
        response: { 200: z.any(), ...commonErrorResponses },
      },
    },
    async (request, reply) => {
      requireAuth(request);
      const { buffer, filename } = await contractPdf.generateContractPdf(request.params.id);
      const disposition = request.query.download ? "attachment" : "inline";
      return reply
        .header("Content-Type", "application/pdf")
        .header("Content-Disposition", `${disposition}; filename="${filename}"`)
        .header("Cache-Control", "private, no-store, no-cache, must-revalidate")
        .header("Pragma", "no-cache")
        .send(buffer);
    },
  );

  app.get(
    "/:id/tars",
    {
      schema: {
        summary: "Get TARS integration state for a contract",
        operationId: "getContractTarsState",
        tags: ["Contracts"],
        // Reading integration state is part of reading the contract — no
        // separate TARS permission is invented for a read-only projection.
        permissions: [PERMISSIONS.CONTRACTS_READ],
        params: ContractIdParam,
        response: { 200: dataResponse(ContractTarsResponseSchema), ...commonErrorResponses },
      },
    },
    async (request) => ({
      data: { tars: await tarsPortalContracts.getIntegrationState(request.params.id) },
    }),
  );

  const manualRegistration = createManualRegistrationService(fastify.prisma);
  app.get("/:id/manual-registration", {
    schema: {
      summary: "Read the contract's staff-assisted TARS registration record",
      operationId: "getContractManualRegistration", tags: ["Contracts"],
      permissions: [PERMISSIONS.CONTRACTS_READ], params: ContractIdParam,
      response: { 200: dataResponse(ManualRegistrationSchema), ...commonErrorResponses },
    },
  }, async (request, reply) => {
    reply.header("Cache-Control", "private, no-store");
    return { data: await manualRegistration.get(request.params.id, requireAuth(request)) };
  });

  app.put("/:id/manual-registration", {
    schema: {
      summary: "Record a staff-confirmed external registration reference without syncing it",
      operationId: "recordContractManualRegistration", tags: ["Contracts"],
      permissions: [PERMISSIONS.CONTRACTS_CAR_OUT], params: ContractIdParam,
      body: RecordManualRegistrationSchema,
      response: { 200: dataResponse(ManualRegistrationSchema), ...commonErrorResponses },
    },
  }, async (request) => {
    const data = await manualRegistration.record(request.params.id, request.body.reference, requireAuth(request), request);
    // The domain audits the committed write in the same transaction; repeat PUTs are no-ops.
    request.setAudit({ skip: true });
    return { data };
  });

  const TarsOpParam = ContractIdParam.extend({
    type: z.enum(TARS_OFFICIAL_OPERATION_TYPES),
  });

  app.post(
    "/:id/tars/close",
    {
      schema: {
        summary: "Staff-initiated Close TARS agreement (RETURN_RENTAL; uses Car-In data)",
        operationId: "closeContractTarsAgreement",
        tags: ["Contracts"],
        permissions: [PERMISSIONS.TARS_OPERATE],
        params: ContractIdParam,
        body: TarsCloseAgreementBodySchema,
        response: { 200: dataResponse(z.unknown()), ...commonErrorResponses },
      },
    },
    async (request) => {
      const idempotencyKey =
        typeof request.headers["idempotency-key"] === "string"
          ? request.headers["idempotency-key"].trim()
          : "";
      if (!idempotencyKey) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: "An idempotency key is required",
          statusCode: 400,
        });
      }
      const data = await tarsPortalContracts.closeTarsAgreement(
        request.params.id,
        requireAuth(request),
        idempotencyKey,
      );
      request.setAudit({
        action: "contract.tars_close_requested",
        entityType: "contract",
        entityId: request.params.id,
        metadata: { operationType: "RETURN_RENTAL", idempotencyKey },
      });
      return { data };
    },
  );

  app.post(
    "/:id/tars/operations/:type/retry",
    {
      schema: {
        summary: "Resume a paused portal job after correcting missing input",
        operationId: "retryContractTarsOperation",
        tags: ["Contracts"],
        permissions: [PERMISSIONS.TARS_OPERATE],
        params: TarsOpParam,body:z.object({jobId:z.string().uuid(),employeeName:z.string().trim().min(1).max(120).optional()}).strict(),
        response: { 200: dataResponse(z.unknown()), ...commonErrorResponses },
      },
    },
    async (request) => {
      const idempotencyKey =
        typeof request.headers["idempotency-key"] === "string"
          ? request.headers["idempotency-key"].trim()
          : "";
      if (!idempotencyKey) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: "An idempotency key is required",
          statusCode: 400,
        });
      }
      const data = await tarsPortalContracts.retryOperation(
        request.params.id,
        request.params.type,
        requireAuth(request), request.body,
      );
      request.setAudit({
        action: "contract.tars_operation_retry",
        entityType: "contract",
        entityId: request.params.id,
        metadata: { operationType: request.params.type,jobId:request.body.jobId,employeeMappingChanged:!!request.body.employeeName },
      });
      return { data };
    },
  );

  app.get(
    "/:id/tars/stream",
    {
      schema: {
        summary: "SSE tick when TARS integration state changes for a contract",
        operationId: "streamContractTarsState",
        tags: ["Contracts"],
        permissions: [PERMISSIONS.CONTRACTS_READ],
        params: ContractIdParam,
        response: { 200: z.string(), ...commonErrorResponses },
      },
      config: { compress: false, rateLimit: { max: 40, timeWindow: "1 minute" } },
    },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const origin = typeof request.headers.origin === "string" ? request.headers.origin : undefined;
      if (origin && !isCorsOriginAllowed(origin)) {
        throw new AppError({
          code: ErrorCode.FORBIDDEN,
          message: "Origin not allowed",
          statusCode: 403,
        });
      }
      request.setAudit({ skip: true });
      const contractId = (request.params as { id: string }).id;
      reply.hijack();
      reply.raw.writeHead(200, {
        ...corsHeadersForOrigin(origin),
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-store, must-revalidate",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      });
      reply.raw.flushHeaders?.();
      const write = (value: string) => {
        if (!reply.raw.writableEnded) reply.raw.write(value);
      };
      write(": ping\n\n");
      let lastPayload = "";
      const poll = async () => {
        try {
          const state = await tarsPortalContracts.getIntegrationState(contractId);
          const payload = JSON.stringify(state);
          if (payload !== lastPayload) {
            lastPayload = payload;
            write("event: tars.contract\ndata: {}\n\n");
          }
        } catch {
          /* transient read failure: keep the timer and retry on the next tick */
        }
      };
      await poll().catch(() => cleanup());
      const timer = setInterval(() => void poll(), 2000);
      timer.unref?.();
      const heartbeat = setInterval(() => write(": ping\n\n"), 15_000);
      heartbeat.unref?.();
      let cleaned = false;
      const cleanup = () => {
        if (cleaned) return;
        cleaned = true;
        clearInterval(timer);
        clearInterval(heartbeat);
        if (!reply.raw.writableEnded) reply.raw.end();
      };
      reply.raw.on("close", cleanup);
      request.raw.on("aborted", cleanup);
    },
  );

  app.post(
    "/offers",
    {
      schema: {
        summary: "Create a rental contract offer from a vehicle",
        operationId: "createContractOffer",
        tags: ["Contracts"],
        permissions: [PERMISSIONS.CONTRACTS_MANAGE],
        body: CreateOfferSchema,
        response: { 201: dataResponse(ContractDetailSchema), ...commonErrorResponses },
      },
    },
    async (request, reply) => {
      const actor = requireAuth(request);
      const contract = await contracts.createOffer(request.body, actor.id);
      request.setAudit({
        action: "contracts.create",
        entityType: "contract",
        entityId: contract.id,
      });
      reply.status(201);
      return { data: contract };
    },
  );

  app.patch(
    "/:id/official-contract/terms",
    {
      schema: {
        summary: "Set staff-owned official contract terms",
        description:
          "Plate Code, contract-visible Notes, included km per day, extra-km rate (before signing) and Vehicle IN damage marks. Customers see these read-only.",
        operationId: "updateOfficialContractTerms",
        tags: ["Contracts"],
        permissions: [PERMISSIONS.CONTRACTS_MANAGE],
        params: ContractIdParam,
        body: OfficialContractStaffTermsSchema,
        response: { 200: dataResponse(OfficialContractViewSchema), ...commonErrorResponses },
      },
    },
    async (request) => {
      requireAuth(request);
      const result = await contracts.updateOfficialContractTerms(request.params.id, request.body);
      request.setAudit({
        action: "contracts.official_contract_terms",
        entityType: "contract",
        entityId: request.params.id,
        metadata: { fields: result.fields },
      });
      return { data: result.view };
    },
  );

  app.post(
    "/:id/rental-link",
    {
      schema: {
        summary: "Generate a rental link for a contract offer",
        operationId: "generateContractRentalLink",
        tags: ["Contracts"],
        permissions: [PERMISSIONS.CONTRACTS_MANAGE],
        params: ContractIdParam,
        response: { 200: dataResponse(ContractLinkIssuedSchema), ...commonErrorResponses },
      },
    },
    async (request) => {
      const actor = requireAuth(request);
      const data = await contracts.generateLink(request.params.id, "RENTAL", actor.id);
      request.setAudit({
        action: "contracts.rental_link",
        entityType: "contract",
        entityId: request.params.id,
      });
      return { data };
    },
  );

  app.post(
    "/:id/payment/confirm",
    {
      schema: {
        summary: "[Deprecated] Manual payment confirmation is disabled in V1",
        description:
          "Stripe is the only supported V1 customer payment method. This route always returns MANUAL_PAYMENT_DISABLED.",
        operationId: "confirmContractPayment",
        tags: ["Contracts"],
        deprecated: true,
        hide: true,
        permissions: [PERMISSIONS.CONTRACTS_MANAGE],
        params: ContractIdParam,
        body: ConfirmPaymentSchema,
        response: { 200: dataResponse(ContractDetailSchema), ...commonErrorResponses },
      },
    },
    async (request) => {
      const actor = requireAuth(request);
      const key = request.headers["idempotency-key"];
      const data = await contracts.confirmPayment(
        request.params.id,
        request.body,
        actor.id,
        typeof key === "string" ? key : undefined,
      );
      request.setAudit({
        action: "contracts.payment_confirm",
        entityType: "contract",
        entityId: request.params.id,
      });
      return { data };
    },
  );

  app.get(
    "/:id/official-contract/signatures/:slot/stream",
    {
      schema: {
        summary: "Stream a signed official contract signature to staff",
        operationId: "streamStaffOfficialContractSignature",
        tags: ["Contracts"],
        permissions: [PERMISSIONS.CONTRACTS_READ],
        params: OfficialSignatureStaffParam,
        response: { 200: z.any(), ...commonErrorResponses },
      },
    },
    async (request, reply) => {
      requireAuth(request);
      const slot = OFFICIAL_SIGNATURE_SLOT_PATHS[request.params.slot];
      const { mimeType, stream } = await contracts.openStaffOfficialSignature(request.params.id, slot);
      return reply.header("content-type", mimeType).header("cache-control", "private, no-store").send(stream);
    },
  );

  app.get(
    "/:id/car-out",
    {
      schema: {
        summary: "Read Contract Car-Out preparation and completed handover",
        operationId: "getContractCarOut",
        tags: ["Contracts"], permissions: [PERMISSIONS.CONTRACTS_READ],
        params: ContractIdParam,
        response: { 200: dataResponse(CarOutHandoverSchema), ...commonErrorResponses },
      },
    },
    async (request) => ({ data: (await contracts.get(request.params.id)).carOutHandover }),
  );

  app.patch(
    "/:id/car-out",
    {
      schema: {
        summary: "Save PAID Contract Car-Out draft without handover",
        operationId: "saveContractCarOutDraft",
        tags: ["Contracts"], permissions: [PERMISSIONS.CONTRACTS_CAR_OUT],
        params: ContractIdParam, body: CarOutDraftPatchSchema,
        response: { 200: dataResponse(CarOutHandoverSchema), ...commonErrorResponses },
      },
    },
    async (request) => {
      requireAuth(request);
      const data = await contracts.saveCarOutDraft(request.params.id, request.body);
      request.setAudit({ action: "contracts.car_out_draft", entityType: "contract", entityId: request.params.id });
      return { data };
    },
  );

  app.post(
    "/:id/car-out/photos",
    {
      schema: {
        summary: "Upload or replace one PAID Contract OUT photo slot",
        operationId: "uploadContractCarOutPhoto",
        tags: ["Contracts"], permissions: [PERMISSIONS.CONTRACTS_CAR_OUT],
        params: ContractIdParam, querystring: CarOutPhotoQuerySchema,
        consumes: ["multipart/form-data"],
        response: { 200: dataResponse(CarOutHandoverSchema), ...commonErrorResponses },
      },
    },
    async (request) => {
      const file = await request.file();
      if (!file) throw AppError.validation("OUT photo is required");
      const data = await contracts.uploadCarOutPhoto(request.params.id, request.query.angle, file, requireAuth(request).id);
      request.setAudit({ action: "contracts.car_out_photo", entityType: "contract", entityId: request.params.id });
      return { data };
    },
  );

  app.delete(
    "/:id/car-out/photos/:photoId",
    {
      schema: {
        summary: "Delete one draft OUT photo slot",
        operationId: "deleteContractCarOutPhoto",
        tags: ["Contracts"], permissions: [PERMISSIONS.CONTRACTS_CAR_OUT],
        params: InspectionPhotoParam,
        response: { 200: dataResponse(CarOutHandoverSchema), ...commonErrorResponses },
      },
    },
    async (request) => {
      requireAuth(request);
      const data = await contracts.deleteCarOutPhoto(request.params.id, request.params.photoId);
      request.setAudit({ action: "contracts.car_out_photo_delete", entityType: "contract", entityId: request.params.id });
      return { data };
    },
  );

  app.post(
    "/:id/car-out/signature",
    {
      schema: {
        summary: "Capture or replace the PAID Contract hirer OUT signature",
        operationId: "uploadContractCarOutSignature",
        tags: ["Contracts"], permissions: [PERMISSIONS.CONTRACTS_CAR_OUT],
        params: ContractIdParam, consumes: ["multipart/form-data"],
        response: { 200: dataResponse(CarOutHandoverSchema), ...commonErrorResponses },
      },
    },
    async (request) => {
      const file = await request.file();
      if (!file) throw AppError.validation("Hirer OUT signature is required");
      const data = await contracts.uploadCarOutSignature(request.params.id, file, requireAuth(request).id);
      request.setAudit({ action: "contracts.car_out_signature", entityType: "contract", entityId: request.params.id });
      return { data };
    },
  );

  app.get(
    "/:id/car-out/signature/stream",
    {
      schema: {
        summary: "Stream secured hirer OUT signature",
        operationId: "streamContractCarOutSignature",
        tags: ["Contracts"], permissions: [PERMISSIONS.CONTRACTS_READ],
        params: ContractIdParam, response: { 200: z.any(), ...commonErrorResponses },
      },
    },
    async (request, reply) => {
      const { attachment, stream } = await contracts.openCarOutSignatureStream(request.params.id);
      return reply.header("content-type", attachment.mimeType).send(stream);
    },
  );

  app.post(
    "/:id/car-out/complete",
    {
      schema: {
        summary: "Complete saved Car-Out handover and activate rental",
        operationId: "completeContractCarOut",
        tags: ["Contracts"], permissions: [PERMISSIONS.CONTRACTS_CAR_OUT, PERMISSIONS.CONTRACTS_ACTIVATE],
        params: ContractIdParam,
        response: { 200: dataResponse(ContractDetailSchema), ...commonErrorResponses },
      },
    },
    async (request) => {
      const key = request.headers["idempotency-key"];
      const data = await contracts.carOut(
        request.params.id,
        requireAuth(request).id,
        typeof key === "string" ? key : undefined,
      );
      request.setAudit({ action: "contracts.car_out", entityType: "contract", entityId: request.params.id });
      return { data };
    },
  );

  app.post(
    "/:id/return-link",
    {
      schema: {
        summary: "Generate a return link (contract stays ACTIVE until the hirer confirms)",
        operationId: "generateContractReturnLink",
        tags: ["Contracts"],
        permissions: [PERMISSIONS.CONTRACTS_RETURN],
        params: ContractIdParam,
        response: { 200: dataResponse(ContractLinkIssuedSchema), ...commonErrorResponses },
      },
    },
    async (request) => {
      const actor = requireAuth(request);
      const data = await contracts.generateLink(request.params.id, "RETURN", actor.id);
      request.setAudit({
        action: "contracts.return_link",
        entityType: "contract",
        entityId: request.params.id,
      });
      return { data };
    },
  );

  app.post(
    "/:id/rental-request/cancel",
    {
      schema: {
        summary: "Permanently delete an eligible pre-payment rental request",
        operationId: "deletePendingRentalRequest",
        tags: ["Contracts"],
        permissions: [PERMISSIONS.CONTRACTS_MANAGE],
        params: ContractIdParam,
        body: z.object({ vehicleId: z.number().int().positive().optional() }).optional(),
        response: {
          200: dataResponse(
            z.object({
              contractId: z.string().uuid(),
              vehicleId: z.number().int(),
              contractNumber: z.string(),
              deleted: z.literal(true),
            }),
          ),
          ...commonErrorResponses,
        },
      },
    },
    async (request) => {
      const actor = requireAuth(request);
      const body = request.body ?? {};
      const data = await contracts.deletePendingRentalRequest(request.params.id, actor.id, {
        expectedVehicleId: body.vehicleId,
      });
      request.setAudit({
        action: "contracts.rental_request_delete",
        entityType: "contract",
        entityId: request.params.id,
      });
      return { data: { ...data, deleted: true as const } };
    },
  );

  app.post(
    "/:id/return/start",
    {
      schema: {
        summary: "Staff return intent — ACTIVE to RETOUT (early or scheduled return)",
        operationId: "startContractReturnStaff",
        tags: ["Contracts"],
        permissions: [PERMISSIONS.CONTRACTS_RETURN],
        params: ContractIdParam,
        response: { 200: dataResponse(ContractDetailSchema), ...commonErrorResponses },
      },
    },
    async (request) => {
      const actor = requireAuth(request);
      const data = await contracts.confirmReturnStaff(request.params.id, actor.id);
      request.setAudit({
        action: "contracts.return_start",
        entityType: "contract",
        entityId: request.params.id,
      });
      return { data };
    },
  );

  app.get(
    "/:id/car-in",
    {
      schema: {
        summary: "Read the staged Car-In draft and completed handover",
        operationId: "getContractCarIn",
        tags: ["Contracts"], permissions: [PERMISSIONS.CONTRACTS_READ],
        params: ContractIdParam,
        response: { 200: dataResponse(CarInHandoverSchema), ...commonErrorResponses },
      },
    },
    async (request) => ({ data: (await contracts.get(request.params.id)).carInHandover }),
  );

  app.patch(
    "/:id/car-in",
    {
      schema: {
        summary: "Save RETOUT Contract Car-In draft without completing the return",
        operationId: "saveContractCarInDraft",
        tags: ["Contracts"], permissions: [PERMISSIONS.CONTRACTS_RETURN],
        params: ContractIdParam, body: CarInDraftPatchSchema,
        response: { 200: dataResponse(CarInHandoverSchema), ...commonErrorResponses },
      },
    },
    async (request) => {
      requireAuth(request);
      const data = await contracts.saveCarInDraft(request.params.id, request.body);
      request.setAudit({ action: "contracts.car_in_draft", entityType: "contract", entityId: request.params.id });
      return { data };
    },
  );

  app.post(
    "/:id/car-in/photos",
    {
      schema: {
        summary: "Upload or replace one RETOUT Contract IN photo slot",
        operationId: "uploadContractCarInPhoto",
        tags: ["Contracts"], permissions: [PERMISSIONS.CONTRACTS_RETURN],
        params: ContractIdParam, querystring: CarInPhotoQuerySchema,
        consumes: ["multipart/form-data"],
        response: { 200: dataResponse(CarInHandoverSchema), ...commonErrorResponses },
      },
    },
    async (request) => {
      const file = await request.file();
      if (!file) throw AppError.validation("IN photo is required");
      const data = await contracts.uploadCarInPhoto(request.params.id, request.query.angle, file, requireAuth(request).id);
      request.setAudit({ action: "contracts.car_in_photo", entityType: "contract", entityId: request.params.id });
      return { data };
    },
  );

  app.delete(
    "/:id/car-in/photos/:photoId",
    {
      schema: {
        summary: "Delete one draft IN photo slot",
        operationId: "deleteContractCarInPhoto",
        tags: ["Contracts"], permissions: [PERMISSIONS.CONTRACTS_RETURN],
        params: InspectionPhotoParam,
        response: { 200: dataResponse(CarInHandoverSchema), ...commonErrorResponses },
      },
    },
    async (request) => {
      requireAuth(request);
      const data = await contracts.deleteCarInPhoto(request.params.id, request.params.photoId);
      request.setAudit({ action: "contracts.car_in_photo_delete", entityType: "contract", entityId: request.params.id });
      return { data };
    },
  );

  app.post(
    "/:id/car-in/signature",
    {
      schema: {
        summary: "Capture or replace the RETOUT Contract hirer IN signature",
        operationId: "uploadContractCarInSignature",
        tags: ["Contracts"], permissions: [PERMISSIONS.CONTRACTS_RETURN],
        params: ContractIdParam, consumes: ["multipart/form-data"],
        response: { 200: dataResponse(CarInHandoverSchema), ...commonErrorResponses },
      },
    },
    async (request) => {
      const file = await request.file();
      if (!file) throw AppError.validation("Hirer IN signature is required");
      const data = await contracts.uploadCarInSignature(request.params.id, file, requireAuth(request).id);
      request.setAudit({ action: "contracts.car_in_signature", entityType: "contract", entityId: request.params.id });
      return { data };
    },
  );

  app.get(
    "/:id/car-in/signature/stream",
    {
      schema: {
        summary: "Stream secured hirer IN signature",
        operationId: "streamContractCarInSignature",
        tags: ["Contracts"], permissions: [PERMISSIONS.CONTRACTS_READ],
        params: ContractIdParam, response: { 200: z.any(), ...commonErrorResponses },
      },
    },
    async (request, reply) => {
      const { attachment, stream } = await contracts.openCarInSignatureStream(request.params.id);
      return reply.header("content-type", attachment.mimeType).send(stream);
    },
  );

  app.post(
    "/:id/car-in/complete",
    {
      schema: {
        summary: "Complete the saved Car-In draft and move the contract to REVIEW",
        operationId: "completeContractCarIn",
        tags: ["Contracts"], permissions: [PERMISSIONS.CONTRACTS_RETURN],
        params: ContractIdParam,
        response: { 200: dataResponse(ContractDetailSchema), ...commonErrorResponses },
      },
    },
    async (request) => {
      const actor = requireAuth(request);
      const key = request.headers["idempotency-key"];
      const data = await contracts.completeCarInStaff(
        request.params.id,
        actor.id,
        typeof key === "string" ? key : undefined,
      );
      request.setAudit({ action: "contracts.car_in", entityType: "contract", entityId: request.params.id });
      return { data };
    },
  );

  app.post(
    "/:id/car-in",
    {
      schema: {
        summary: "[Deprecated] Alias for the Car-In complete route",
        description:
          "Superseded by PATCH /:id/car-in (save the draft) and POST /:id/car-in/complete " +
          "(finish it). This route no longer reads a body; it completes whatever draft " +
          "was already saved, exactly like /:id/car-in/complete.",
        operationId: "contractCarIn",
        tags: ["Contracts"],
        deprecated: true,
        hide: true,
        permissions: [PERMISSIONS.CONTRACTS_RETURN],
        params: ContractIdParam,
        response: { 200: dataResponse(ContractDetailSchema), ...commonErrorResponses },
      },
    },
    async (request) => {
      const actor = requireAuth(request);
      const key = request.headers["idempotency-key"];
      const data = await contracts.completeCarInStaff(
        request.params.id,
        actor.id,
        typeof key === "string" ? key : undefined,
      );
      request.setAudit({
        action: "contracts.car_in",
        entityType: "contract",
        entityId: request.params.id,
      });
      return { data };
    },
  );

  app.post(
    "/:id/reconcile",
    {
      schema: {
        summary: "Create or update contract reconciliation",
        operationId: "reconcileContract",
        tags: ["Contracts"],
        permissions: [PERMISSIONS.CONTRACTS_RECONCILE],
        params: ContractIdParam,
        body: ReconcileSchema,
        response: { 200: dataResponse(ContractDetailSchema), ...commonErrorResponses },
      },
    },
    async (request) => {
      const actor = requireAuth(request);
      const data = await contracts.reconcile(request.params.id, request.body, actor.id);
      request.setAudit({
        action: "contracts.reconcile",
        entityType: "contract",
        entityId: request.params.id,
      });
      return { data };
    },
  );

  app.get(
    "/:id/reconciliation",
    {
      schema: {
        summary: "Load full final reconciliation read model for staff",
        operationId: "getContractFullReconciliation",
        tags: ["Contracts"],
        permissions: [PERMISSIONS.CONTRACTS_RECONCILE],
        params: ContractIdParam,
        response: { 200: dataResponse(FullReconciliationReadSchema), ...commonErrorResponses },
      },
    },
    async (request) => {
      requireAuth(request);
      return { data: await contracts.getFullReconciliation(request.params.id) };
    },
  );

  app.post(
    "/:id/reconciliation/lines",
    {
      schema: {
        summary: "Add a manual reconciliation line before finalization",
        operationId: "addContractReconciliationLine",
        tags: ["Contracts"],
        permissions: [PERMISSIONS.CONTRACTS_RECONCILE],
        params: ContractIdParam,
        body: ReconciliationLineInputSchema,
        response: { 200: dataResponse(ContractDetailSchema), ...commonErrorResponses },
      },
    },
    async (request) => {
      const actor = requireAuth(request);
      const data = await contracts.addReconciliationLine(request.params.id, request.body, actor.id);
      request.setAudit({
        action: "contracts.reconciliation_line_add",
        entityType: "contract",
        entityId: request.params.id,
      });
      return { data };
    },
  );

  app.patch(
    "/:id/reconciliation/lines/:lineId",
    {
      schema: {
        summary: "Update a manual reconciliation line before finalization",
        operationId: "updateContractReconciliationLine",
        tags: ["Contracts"],
        permissions: [PERMISSIONS.CONTRACTS_RECONCILE],
        params: ReconciliationLineParam,
        body: ReconciliationLineInputSchema,
        response: { 200: dataResponse(ContractDetailSchema), ...commonErrorResponses },
      },
    },
    async (request) => {
      const actor = requireAuth(request);
      const data = await contracts.updateReconciliationLine(
        request.params.id,
        request.params.lineId,
        request.body,
        actor.id,
      );
      request.setAudit({
        action: "contracts.reconciliation_line_update",
        entityType: "contract",
        entityId: request.params.id,
      });
      return { data };
    },
  );

  app.delete(
    "/:id/reconciliation/lines/:lineId",
    {
      schema: {
        summary: "Delete a manual reconciliation line before finalization",
        operationId: "deleteContractReconciliationLine",
        tags: ["Contracts"],
        permissions: [PERMISSIONS.CONTRACTS_RECONCILE],
        params: ReconciliationLineParam,
        response: { 200: dataResponse(ContractDetailSchema), ...commonErrorResponses },
      },
    },
    async (request) => {
      const actor = requireAuth(request);
      const data = await contracts.deleteReconciliationLine(
        request.params.id,
        request.params.lineId,
        actor.id,
      );
      request.setAudit({
        action: "contracts.reconciliation_line_delete",
        entityType: "contract",
        entityId: request.params.id,
      });
      return { data };
    },
  );

  app.post(
    "/:id/reconciliation/finalize",
    {
      schema: {
        summary: "Finalize reconciliation; zero balance closes the contract",
        operationId: "finalizeContractReconciliation",
        tags: ["Contracts"],
        permissions: [PERMISSIONS.CONTRACTS_RECONCILE],
        params: ContractIdParam,
        response: { 200: dataResponse(ContractDetailSchema), ...commonErrorResponses },
      },
    },
    async (request) => {
      const actor = requireAuth(request);
      const key = request.headers["idempotency-key"];
      const data = await contracts.finalizeReconciliation(
        request.params.id,
        actor.id,
        typeof key === "string" ? key : undefined,
      );
      request.setAudit({
        action: "contracts.reconciliation_finalize",
        entityType: "contract",
        entityId: request.params.id,
      });
      return { data };
    },
  );

  app.post(
    "/:id/reconciliation/cash/settle",
    {
      schema: {
        summary: "Confirm cash collection for a finalized reconciliation balance",
        operationId: "settleContractReconciliationCash",
        tags: ["Contracts"],
        permissions: [PERMISSIONS.CONTRACTS_RECONCILE],
        params: ContractIdParam,
        response: { 200: dataResponse(ContractDetailSchema), ...commonErrorResponses },
      },
    },
    async (request) => {
      const actor = requireAuth(request);
      const key = request.headers["idempotency-key"];
      const data = await contracts.settleReconciliationCash(
        request.params.id,
        actor.id,
        typeof key === "string" ? key : undefined,
      );
      request.setAudit({
        action: "contracts.reconciliation_cash_settle",
        entityType: "contract",
        entityId: request.params.id,
      });
      return { data };
    },
  );

  app.post(
    "/:id/reconciliation/link",
    {
      schema: {
        summary: "Finalize reconciliation and issue a public payment link",
        operationId: "generateContractReconciliationLink",
        tags: ["Contracts"],
        permissions: [PERMISSIONS.CONTRACTS_RECONCILE],
        params: ContractIdParam,
        response: { 200: dataResponse(ReconciliationLinkIssuedSchema), ...commonErrorResponses },
      },
    },
    async (request) => {
      const actor = requireAuth(request);
      const data = await contracts.generateReconciliationLink(request.params.id, actor.id);
      request.setAudit({
        action: "contracts.reconciliation_link",
        entityType: "contract",
        entityId: request.params.id,
      });
      return { data };
    },
  );

  app.post(
    "/:id/deferred-road-charge",
    {
      schema: {
        summary: "Register a deferred traffic/Salik charge for reconciliation collection",
        operationId: "registerContractDeferredRoadCharge",
        tags: ["Contracts"],
        permissions: [PERMISSIONS.VIOLATIONS_CHARGE],
        params: ContractIdParam,
        body: StaffManualChargeInputSchema,
        response: {
          200: dataResponse(StaffDeferredRegisterResultSchema),
          ...commonErrorResponses,
        },
      },
    },
    async (request) => {
      const actor = requireAuth(request);
      const key = request.headers["idempotency-key"];
      if (typeof key !== "string" || !key.trim()) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: "Idempotency-Key header is required",
        });
      }
      const data = await deferredCharges.register(
        request.params.id,
        request.body,
        actor.id,
        key.trim(),
      );
      request.setAudit({
        action: "contracts.deferred_road_charge",
        entityType: "contract",
        entityId: request.params.id,
      });
      return { data };
    },
  );

  app.get(
    "/:id/reconciliation/road-liabilities",
    {
      schema: {
        summary: "List chargeable and attached road liabilities for reconciliation",
        operationId: "listContractReconciliationRoadLiabilities",
        tags: ["Contracts"],
        permissions: [PERMISSIONS.CONTRACTS_RECONCILE],
        params: ContractIdParam,
        response: { 200: dataResponse(ReconciliationRoadLiabilitiesSchema), ...commonErrorResponses },
      },
    },
    async (request) => {
      requireAuth(request);
      const data = await contracts.listReconciliationRoadLiabilities(request.params.id);
      return { data };
    },
  );

  app.post(
    "/:id/reconciliation/road-liabilities/:roadLiabilityId/confirm-charge",
    {
      schema: {
        summary: "Confirm the customer charge for a confirmed road liability",
        operationId: "confirmContractRoadLiabilityCharge",
        tags: ["Contracts"],
        permissions: [PERMISSIONS.CONTRACTS_RECONCILE],
        params: ConfirmRoadLiabilityChargeParam,
        body: ConfirmRoadLiabilityChargeSchema,
        response: { 200: dataResponse(ContractDetailSchema), ...commonErrorResponses },
      },
    },
    async (request) => {
      const actor = requireAuth(request);
      const key = request.headers["idempotency-key"];
      const data = await contracts.confirmRoadLiabilityCharge(
        request.params.id,
        request.params.roadLiabilityId,
        request.body,
        actor.id,
        typeof key === "string" ? key : undefined,
      );
      request.setAudit({
        action: "contracts.confirm_road_liability_charge",
        entityType: "contract",
        entityId: request.params.id,
      });
      return { data };
    },
  );

  app.post(
    "/:id/reconciliation/payment",
    {
      schema: {
        summary: "Start Stripe checkout for an approved reconciliation balance",
        operationId: "startReconciliationPayment",
        tags: ["Contracts"],
        permissions: [PERMISSIONS.CONTRACTS_RECONCILE],
        params: ContractIdParam,
        response: { 200: dataResponse(PaymentCheckoutSchema), ...commonErrorResponses },
      },
    },
    async (request) => {
      const actor = requireAuth(request);
      const data = await contracts.startReconciliationPayment(request.params.id, actor.id);
      request.setAudit({
        action: "contracts.reconciliation_payment",
        entityType: "contract",
        entityId: request.params.id,
      });
      return { data };
    },
  );

  app.post(
    "/:id/post-close-receivables/:receivableId/payment",
    {
      schema: {
        summary: "Start Stripe checkout for an open post-close receivable",
        operationId: "startPostCloseReceivablePayment",
        tags: ["Contracts"],
        permissions: [PERMISSIONS.VIOLATIONS_CHARGE],
        params: PostCloseReceivableParam,
        response: { 200: dataResponse(PaymentCheckoutSchema), ...commonErrorResponses },
      },
    },
    async (request) => {
      const actor = requireAuth(request);
      const data = await contracts.startPostClosePayment(
        request.params.id,
        request.params.receivableId,
        actor.id,
      );
      request.setAudit({
        action: "contracts.post_close_payment",
        entityType: "contract",
        entityId: request.params.id,
      });
      return { data };
    },
  );

  app.post(
    "/:id/close",
    {
      schema: {
        summary: "Close a reviewed contract and release the vehicle",
        operationId: "closeContract",
        tags: ["Contracts"],
        permissions: [PERMISSIONS.CONTRACTS_CLOSE],
        params: ContractIdParam,
        response: { 200: dataResponse(ContractDetailSchema), ...commonErrorResponses },
      },
    },
    async (request) => {
      const actor = requireAuth(request);
      const key = request.headers["idempotency-key"];
      const data = await contracts.close(
        request.params.id,
        actor.id,
        typeof key === "string" ? key : undefined,
      );
      request.setAudit({
        action: "contracts.close",
        entityType: "contract",
        entityId: request.params.id,
      });
      return { data };
    },
  );

  app.post(
    "/:id/renewal-link",
    {
      schema: {
        summary: "Generate a renewal link for an active contract",
        operationId: "generateContractRenewalLink",
        tags: ["Contracts"],
        permissions: [PERMISSIONS.CONTRACTS_RENEW],
        params: ContractIdParam,
        body: RenewSchema,
        response: { 200: dataResponse(ContractLinkIssuedSchema), ...commonErrorResponses },
      },
    },
    async (request) => {
      const actor = requireAuth(request);
      const data = await contracts.generateLink(
        request.params.id,
        "RENEWAL",
        actor.id,
        request.body,
      );
      request.setAudit({
        action: "contracts.renewal_link",
        entityType: "contract",
        entityId: request.params.id,
      });
      return { data };
    },
  );

  app.post(
    "/:id/renewals/:renewalId/cash/settle",
    {
      schema: {
        summary: "Confirm cash collection for an applied office renewal",
        operationId: "settleContractRenewalCash",
        tags: ["Contracts"],
        permissions: [PERMISSIONS.CONTRACTS_RENEW],
        params: z.object({
          id: z.string().uuid(),
          renewalId: z.string().uuid(),
        }),
        response: { 200: dataResponse(ContractDetailSchema), ...commonErrorResponses },
      },
    },
    async (request) => {
      const actor = requireAuth(request);
      const key = request.headers["idempotency-key"];
      const data = await contracts.settleRenewalCash(
        request.params.id,
        request.params.renewalId,
        actor.id,
        typeof key === "string" ? key : undefined,
      );
      request.setAudit({
        action: "contracts.renewal_cash_settle",
        entityType: "contract",
        entityId: request.params.id,
      });
      return { data };
    },
  );

  app.post(
    "/:id/renewals/:renewalId/cancel",
    {
      schema: {
        summary: "Cancel a pending electronic renewal offer",
        operationId: "cancelContractRenewalElectronic",
        tags: ["Contracts"],
        permissions: [PERMISSIONS.CONTRACTS_RENEW],
        params: z.object({
          id: z.string().uuid(),
          renewalId: z.string().uuid(),
        }),
        response: { 200: dataResponse(ContractDetailSchema), ...commonErrorResponses },
      },
    },
    async (request) => {
      const actor = requireAuth(request);
      const data = await contracts.cancelElectronicRenewal(
        request.params.id,
        request.params.renewalId,
        actor.id,
      );
      request.setAudit({
        action: "contracts.renewal_cancel",
        entityType: "contract",
        entityId: request.params.id,
      });
      return { data };
    },
  );

  app.post(
    "/:id/renew",
    {
      schema: {
        summary: "Renew an active contract",
        operationId: "renewContract",
        tags: ["Contracts"],
        permissions: [PERMISSIONS.CONTRACTS_RENEW],
        params: ContractIdParam,
        body: RenewSchema,
        response: { 200: dataResponse(ContractDetailSchema), ...commonErrorResponses },
      },
    },
    async (request) => {
      const actor = requireAuth(request);
      const key = request.headers["idempotency-key"];
      const data = await contracts.renew(
        request.params.id,
        request.body,
        actor.id,
        typeof key === "string" ? key : undefined,
      );
      request.setAudit({
        action: "contracts.renew",
        entityType: "contract",
        entityId: request.params.id,
      });
      return { data };
    },
  );

  app.get(
    "/:id/car-out/photos/:photoId/stream",
    {
      schema: {
        summary: "Stream a Car-Out inspection photo",
        operationId: "streamContractCarOutPhoto",
        tags: ["Contracts"],
        permissions: [PERMISSIONS.CONTRACTS_READ],
        params: InspectionPhotoParam,
        response: { 200: z.any(), ...commonErrorResponses },
      },
    },
    async (request, reply) => {
      const { attachment, stream } = await contracts.openInspectionStream(
        request.params.id,
        "out",
        request.params.photoId,
      );
      return reply.header("content-type", attachment.mimeType).send(stream);
    },
  );

  app.get(
    "/:id/car-in/photos/:photoId/stream",
    {
      schema: {
        summary: "Stream a Car-In inspection photo",
        operationId: "streamContractCarInPhoto",
        tags: ["Contracts"],
        permissions: [PERMISSIONS.CONTRACTS_READ],
        params: InspectionPhotoParam,
        response: { 200: z.any(), ...commonErrorResponses },
      },
    },
    async (request, reply) => {
      const { attachment, stream } = await contracts.openInspectionStream(
        request.params.id,
        "in",
        request.params.photoId,
      );
      return reply.header("content-type", attachment.mimeType).send(stream);
    },
  );
}
