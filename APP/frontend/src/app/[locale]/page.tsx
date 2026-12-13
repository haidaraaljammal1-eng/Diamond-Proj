import { auth } from "@/auth";
import { redirect } from "next/navigation";
import { setRequestLocale } from "next-intl/server";
import { isStaffSessionUsable } from "@/infrastructure/auth/staff-session";

/** Locale entry route: staff land on dashboard; guests go to localized login. */
export default async function LocaleHomePage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const session = await auth();

  if (isStaffSessionUsable(session)) {
    redirect(`/${locale}/dashboard`);
  }

  redirect(`/${locale}/login`);
}