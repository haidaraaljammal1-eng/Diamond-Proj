"use client";

import { useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { authApi } from "@/modules/auth/api/auth.api";
import { FormBuilder } from "@/shared/components/forms/form-builder";
import { resetPasswordFields } from "@/modules/auth/forms/reset-password/reset-password.fields";
import { resetPasswordSchema } from "@/modules/auth/forms/reset-password/reset-password.schema";
import type { ResetPasswordFormValues } from "@/modules/auth/forms/reset-password/reset-password.types";
import styles from "../login-screen/login-screen.module.css";

export function ResetPasswordScreen() {
  const locale = useLocale();
  const t = useTranslations("ResetPassword");
  const searchParams = useSearchParams();
  const token = searchParams.get("token") ?? "";
  const [done, setDone] = useState(false);
  const [error, setError] = useState("");

  const handleSubmit = async ({ newPassword }: ResetPasswordFormValues) => {
    setError("");
    try {
      await authApi.confirmPasswordReset({ token, newPassword });
      setDone(true);
    } catch (err) {
      const code =
        err && typeof err === "object" && "code" in err
          ? String((err as { code?: string }).code)
          : "";
      setError(code === "TOKEN_INVALID" ? t("error.TOKEN_INVALID") : t("error.generic"));
    }
  };

  return (
    <div id="reset-password" className={styles.shell} data-testid="reset-password-shell">
      <div className={styles.loginbox}>
        <div className={styles.logoContainer}>
          <Image
            src="/diamond-logo.png"
            alt="Diamond Elite Rent Car"
            width={528}
            height={280}
            className={styles.bigLogo}
            priority
          />
        </div>

        <h1 className={styles.logintitle}>{t("title")}</h1>

        {!token ? (
          <div className={styles.errorMessage}>{t("error.TOKEN_INVALID")}</div>
        ) : done ? (
          <div className={styles.loginhint}>{t("success")}</div>
        ) : (
          <>
            <FormBuilder<ResetPasswordFormValues>
              fields={resetPasswordFields.map((field) => ({
                ...field,
                placeholder:
                  field.name === "newPassword" ? t("newPassword") : t("confirmPassword"),
              }))}
              schema={resetPasswordSchema}
              defaultValues={{ newPassword: "", confirmPassword: "" }}
              onSubmit={handleSubmit}
              submitLabel={t("submitButton")}
              submittingLabel={t("loading")}
              className={styles.logfields}
            />
            {error && <div className={styles.errorMessage}>{error}</div>}
          </>
        )}

        <div className={styles.loginhint}>
          <Link href={`/${locale}/login`}>{t("backToLogin")}</Link>
        </div>
      </div>
    </div>
  );
}
