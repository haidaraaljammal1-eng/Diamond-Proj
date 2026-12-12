import type { FormField } from "@/shared/components/forms/form-builder";
import type { ForgotPasswordFormValues } from "./forgot-password.types";

export const forgotPasswordFields: FormField<ForgotPasswordFormValues>[] = [
  {
    name: "email",
    type: "email",
    placeholder: "Email",
    autoComplete: "username",
  },
];
