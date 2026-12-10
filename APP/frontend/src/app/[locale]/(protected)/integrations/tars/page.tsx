import { Suspense } from "react";
import { setRequestLocale } from "next-intl/server";
import { TarsIntegrationsScreen } from "@/modules/tars-session";

export default async function TarsIntegrationsPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  return (
    <Suspense>
      <TarsIntegrationsScreen />
    </Suspense>
  );
}