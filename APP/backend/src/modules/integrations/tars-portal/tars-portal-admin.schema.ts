import { z } from "zod";

export const TarsPortalKindParam = z.enum(["TARS", "SALIK"]);

export const TarsPortalCompanyPortalParams = z.object({
  company: z.coerce.number().int().positive(),
  portal: TarsPortalKindParam,
});

export const TarsSessionRowSchema = z.object({
  companyId: z.number().int(),
  companyCode: z.string(),
  companyName: z.string(),
  portal: TarsPortalKindParam,
  sessionStatus: z.string(),
  sessionExpiresAt: z.string().nullable(),
  lastLoginAt: z.string().nullable(),
  lastFailureCode: z.string().nullable(),
  enabled: z.boolean(),
  dryRun: z.boolean(),
  credentialsConfigured: z.boolean(),
  loginUsername: z.string().nullable(),
  passwordHint: z.string().nullable(),
  maskedDestination: z.string().nullable().optional(),
  challengeId: z.string().uuid().nullable().optional(),
  otpState: z.enum(["pending", "verifying"]).nullable().optional(),
  loginOtpExpiresAt: z.string().nullable(),
  activeLoginJobId: z.string().uuid().nullable(),
});

export const SubmitLoginOtpBodySchema = z.object({
  challengeId: z.string().uuid(),
  code: z.string().regex(/^\d{4,10}$/),
});

export const PutTarsAccountBodySchema = z.object({
  enabled: z.boolean().optional(),
  dryRun: z.boolean().optional(),
  loginUsername: z.string().min(1).max(128).optional(),
  password: z.string().min(1).max(256).optional(),
});
