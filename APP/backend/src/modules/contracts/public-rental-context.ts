import type { DrivingLicenseVerificationStatus, Prisma } from "@prisma/client";
import { env } from "src/config/env";
import {
  OFFICE_DISPLAY_NAME_DEFAULT,
} from "src/modules/contracts/contracts.constants";
import { derivePublicRentalFlowStep } from "src/modules/contracts/public-rental-flow";
import {
  buildContractIdentityDraft,
  publicPassportStatus,
} from "src/modules/contracts/contract-identity-draft";
import {
  formatStoredExpiry,
  maskLicenseNumber,
} from "src/modules/contracts/driving-license-policy";
import { resolvePublicLicenseUnreadableReason } from "src/modules/contracts/license-frame";
import { canMaterializeContractCustomer } from "src/modules/contracts/contract-customer-materialization";
import { getPaymentConsent, PAYMENT_METHOD_AUTHORIZATION_VERSION } from "src/modules/contracts/payment/payment-consent.constants";
import { normalizePublicLocale, type PublicFrontendLocale } from "src/lib/http/public-frontend-url";
import { fleetVehicleTypeLabel, vehicleDisplayName } from "src/modules/vehicles/vehicles.mapper";
import { createPaymentProvider, devPaymentSimulationEnabled, requiresCardSetupBeforeSigning } from "src/modules/contracts/payment/payment-provider.factory";
import type { PublicRentalContextSchema } from "src/modules/contracts/contracts.schema";
import { mapDrivingLicenseExtractionForPublicContext } from "src/modules/contracts/public-driving-license-extraction.mapper";
import type { z } from "zod";

export const PUBLIC_RENTAL_INCLUDE = {
  company: { select: { code: true, displayName: true, legalNameAr: true, legalNameEn: true } },
  vehicle: { include: { model: { select: { name: true } } } },
  customer: true,
  payments: { orderBy: { createdAt: "desc" as const }, take: 1 },
  // Stripe-hosted card linking stores safe metadata only; the last 4 digits are
  // renderer truth for the A4 boxes and the payment summary.
  cardPaymentMethod: true,
  carOut: { select: { occurredAt: true } },
  carIn: { select: { occurredAt: true } },
  licenseVerifications: { orderBy: { createdAt: "desc" as const }, take: 1 },
  // Active licence OCR only — superseded document extractions are not current prefill data.
  drivingLicenseExtractions: {
    where: { document: { supersededAt: null } },
    orderBy: { createdAt: "desc" as const },
    take: 1,
  },
  // Active attempt only: a superseded (retaken) passport is never authoritative.
  passportExtractions: {
    where: { document: { supersededAt: null } },
    orderBy: { createdAt: "desc" as const },
    take: 1,
  },
} satisfies Prisma.ContractInclude;

export type PublicRentalRow = Prisma.ContractGetPayload<{ include: typeof PUBLIC_RENTAL_INCLUDE }>;

/** Full number for status-card display when OCR read succeeded (VALID or EXPIRED policy). */
export function publicLicenseNumberForRentalContext(
  status: DrivingLicenseVerificationStatus | undefined,
  licenseNumber: string | null | undefined,
): string | null {
  if (status === "VALID" || status === "EXPIRED") {
    return licenseNumber ?? null;
  }
  return null;
}

export function toPublicRentalContext(
  row: PublicRentalRow,
  now: Date = new Date(),
  locale: PublicFrontendLocale = "en",
): z.infer<typeof PublicRentalContextSchema> {
  const verification = row.licenseVerifications[0] ?? null;
  const drivingLicenseExtraction = mapDrivingLicenseExtractionForPublicContext(
    row.drivingLicenseExtractions[0] ?? null,
  );
  const passport = row.passportExtractions[0] ?? null;
  const identity = buildContractIdentityDraft({ license: verification, passport, now });
  const payment = row.payments[0] ?? null;
  const displayName = vehicleDisplayName({
    vehicleName: row.vehicle.vehicleName,
    modelName: row.vehicle.model?.name ?? null,
    modelYear: row.vehicle.modelYear,
    plateNumber: row.vehicle.plateNumber,
  });
  const step = derivePublicRentalFlowStep({
    status: row.status,
    identityReady: identity.identityReady,
    paymentStatus: payment?.status ?? null,
    collectionMode: row.collectionMode,
  });
  const verifiedNumber =
    verification?.status === "VALID" ? verification.licenseNumber : null;
  const verifiedExpiry =
    verification?.status === "VALID" ? formatStoredExpiry(verification.expiryDate) : null;

  return {
    // The renting company comes from the Contract, not from the customer.
    office: {
      displayName: env.OFFICE_DISPLAY_NAME || OFFICE_DISPLAY_NAME_DEFAULT,
      company: row.company,
    },
    flow: { step },
    collection: { mode: row.collectionMode },
    contract: {
      contractNumber: row.contractNumber,
      status: row.status,
      termsVersion: row.termsVersion,
    },
    vehicle: {
      displayName,
      vehicleType: fleetVehicleTypeLabel(row.vehicle.vehicleName, row.vehicle.model?.name ?? null),
      plateNumber: row.vehicle.plateNumber,
      modelYear: row.vehicle.modelYear,
      color: row.vehicle.color,
      vin: row.vehicle.vin,
    },
    rental: {
      rentalDays: row.rentalDays,
      durationValue: row.durationValue,
      durationUnit: row.durationUnit,
      agreedAmount: row.agreedAmount,
      currency: row.currency,
      startAt: row.startAt,
      endAt: row.endAt,
      actualPickupAt: row.carOut?.occurredAt ?? null,
      actualReturnAt: row.carIn?.occurredAt ?? null,
    },
    customer: row.customer
      ? {
          name: row.customer.name,
          mobile: row.customer.mobile,
          email: row.customer.email,
          nationality: row.customer.nationality,
          identityNumber: row.customer.identityNumber,
          passportNumber: row.customer.passportNumber,
          address: row.customer.address,
          drivingLicenseNumber: verifiedNumber ?? row.customer.drivingLicenseNumber,
          drivingLicenseExpiry:
            verifiedExpiry ?? formatStoredExpiry(row.customer.drivingLicenseExpiry),
          dateOfBirth: formatStoredExpiry(row.customer.dateOfBirth),
          gender: row.customer.gender,
          drivingLicenseIssueDate: formatStoredExpiry(row.customer.drivingLicenseIssueDate),
          drivingLicensePlaceOfIssue: row.customer.drivingLicensePlaceOfIssue,
          passportIssueDate: formatStoredExpiry(row.customer.passportIssueDate),
          passportExpiryDate: formatStoredExpiry(row.customer.passportExpiryDate),
          passportIssuingCountry: row.customer.passportIssuingCountry,
          city: row.customer.city,
          region: row.customer.region,
          country: row.customer.country,
          renterCategory: row.customer.renterCategory,
        }
      : null,
    licenseVerification: {
      status: verification?.status ?? "PENDING",
      licenseNumber: publicLicenseNumberForRentalContext(
        verification?.status,
        verification?.licenseNumber,
      ),
      licenseNumberMasked: maskLicenseNumber(verification?.licenseNumber ?? null),
      expiryDate: formatStoredExpiry(verification?.expiryDate ?? null),
      confidence: verification?.confidence ?? null,
      unreadableReason: resolvePublicLicenseUnreadableReason(
        verification?.status,
        row.drivingLicenseExtractions[0]?.fieldsMeta,
      ),
      activeDocumentId: verification?.documentId ?? null,
    },
    drivingLicenseExtraction,
    identity: {
      licenseStatus: identity.licenseStatus,
      passport: {
        status: publicPassportStatus(passport, now),
        fields:
          identity.passportStatus === "PASSPORT_READY"
            ? {
                fullName: identity.fullName.value,
                passportNumber: identity.passportNumber.value,
                nationality: identity.nationality.value,
                dateOfBirth: identity.dateOfBirth.value,
                sex: identity.sex.value,
                passportIssueDate: identity.passportIssueDate.value,
                passportExpiryDate: identity.passportExpiryDate.value,
                issuingCountry: identity.issuingCountry.value,
              }
            : null,
        previewAvailable: Boolean(passport?.attachmentId),
        activeDocumentId: passport?.documentId ?? null,
      },
      identityReady: identity.identityReady,
    },
    payment: {
      status: payment?.status ?? null,
      method: payment?.method ?? null,
      amount: payment?.amount ?? row.agreedAmount,
      currency: row.currency,
      providerAvailable: createPaymentProvider().configured,
      devSimulationAvailable: devPaymentSimulationEnabled(),
      requiresCardSetupBeforeSigning: requiresCardSetupBeforeSigning(),
      // Safe Stripe-derived card reference (never PAN/CVV). Shows the saved
      // card state after the free Stripe-hosted card-linking step.
      cardLast4: row.cardPaymentMethod?.provider === "stripe" ? row.cardPaymentMethod.cardLast4 : null,
      cardBrand: row.cardPaymentMethod?.provider === "stripe" ? row.cardPaymentMethod.cardBrand : null,
      cardReady: Boolean(
        row.cardPaymentMethod?.provider === "stripe" &&
        row.cardPaymentMethod.stripeCustomerId && row.cardPaymentMethod.stripePaymentMethodId &&
        /^\d{4}$/.test(row.cardPaymentMethod.cardLast4),
      ),
      futureUseConsentAvailable: canMaterializeContractCustomer({
        customerId: row.customerId,
        snapshot: row.snapshot,
      }),
      checkoutRecoverable: Boolean(
        payment?.status === "PROCESSING" && !payment?.checkoutUrl,
      ),
      futureUseConsent: canMaterializeContractCustomer({
        customerId: row.customerId,
        snapshot: row.snapshot,
      })
        ? (() => {
            const consent = getPaymentConsent(
              PAYMENT_METHOD_AUTHORIZATION_VERSION,
              normalizePublicLocale(locale),
            );
            return consent
              ? {
                  version: consent.version,
                  locale: consent.locale,
                  text: consent.text,
                  scope: consent.scope,
                }
              : null;
          })()
        : null,
    },
    // Overwritten by loadPublicRental with provider-aware state from TarsWorkflowOrchestrator.
    tarsOtp: {
      providerConfigured: false,
      required: false,
      status: "NOT_REQUIRED",
      maskedDestination: null,
      resendAvailableAt: null,
      expiresAt: null,
      otpLength: null,
      attemptsRemaining: null,
    },
  };
}
