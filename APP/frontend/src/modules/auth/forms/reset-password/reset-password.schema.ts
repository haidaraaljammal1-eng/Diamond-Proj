import { z } from "zod";

export const resetPasswordSchema = z
  .object({
    newPassword: z.string().min(8, { message: "password_too_short" }),
    confirmPassword: z.string().min(1, { message: "required" }),
  })
  .refine((values) => values.newPassword === values.confirmPassword, {
    path: ["confirmPassword"],
    message: "passwords_do_not_match",
  });
