import { z } from "zod";
import { publicRentalFormSchema } from "./public-rental-form.schema.ts";
import { TARS_EMIRATES, TARS_GENDERS } from "../constants/tars-intake.ts";
import { deriveRenterCategory } from "../utils/renter-category.ts";

const isoDate = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, { message: "invalidDate" });

const optionalIsoDate = z.union([z.literal(""), isoDate]).optional();

/**
 * Stage-1 renter form + review (single RHF state).
 *
 * Beyond the verified core fields, the form collects everything the TARS
 * create wizard needs (gender, date of birth, Emirates ID, structured address
 * parts, passport/licence issue metadata). Required-fields policy mirrors the
 * backend CREATE_RENTAL payload builder: passport details for tourists,
 * Emirates ID for residents, nothing extra for GCC nationals.
 */
export const publicRentalReviewFormSchema = publicRentalFormSchema
  .extend({
    licenseDocumentId: z.string().uuid().optional(),
    passportDocumentId: z.string().uuid().optional(),
    drivingLicenseNumber: z.string().trim().min(1, { message: "required" }).max(50, {
      message: "tooLong",
    }),
    drivingLicenseExpiryDate: isoDate,
    passportNumber: z.string().trim().max(50, { message: "tooLong" }),
    gender: z.enum(TARS_GENDERS).optional(),
    dateOfBirth: isoDate,
    identityNumber: z.string().trim().max(50, { message: "tooLong" }),
    city: z.string().trim().max(120, { message: "tooLong" }),
    region: z.enum(TARS_EMIRATES).optional(),
    country: z.string().trim().max(80, { message: "tooLong" }),
    passportIssuingCountry: z.string().trim().max(80, { message: "tooLong" }),
    passportIssueDate: optionalIsoDate,
    passportExpiryDate: optionalIsoDate,
    drivingLicenseIssueDate: optionalIsoDate,
    drivingLicensePlaceOfIssue: z.string().trim().max(120, { message: "tooLong" }),
  })
  .superRefine((values, ctx) => {
    if (!values.gender) {
      ctx.addIssue({ code: "custom", path: ["gender"], message: "required" });
    }
    const category = deriveRenterCategory({
      emiratesId: values.identityNumber,
      nationality: values.nationality,
    });
    if (category === "TOURIST") {
      if (values.passportNumber.trim().length < 3) {
        ctx.addIssue({ code: "custom", path: ["passportNumber"], message: "required" });
      }
      if (!values.passportExpiryDate) {
        ctx.addIssue({ code: "custom", path: ["passportExpiryDate"], message: "required" });
      }
      if (!values.passportIssuingCountry.trim()) {
        ctx.addIssue({
          code: "custom",
          path: ["passportIssuingCountry"],
          message: "required",
        });
      }
    }
    if (category === "RESIDENT" && !values.identityNumber.trim()) {
      ctx.addIssue({ code: "custom", path: ["identityNumber"], message: "required" });
    }
  });

export type PublicRentalReviewFormValues = z.infer<typeof publicRentalReviewFormSchema>;
