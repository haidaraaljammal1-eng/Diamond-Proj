"use client";

import { useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { authApi } from "@/modules/auth/api/auth.api";
import { FormBuilder } from "@/shared/components/forms/form-builder";
import { forgotPasswordFields } from "@/modules/auth/forms/forgot-password/forgot-password.fields";
import { forgotPasswordSchema } from "@/modules/auth/forms/forgot-password/forgot-password.schema";
import type { ForgotPasswordFormValues } from "@/modules/auth/forms/forgot-password/forgot-password.types";
import styles from "../login-screen/login-screen.module.css";

export function ForgotPasswordScreen() {
  const locale = useLocale();
  const t = useTranslations("ForgotPassword");
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");

  const handleSubmit = async ({ email }: ForgotPasswordFormValues) => {
    setError("");
    try {
      await authApi.requestPasswordReset({ email });
      setSent(true);
    } catch {
      setError(t("error.generic"));
    }
  };

  return (
    <div id="forgot-password" className={styles.shell} data-testid="forgot-password-shell">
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

        {sent ? (
          <div className={styles.loginhint}>{t("sent")}</div>
        ) : (
          <>
            <FormBuilder<ForgotPasswordFormValues>
              fields={forgotPasswordFields.map((field) => ({
                ...field,
                placeholder: t("email"),
              }))}
              schema={forgotPasswordSchema}
              defaultValues={{ email: "" }}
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
