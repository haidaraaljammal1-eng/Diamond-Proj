"use client";

import { useRef, useState } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { z } from "zod";
import { Button } from "@/shared/components/ui/button";
import { Chip } from "@/shared/components/ui/chip";
import { Dialog } from "@/shared/components/ui/dialog";
import { FormBuilder } from "@/shared/components/forms/form-builder";
import { isApiRequestError } from "@/infrastructure/api/errors";
import { useManualRegistration } from "../../hooks/use-manual-registration";
import styles from "./contract-manual-registration.module.css";

const formSchema = z.object({
  reference: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9][A-Za-z0-9_/-]{0,79}$/, "manualRegistrationReference"),
});
const formatOptions = { dateStyle: "medium", timeStyle: "short" } as const;

export function ContractManualRegistration({
  contractId,
  contractNumber,
  companyName,
}: {
  contractId: string;
  contractNumber: string;
  companyName: string;
}) {
  const t = useTranslations("Contracts.manualRegistration");
  const format = useFormatter();
  const { view, record, loadState, retry, downloadPdf } =
    useManualRegistration(contractId);
  const [open, setOpen] = useState(false);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [pdfError, setPdfError] = useState(false);
  const [saveError, setSaveError] = useState<
    "conflict" | "duplicate" | "access" | "saveError" | null
  >(null);
  const submitting = useRef(false);

  if (loadState === "hidden") return null;

  async function save(values: z.infer<typeof formSchema>) {
    if (submitting.current) return;
    submitting.current = true;
    setSaveError(null);
    try {
      await record(values.reference);
      setOpen(false);
    } catch (error) {
      const api = isApiRequestError(error) ? error : undefined;
      setSaveError(
        api?.context?.reason === "MANUAL_REFERENCE_IN_USE"
          ? "duplicate"
          : api?.status === 409
            ? "conflict"
            : api && [401, 403, 404].includes(api.status)
              ? "access"
              : "saveError",
      );
    } finally {
      submitting.current = false;
    }
  }

  async function download() {
    setPdfError(false);
    setPdfBusy(true);
    try {
      await downloadPdf();
    } catch {
      setPdfError(true);
    } finally {
      setPdfBusy(false);
    }
  }

  function close() {
    if (submitting.current) return;
    setOpen(false);
    if (saveError === "conflict" || saveError === "access") retry();
  }

  return (
    <section className={styles.section} aria-label={t("title")}>
      <div className={styles.head}>
        <h3>{t("title")}</h3>
        {loadState === "ready" && view ? (
          <Chip
            tone={
              view.status === "RECORDED"
                ? "ok"
                : view.status === "PENDING"
                  ? "warn"
                  : "neutral"
            }
          >
            {t(`status.${view.status}`)}
          </Chip>
        ) : null}
      </div>
      {loadState === "loading" ? <p role="status">{t("loading")}</p> : null}
      {loadState === "error" ? (
        <div role="alert">
          {t("loadError")}{" "}
          <Button type="button" size="sm" variant="secondary" onClick={retry}>
            {t("retry")}
          </Button>
        </div>
      ) : null}
      {loadState === "ready" && view?.status === "UNAVAILABLE" ? (
        <p>{t("unavailable")}</p>
      ) : null}
      {loadState === "ready" && view?.status === "RECORDED" ? (
        <p>
          {t("reference")}: <bdi>{view.reference}</bdi>
          {view.recordedAt
            ? ` · ${format.dateTime(new Date(view.recordedAt), formatOptions)}`
            : null}
        </p>
      ) : null}
      {loadState === "ready" && view?.status === "PENDING" ? (
        <>
          <p>{t(view.canRecord ? "instructions" : "readOnly")}</p>
          {view.missing.length ? (
            <div>
              <strong>{t("missingTitle")}</strong>
              <ul>
                {view.missing.map((field) => {
                  const key = `fields.${field.replaceAll(".", "_")}`;
                  return (
                    <li key={field}>{t.has(key) ? t(key) : t("otherField")}</li>
                  );
                })}
              </ul>
            </div>
          ) : null}
          <div className={styles.actions}>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              loading={pdfBusy}
              onClick={() => void download()}
            >
              {t("pdf")}
            </Button>
            {view.canRecord ? (
              <Button
                type="button"
                size="sm"
                onClick={() => {
                  setSaveError(null);
                  setOpen(true);
                }}
              >
                {t("record")}
              </Button>
            ) : null}
          </div>
          {pdfError ? <p role="alert">{t("pdfError")}</p> : null}
          <Dialog
            open={open}
            onClose={close}
            closeLabel={t("cancel")}
            title={t("record")}
            description={t("confirm", {
              contract: contractNumber,
              company: companyName,
            })}
          >
            <label htmlFor="reference">{t("reference")}</label>
            <FormBuilder
              fields={[
                { type: "text", name: "reference", autoComplete: "off" },
              ]}
              schema={formSchema}
              defaultValues={{ reference: "" }}
              onSubmit={save}
              submitLabel={t("confirmSave")}
              submittingLabel={t("saving")}
              submitDisabled={
                saveError === "conflict" || saveError === "access"
              }
            />
            {saveError ? <p role="alert">{t(saveError)}</p> : null}
          </Dialog>
        </>
      ) : null}
    </section>
  );
}
