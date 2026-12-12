import { Suspense } from "react";
import { setRequestLocale } from "next-intl/server";
import { ResetPasswordScreen } from "@/modules/auth/components/reset-password-screen";

export default async function ResetPasswordPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);

  return (
    <Suspense fallback={null}>
      <ResetPasswordScreen />
    </Suspense>
  );
}
