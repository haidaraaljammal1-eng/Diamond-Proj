"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Dialog } from "@/shared/components/ui/dialog";
import { Button } from "@/shared/components/ui/button";
import { verifyContractTarsRenterOtp } from "../../api/tars.api";

export interface ContractTarsRenterOtpDialogProps {
  contractId: string;
  open: boolean;
  onClose: () => void;
  onVerified: () => void;
}

export function ContractTarsRenterOtpDialog({
  contractId,
  open,
  onClose,
  onVerified,
}: ContractTarsRenterOtpDialogProps) {
  const t = useTranslations("Contracts.tars");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      await verifyContractTarsRenterOtp(contractId, code);
      setCode("");
      onVerified();
      onClose();
    } catch {
      setError(t("renterOtpError"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={t("renterOtpTitle")}
      closeLabel={t("renterOtpCancel")}
    >
      <p className="text-sm text-muted-foreground">{t("renterOtpHint")}</p>
      <input
        className="mt-3 w-full rounded-md border px-3 py-2"
        inputMode="numeric"
        pattern="[0-9]*"
        maxLength={10}
        value={code}
        onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
        aria-label={t("renterOtpInputLabel")}
      />
      {error ? (
        <p className="mt-2 text-sm text-destructive" role="alert">
          {error}
        </p>
      ) : null}
      <div className="mt-4 flex justify-end gap-2">
        <Button type="button" variant="secondary" onClick={onClose} disabled={busy}>
          {t("renterOtpCancel")}
        </Button>
        <Button
          type="button"
          variant="primary"
          disabled={busy || code.length < 4}
          onClick={() => void submit()}
        >
          {t("renterOtpSubmit")}
        </Button>
      </div>
    </Dialog>
  );
}