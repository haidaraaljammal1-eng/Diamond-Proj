import type { FormField } from "@/shared/components/forms/form-builder";
import type { ResetPasswordFormValues } from "./reset-password.types";

export const resetPasswordFields: FormField<ResetPasswordFormValues>[] = [
  {
    name: "newPassword",
    type: "password",
    placeholder: "New password",
    autoComplete: "new-password",
  },
  {
    name: "confirmPassword",
    type: "password",
    placeholder: "Confirm password",
    autoComplete: "new-password",
  },
];
