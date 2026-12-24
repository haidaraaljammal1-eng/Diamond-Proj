"use client";

import { useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { z } from "zod";
import { Drawer } from "@/shared/components/ui/drawer";
import { Switch } from "@/shared/components/ui/switch";
import { FormBuilder, type FormField } from "@/shared/components/forms/form-builder";
import { Button } from "@/shared/components/ui/button";
import type { TarsPortalKind, TarsSessionRow } from "../types/tars-session.types";
import styles from "./integrations-workspace.module.css";

const credentialsSchema = z.object({
  loginUsername: z.string().trim().min(1, { message: "required" }),
  password: z.string().min(1, { message: "required" }),
});

type CredentialsForm = z.infer<typeof credentialsSchema>;

export function AccountSettingsDrawer({
  open,
  row,
  onClose,
  onSave,
}: {
  open: boolean;
  row: TarsSessionRow | null;
  onClose: () => void;
  onSave: (
    companyId: number,
    portal: TarsPortalKind,
    patch: { enabled?: boolean; dryRun?: boolean; loginUsername?: string; password?: string },
  ) => Promise<void>;
}) {
  const t = useTranslations("TarsSession");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [dryRun, setDryRun] = useState(true);

  useEffect(() => {
    setError(null);
    setSaved(false);
    setBusy(false);
    if (row) {
      setEnabled(row.enabled);
      setDryRun(row.dryRun);
    }
  }, [open, row]);

  const fields = useMemo<FormField<CredentialsForm>[]>(
    () => [
      {
        type: "text",
        name: "loginUsername",
        label: t("page.username"),
        placeholder: t("settings.usernamePlaceholder"),
        autoComplete: "off",
      },
      {
        type: "password",
        name: "password",
        label: t("settings.passwordLabel"),
        placeholder: t("settings.passwordPlaceholder"),
        autoComplete: "new-password",
      },
    ],
    [t],
  );

  if (!row) return null;

  const stateDirty = enabled !== row.enabled || dryRun !== row.dryRun;

  async function saveState() {
    if (!row) return;
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      await onSave(row.companyId, row.portal, { enabled, dryRun });
      setSaved(true);
    } catch {
      setError(t("settings.saveFailed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title={t("settings.title")}
      closeLabel={t("settings.close")}
      heading={`${row.companyCode} · ${row.portal}`}
      width="compact"
    >
      <div className={styles.settingsStack} data-testid="account-settings-drawer" data-open={open ? "true" : "false"}>
        <p className={styles.meta}>
          {t("settings.portalCompany", { company: row.companyName, portal: row.portal })}
        </p>

        <section className={styles.settingsSection} aria-labelledby="settings-operations-heading">
          <h3 id="settings-operations-heading" className={styles.settingsHeading}>
            {t("settings.operationsHeading")}
          </h3>
          <label className={styles.toggleRow}>
            <span>{t("page.enabled")}</span>
            <Switch
              checked={enabled}
              label={t("page.enabled")}
              disabled={busy}
              onChange={setEnabled}
            />
          </label>
          <label className={styles.toggleRow}>
            <span>{t("settings.dryRun")}</span>
            <Switch
              checked={dryRun}
              label={t("settings.dryRun")}
              disabled={busy}
              onChange={setDryRun}
            />
          </label>
          <p className={styles.hint}>
            {row.portal === "SALIK" ? t("settings.dryRunSalik") : t("settings.dryRunTars")}
          </p>
          <div className={styles.actions}>
            <Button
              type="button"
              variant="primary"
              size="md"
              disabled={busy || !stateDirty}
              data-testid="settings-save-state"
              onClick={() => void saveState()}
            >
              {t("settings.saveState")}
            </Button>
          </div>
        </section>

        <section className={styles.settingsSection} aria-labelledby="settings-credentials-heading">
          <h3 id="settings-credentials-heading" className={styles.settingsHeading}>
            {t("settings.credentialsHeading")}
          </h3>
          <p className={styles.meta}>
            {t("page.username")}: {row.loginUsername ?? t("page.notSet")}
          </p>
          <p className={styles.hint}>{t("settings.passwordNeverShown")}</p>
          <FormBuilder<CredentialsForm>
            key={`${row.companyId}:${row.portal}:${open ? "open" : "closed"}`}
            fields={fields}
            schema={credentialsSchema}
            defaultValues={{ loginUsername: row.loginUsername ?? "", password: "" }}
            submitLabel={t("settings.saveCredentials")}
            submittingLabel={t("settings.saving")}
            submitSize="md"
            secondaryAction={
              <Button type="button" variant="secondary" size="md" onClick={onClose}>
                {t("settings.cancel")}
              </Button>
            }
            onSubmit={async (values) => {
              setError(null);
              setSaved(false);
              try {
                await onSave(row.companyId, row.portal, {
                  loginUsername: values.loginUsername,
                  password: values.password,
                });
                setSaved(true);
              } catch {
                setError(t("settings.saveFailed"));
              }
            }}
          />
        </section>

        {error ? (
          <p role="alert" className={styles.hint}>
            {error}
          </p>
        ) : null}
        {saved ? (
          <p role="status" className={styles.hint}>
            {t("settings.saved")}
          </p>
        ) : null}
      </div>
    </Drawer>
  );
}