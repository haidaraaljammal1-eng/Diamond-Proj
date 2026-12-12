"use client";

import { useTranslations } from "next-intl";
import styles from "./form-error.module.css";

export type ValidationMessageKey =
  | "required"
  | "tooLong"
  | "invalidEmail"
  | "roleKey"
  | "passwordMin"
  | "passwordLetter"
  | "passwordNumber"
  | "passwordMismatch"
  | "invalidYear"
  | "invalidRate"
  | "identityOrPassport"
  | "invalidNonnegative"
  | "scheduledRequired"
  | "wholeAed"
  | "positiveAmount"
  | "invalidRentalDays"
  | "invalidDurationValue"
  | "invalidDate";

interface FormErrorProps {
  id?: string;
  message?: ValidationMessageKey | string;
}

/**
 * Central validation error renderer.
 *
 * Receives stable validation keys from Zod schemas and translates them
 * through the `validation` namespace. No raw Zod messages are rendered
 * to the user.
 */
export function FormError({ id, message }: FormErrorProps) {
  const t = useTranslations("validation");

  if (!message) return null;

  return (
    <p id={id} className={styles.error} role="alert">
      {t(message)}
    </p>
  );
}
