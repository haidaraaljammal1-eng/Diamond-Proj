"use client";

import { useLocale, useTranslations } from "next-intl";
import { Card } from "@/shared/components/ui/card";
import { Button } from "@/shared/components/ui/button";
import { Chip } from "@/shared/components/ui/chip";
import { EmptyState } from "@/shared/components/ui/empty-state";
import { usePermissions } from "@/modules/auth/hooks/use-permissions";
import type { TarsSessionRow } from "../types/tars-session.types";
import styles from "./integrations-workspace.module.css";

function chipTone(status: TarsSessionRow["sessionStatus"]): "ok" | "warn" | "bad" | "neutral" {
  if (status === "ACTIVE") return "ok";
  if (status === "WAITING_OTP" || status === "LOGGING_IN") return "warn";
  if (status === "ERROR") return "bad";
  return "neutral";
}

export function TarsWorkspace({
  row,
  loading,
  error,
  onLogin,
  onOpenSettings,
}: {
  row: TarsSessionRow | undefined;
  loading: boolean;
  error: string | null;
  onLogin: () => void;
  onOpenSettings: () => void;
}) {
  const t = useTranslations("TarsSession");
  const locale = useLocale();
  const { hasPermission } = usePermissions();
  const operate = hasPermission("tars.operate");
  const manage = hasPermission("tars.manage");

  if (loading && !row) {
    return (
      <Card data-testid="tars-workspace" aria-busy="true">
        <p>{t("loading")}</p>
      </Card>
    );
  }

  if (error && !row) {
    return (
      <Card data-testid="tars-workspace">
        <p role="alert">{error}</p>
      </Card>
    );
  }

  if (!row) {
    return (
      <Card data-testid="tars-workspace">
        <EmptyState title={t("workspace.noAccountTitle")} description={t("workspace.noAccountBody")} />
      </Card>
    );
  }

  const dubai = new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Dubai",
  });
  const egressFailed = row.lastFailureCode === "EGRESS_BLOCKED";
  const loginFailed = row.sessionStatus === "ERROR" && !egressFailed;
  const authRequired =
    row.sessionStatus === "LOGGED_OUT" ||
    row.sessionStatus === "WAITING_OTP" ||
    row.sessionStatus === "NOT_CONFIGURED";
  const loginDisabled =
    !row.enabled ||
    !!row.activeLoginJobId ||
    ["LOGGING_IN", "WAITING_OTP", "ACTIVE"].includes(row.sessionStatus);

  return (
    <Card className={styles.tarsCard} data-testid="tars-workspace">
      <div className={styles.toolbar}>
        <div>
          <p className={styles.statusLabel}>{t("workspace.kicker")}</p>
          <h2 className={styles.statusValue}>{row.companyName}</h2>
        </div>
        <Chip tone={chipTone(row.sessionStatus)} dot>
          {t(`status.${row.sessionStatus}`)}
        </Chip>
      </div>

      {egressFailed ? (
        <p role="alert" data-testid="tars-egress-failure">
          {t("workspace.egressBlocked")}
        </p>
      ) : null}
      {loginFailed ? (
        <p role="alert" data-testid="tars-login-failure">
          {t("workspace.loginFailed")}
        </p>
      ) : null}
      {!row.enabled ? <p className={styles.hint}>{t("workspace.disabled")}</p> : null}
      {row.sessionStatus === "ACTIVE" ? (
        <p className={styles.hint} data-testid="tars-authenticated">
          {t("workspace.authenticated")}
        </p>
      ) : null}
      {authRequired ? (
        <p className={styles.hint} data-testid="tars-auth-required">
          {t("workspace.authRequired")}
        </p>
      ) : null}
      {row.sessionStatus === "NOT_CONFIGURED" || !row.credentialsConfigured ? (
        <p className={styles.hint}>{t("workspace.notConfigured")}</p>
      ) : null}

      <div className={styles.statusGrid}>
        <div className={styles.statusItem}>
          <p className={styles.statusLabel}>{t("workspace.configured")}</p>
          <p className={styles.statusValue}>
            {row.credentialsConfigured ? t("workspace.yes") : t("workspace.no")}
          </p>
        </div>
        <div className={styles.statusItem}>
          <p className={styles.statusLabel}>{t("workspace.accountEnabled")}</p>
          <p className={styles.statusValue}>{row.enabled ? t("workspace.yes") : t("workspace.no")}</p>
        </div>
        <div className={styles.statusItem}>
          <p className={styles.statusLabel}>{t("workspace.session")}</p>
          <p className={styles.statusValue}>{t(`status.${row.sessionStatus}`)}</p>
        </div>
        <div className={styles.statusItem}>
          <p className={styles.statusLabel}>{t("workspace.dryRun")}</p>
          <p className={styles.statusValue}>{row.dryRun ? t("workspace.yes") : t("workspace.no")}</p>
        </div>
        <div className={styles.statusItem}>
          <p className={styles.statusLabel}>{t("workspace.lastLogin")}</p>
          <p className={styles.statusValue}>
            {row.lastLoginAt ? dubai.format(new Date(row.lastLoginAt)) : "—"}
          </p>
        </div>
        <div className={styles.statusItem}>
          <p className={styles.statusLabel}>{t("workspace.sessionExpiry")}</p>
          <p className={styles.statusValue}>
            {row.sessionExpiresAt ? dubai.format(new Date(row.sessionExpiresAt)) : "—"}
          </p>
        </div>
        <div className={styles.statusItem}>
          <p className={styles.statusLabel}>{t("page.username")}</p>
          <p className={styles.statusValue}>
            <bdi>{row.loginUsername ?? t("page.notSet")}</bdi>
          </p>
        </div>
        <div className={styles.statusItem}>
          <p className={styles.statusLabel}>{t("workspace.lastFailure")}</p>
          <p className={styles.statusValue}>
            {egressFailed
              ? t("workspace.egressBlockedShort")
              : loginFailed
                ? t("workspace.loginFailedShort")
                : t("workspace.noFailure")}
          </p>
        </div>
      </div>

      <p className={styles.hint}>{t("workspace.loginHint")}</p>

      <div className={styles.actions}>
        {operate ? (
          <Button
            variant="primary"
            size="md"
            disabled={loginDisabled}
            data-testid="tars-login-now"
            onClick={onLogin}
          >
            {t("page.loginNow")}
          </Button>
        ) : null}
        {manage ? (
          <Button
            variant="secondary"
            size="md"
            data-testid="tars-open-settings"
            onClick={onOpenSettings}
          >
            {t("settings.open")}
          </Button>
        ) : null}
      </div>
    </Card>
  );
}