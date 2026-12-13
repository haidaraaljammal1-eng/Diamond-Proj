import { z } from "zod";

export const RecordManualRegistrationSchema = z.strictObject({
  reference: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9][A-Za-z0-9_/-]{0,79}$/),
  confirmed: z.literal(true),
});

export const ManualRegistrationSchema = z.object({
  status: z.enum(["PENDING", "RECORDED", "UNAVAILABLE"]),
  reference: z.string().nullable(),
  recordedAt: z.date().nullable(),
  missing: z.array(z.string()),
  canRecord: z.boolean(),
});
