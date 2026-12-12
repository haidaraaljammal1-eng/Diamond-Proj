import { Suspense } from "react";
import { setRequestLocale } from "next-intl/server";
import { ForgotPasswordScreen } from "@/modules/auth/components/forgot-password-screen";

export default async function ForgotPasswordPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);

  return (
    <Suspense fallback={null}>
      <ForgotPasswordScreen />
    </Suspense>
  );
}
