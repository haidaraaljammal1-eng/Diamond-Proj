import { z } from "zod";
import { PaginationQuerySchema } from "src/lib/http/pagination";
import { BooleanQueryParam } from "src/lib/master-data/code";

/** Demo-aligned operational status values (stable API contract). */
export const VehicleOperationalStatusDtoSchema = z.enum(["available", "rented", "service"]);
export type VehicleOperationalStatusDto = z.infer<typeof VehicleOperationalStatusDtoSchema>;

/// Compact owning-company reference carried on every Vehicle projection, so a
/// fleet list never needs one company lookup per row. Legal names stay out: they
/// belong to the official contract, not to fleet screens.
export const VehicleCompanyRefSchema = z.object({
  id: z.number().int(),
  code: z.string(),
  displayName: z.string(),
  accentColor: z.string(),
});
export type VehicleCompanyRef = z.infer<typeof VehicleCompanyRefSchema>;

export const VehiclePublicSchema = z.object({
  id: z.number().int(),
  company: VehicleCompanyRefSchema,
  vin: z.string().nullable(),
  vehicleName: z.string().nullable(),
  modelId: z.number().int().nullable(),
  modelYear: z.number().int().nullable(),
  // CX display context only (free-text ERP/import label, e.g. "Pearl White").
  color: z.string().nullable(),
  plateNumber: z.string().nullable(),
  hourlyRate: z.number().int().nullable(),
  dailyRate: z.number().int().nullable(),
  weeklyRate: z.number().int().nullable(),
  monthlyRate: z.number().int().nullable(),
  operationalStatus: VehicleOperationalStatusDtoSchema,
  externalId: z.string().nullable(),
  isActive: z.boolean(),
  createdAt: z.date(),
  updatedAt: z.date(),
});
export type VehiclePublic = z.infer<typeof VehiclePublicSchema>;

const ModelRefSchema = z.object({
  id: z.number().int(),
  code: z.string(),
  name: z.string(),
});

export const VehicleImageSchema = z.object({
  id: z.string(),
  attachmentId: z.string(),
  sortOrder: z.number().int(),
  isPrimary: z.boolean(),
  mimeType: z.string(),
  /** Authenticated download path (vehicles.read). */
  url: z.string(),
});
export type VehicleImage = z.infer<typeof VehicleImageSchema>;

export const VehicleVideoSchema = z.object({
  id: z.string().uuid(),
  attachmentId: z.string().uuid(),
  durationSec: z.number().positive(),
  mimeType: z.string(),
  size: z.number().int().positive(),
  /** Authenticated stream path (`vehicles.read`); mint play access for browser playback. */
  streamPath: z.string(),
});
export type VehicleVideo = z.infer<typeof VehicleVideoSchema>;

export const VehicleVideoPlayAccessSchema = z.object({
  streamUrl: z.string(),
  expiresAt: z.date(),
});

/**
 * Current blocking rental context from Contracts (PAID / ACTIVE / RETOUT).
 * PAID means reserved and ready for Car-Out while operationalStatus stays AVAILABLE.
 * REVIEW after Car-In is not possession and is never currentRental.
 * Never denormalized on Vehicle.
 */
export const VehicleCurrentRentalSchema = z
  .object({
    contractId: z.string(),
    contractNumber: z.string(),
    customerName: z.string(),
    endAt: z.date(),
    status: z.enum(["paid", "active", "retout"]),
    awaitingHandover: z.boolean(),
  })
  .nullable();

export const VehicleReservationSchema = z.object({
  isReserved: z.boolean(),
  contractId: z.string().nullable(),
  contractNumber: z.string().nullable(),
  status: z.literal("PAID").nullable(),
  awaitingHandover: z.boolean(),
});

export const VehiclePrePaymentFollowUpSchema = z.object({
  contractId: z.string(),
  contractNumber: z.string(),
  status: z.enum(["awaiting", "form", "signed"]),
  customerName: z.string().nullable(),
});

export const FleetAttentionTierSchema = z.enum(["handover", "urgent_follow_up"]).nullable();

export const VehicleActiveMaintenanceOrderSchema = z
  .object({
    id: z.number().int(),
    status: z.enum(["SCHEDULED", "IN_SERVICE", "READY_FOR_PICKUP"]),
  })
  .nullable();

export const VehicleCardSchema = VehiclePublicSchema.extend({
  displayName: z.string(),
  model: ModelRefSchema.nullable(),
  primaryImage: VehicleImageSchema.nullable(),
  currentRental: VehicleCurrentRentalSchema,
  reservation: VehicleReservationSchema,
  isBookable: z.boolean(),
  /** Global Requires Attention tier for this card, when applicable. */
  fleetAttentionTier: FleetAttentionTierSchema,
  prePaymentFollowUps: z.array(VehiclePrePaymentFollowUpSchema),
});
export type VehicleCard = z.infer<typeof VehicleCardSchema>;

export const VehicleDetailSchema = VehicleCardSchema.extend({
  gallery: z.array(VehicleImageSchema),
  video: VehicleVideoSchema.nullable(),
  activeMaintenanceOrder: VehicleActiveMaintenanceOrderSchema,
});
export type VehicleDetail = z.infer<typeof VehicleDetailSchema>;

export const ListVehiclesQuerySchema = PaginationQuerySchema.extend({
  search: z.string().trim().min(1).optional(),
  /** Owning company filter. One stable dimension; omit for every company. */
  companyId: z.coerce.number().int().positive().optional(),
  modelId: z.coerce.number().int().positive().optional(),
  /** Active fleet type/name filter (direct vehicleName or legacy model name). */
  vehicleType: z.string().trim().min(1).optional(),
  active: BooleanQueryParam,
  /** Fleet page filter — omit or `all` for every operational status. */
  status: z
    .enum(["all", "available", "rented", "service"])
    .optional()
    .default("all"),
  sort: z.string().optional(),
});

export const FleetVehicleTypeOptionSchema = z.object({
  value: z.string(),
  label: z.string(),
});
export type FleetVehicleTypeOption = z.infer<typeof FleetVehicleTypeOptionSchema>;

export const VehicleWhatsAppShareBodySchema = z
  .object({
    conversationId: z.string().uuid().optional(),
    providerContactId: z.string().trim().min(1).max(128).optional(),
    photoIds: z.array(z.string().uuid()).max(4).optional(),
  })
  .refine(
    (body) => {
      const hasConversation = Boolean(body.conversationId);
      const hasContact = Boolean(body.providerContactId);
      return hasConversation !== hasContact;
    },
    { message: "Provide exactly one of conversationId or providerContactId" },
  );

export const VehicleWhatsAppSharePhotoResultSchema = z.object({
  photoId: z.string().uuid(),
  status: z.enum(["SENT", "FAILED", "UNCERTAIN", "SKIPPED"]),
  messageId: z.string().uuid().optional(),
  reason: z.string().optional(),
});

export const VehicleWhatsAppShareResponseSchema = z.object({
  conversationId: z.string().uuid(),
  results: z.array(VehicleWhatsAppSharePhotoResultSchema),
});

const Vin = z.string().trim().min(1).max(64);
const ModelYear = z.number().int().min(1900).max(2100);
const ExternalId = z.string().trim().min(1).max(100);
const Color = z.string().trim().min(1).max(60);
const PlateNumber = z.string().trim().min(1).max(20);
const VehicleName = z.string().trim().min(1).max(120);
const Rate = z.number().int().nonnegative();

function hasCreateVehicleIdentity(body: {
  vehicleName?: string;
  modelId?: number | null;
}): boolean {
  if (body.vehicleName !== undefined) return true;
  return typeof body.modelId === "number" && body.modelId > 0;
}

/** Create accepts fleet fields only — operational status is always initialized server-side. */
export const CreateVehicleSchema = z
  .object({
    /** Required: staff choose the owning company when adding a vehicle. */
    companyId: z.number().int().positive(),
    vehicleName: VehicleName.optional(),
    vin: Vin.optional(),
    /** Optional legacy catalog link — omit entirely for direct-name Diamond fleet vehicles. */
    modelId: z.number().int().positive().nullable().optional(),
    modelYear: ModelYear.optional(),
    color: Color.optional(),
    plateNumber: PlateNumber.optional(),
    hourlyRate: Rate.optional(),
    dailyRate: Rate.optional(),
    weeklyRate: Rate.optional(),
    monthlyRate: Rate.optional(),
    externalId: ExternalId.optional(),
  })
  .refine(hasCreateVehicleIdentity, {
    message: "Either vehicleName or modelId is required",
    path: ["vehicleName"],
  });

export const UpdateVehicleSchema = z
  .object({
    /**
     * WRITE-ONCE — never applied. The operating company is chosen once at Add
     * Vehicle and can never change: Diamond has no vehicle company transfer
     * workflow. The field stays declared only so an old or hostile client that
     * still sends it hits the explicit `immutable_field` 422 in the service
     * instead of having the key silently stripped and getting a misleading 200.
     */
    companyId: z.number().int().positive(),
    vin: Vin.nullable(),
    vehicleName: VehicleName.nullable(),
    modelId: z.number().int().positive().nullable(),
    modelYear: ModelYear.nullable(),
    color: Color.nullable(),
    plateNumber: PlateNumber.nullable(),
    hourlyRate: Rate.nullable(),
    dailyRate: Rate.nullable(),
    weeklyRate: Rate.nullable(),
    monthlyRate: Rate.nullable(),
    operationalStatus: VehicleOperationalStatusDtoSchema,
    externalId: ExternalId.nullable(),
  })
  .partial();

export const VehicleTarsOpenAgreementQuerySchema = z
  .object({
    excludeContractId: z.string().uuid().optional(),
  })
  .strict();

export const VehicleTarsOpenAgreementSchema = z
  .object({
    contractId: z.string().uuid(),
    contractNumber: z.string(),
    externalRentalDid: z.string().nullable(),
    manualTarsReference: z.string().nullable(),
    canViewContract: z.boolean(),
  })
  .nullable();
export type VehicleTarsOpenAgreement = z.infer<typeof VehicleTarsOpenAgreementSchema>;
