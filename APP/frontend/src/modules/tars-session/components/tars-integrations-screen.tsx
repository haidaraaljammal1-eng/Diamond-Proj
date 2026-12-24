"use client";

import { useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { PageHeader } from "@/shared/components/ui/page-header";
import { Button } from "@/shared/components/ui/button";
import { usePermissions } from "@/modules/auth/hooks/use-permissions";
import { SalikPanel } from "./salik-panel";
import { TarsOtpCard } from "./tars-otp-card";
import { TarsWorkspace } from "./tars-workspace";
import { AccountSettingsDrawer } from "./account-settings-drawer";
import { useTarsSessionBanner, useTarsSessions } from "../hooks/use-tars-session";
import { useSalik } from "../hooks/use-salik";
import type { TarsPortalKind, TarsSessionRow } from "../types/tars-session.types";
import styles from "./integrations-workspace.module.css";

type Workspace = "salik" | "tars";

export function TarsIntegrationsScreen() {
  const t = useTranslations("TarsSession");
  const tSalik = useTranslations("SalikMonitor");
  const { hasPermission } = usePermissions();
  const manage = hasPermission("tars.manage");
  const { actionable } = useTarsSessionBanner();
  const { sessions, loading, error, loginNow, submitOtp, saveAccount } = useTarsSessions(true);
  const salik = useSalik();
  const [workspace, setWorkspace] = useState<Workspace>("salik");
  const [companyId, setCompanyId] = useState<number>();
  const [settingsRow, setSettingsRow] = useState<TarsSessionRow | null>(null);

  const companies = useMemo(() => {
    const map = new Map<number, { companyId: number; code: string }>();
    for (const row of salik.rows) map.set(row.companyId, { companyId: row.companyId, code: row.code });
    for (const row of sessions) {
      if (!map.has(row.companyId)) {
        map.set(row.companyId, { companyId: row.companyId, code: row.companyCode });
      }
    }
    return [...map.values()].sort((a, b) => a.code.localeCompare(b.code));
  }, [salik.rows, sessions]);

  const selectedCompanyId = companyId ?? companies[0]?.companyId;
  const tarsRow = sessions.find(
    (row) => row.companyId === selectedCompanyId && row.portal === "TARS",
  );
  const salikAccount = sessions.find(
    (row) => row.companyId === selectedCompanyId && row.portal === "SALIK",
  );
  const settingsPortal: TarsPortalKind = workspace === "salik" ? "SALIK" : "TARS";
  const settingsReady = sessions.some(
    (row) => row.companyId === selectedCompanyId && row.portal === settingsPortal,
  );

  const otpSessions = sessions.filter(
    (session) => session.sessionStatus === "WAITING_OTP" && !!session.challengeId,
  );
  const bannerAlreadyShowsOtp =
    actionable?.sessionStatus === "WAITING_OTP" && !!actionable.challengeId;

  function openSettings(portal: TarsPortalKind) {
    const row = sessions.find(
      (item) => item.companyId === selectedCompanyId && item.portal === portal,
    );
    if (row) setSettingsRow(row);
  }

  return (
    <div className={styles.workspace} data-testid="integrations-workspace">
      <PageHeader
        crumbs={t("workspace.crumbs")}
        title={t("workspace.title")}
        subtitle={t("workspace.subtitle")}
        actions={
          manage && selectedCompanyId ? (
            <Button
              variant="secondary"
              size="md"
              data-testid="workspace-settings"
              disabled={!settingsReady}
              onClick={() => openSettings(settingsPortal)}
            >
              {t("settings.open")}
            </Button>
          ) : null
        }
      />

      <div className={styles.alerts} data-testid="integrations-alerts">
        {otpSessions
          .filter((session) => !(bannerAlreadyShowsOtp && session.challengeId === actionable?.challengeId))
          .map((session) => (
            <TarsOtpCard
              key={session.challengeId}
              session={session}
              onSubmit={(code, id) => submitOtp(session.companyId, session.portal, code, id)}
            />
          ))}
        {otpSessions.length && bannerAlreadyShowsOtp ? (
          <p className={styles.hint} data-testid="integrations-otp-hint">
            {t("workspace.otpBannerHint")}
          </p>
        ) : null}
      </div>

      <div className={styles.toolbar}>
        <div
          className={styles.workspaceTabs}
          role="tablist"
          aria-label={t("workspace.tabs")}
        >
          {(["salik", "tars"] as const).map((name) => (
            <button
              key={name}
              type="button"
              role="tab"
              aria-selected={workspace === name}
              data-testid={`workspace-tab-${name}`}
              className={`${styles.workspaceTab} ${
                workspace === name ? styles.workspaceTabActive : ""
              }`}
              onClick={() => setWorkspace(name)}
            >
              {name === "salik" ? tSalik("title") : t("workspace.tarsTab")}
            </button>
          ))}
        </div>
        <div
          className={styles.companyTabs}
          role="tablist"
          aria-label={tSalik("companyTabs")}
        >
          {companies.map((item) => (
            <button
              key={item.companyId}
              type="button"
              role="tab"
              aria-selected={item.companyId === selectedCompanyId}
              data-testid={`salik-company-${item.code}`}
              className={`${styles.companyTab} ${
                item.companyId === selectedCompanyId ? styles.companyTabActive : ""
              }`}
              onClick={() => {
                setCompanyId(item.companyId);
                setSettingsRow(null);
              }}
            >
              <span className={styles.companyCode}>{item.code}</span>
            </button>
          ))}
        </div>
      </div>

      {workspace === "salik" ? (
        <SalikPanel
          key={selectedCompanyId ?? "salik"}
          companyId={selectedCompanyId}
          hideCompanyTabs
          account={salikAccount}
          onOpenSettings={manage ? () => openSettings("SALIK") : undefined}
          salikState={salik}
        />
      ) : (
        <TarsWorkspace
          key={`${selectedCompanyId ?? "tars"}:TARS`}
          row={tarsRow}
          loading={loading}
          error={error}
          onLogin={() => {
            if (tarsRow) void loginNow(tarsRow.companyId, "TARS");
          }}
          onOpenSettings={() => openSettings("TARS")}
        />
      )}

      <AccountSettingsDrawer
        open={settingsRow != null}
        row={settingsRow}
        onClose={() => setSettingsRow(null)}
        onSave={saveAccount}
      />
    </div>
  );
}