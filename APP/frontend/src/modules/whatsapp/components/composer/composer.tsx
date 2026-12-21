"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/shared/components/ui/button";
import { Icon } from "@/shared/components/ui/icon";
import { useWhatsApp } from "../../hooks/use-whatsapp";
import { conversationEligibility } from "../../utils/whatsapp-view-model";
import {
  WHATSAPP_TEXT_BODY_MAX,
  type WhatsAppMessageDto,
  type WhatsAppSendOutcome,
  type WhatsAppUploadKind,
} from "../../types/whatsapp.types";
import { resolveWhatsAppErrorMessage } from "../../utils/resolve-whatsapp-error";
import { WhatsAppTemplateDialog } from "../template-dialog/template-dialog";
import {
  claimComposerDraftKey,
  restoreComposerDraft,
  setComposerDraftText,
  settleComposerDraft,
  useComposerDraft,
} from "./composer-drafts";
import styles from "./composer.module.css";

type ComposerKind = WhatsAppUploadKind | "VOICE";

function newIdempotencyKey(): string {
  return crypto.randomUUID();
}

/** A sent or possibly-sent payload must not be retried under a new key. */
function keepsKey(outcome: WhatsAppSendOutcome): boolean {
  return outcome === "ERROR" || outcome === "BUSY";
}

/**
 * Mounted once per conversation (keyed by id): attachments, recordings and errors never
 * follow the user into another chat. Text drafts persist per conversation.
 */
export function WhatsAppComposer({
  conversationId,
  replyTo = null,
  onClearReply,
}: {
  conversationId: string;
  replyTo?: WhatsAppMessageDto | null;
  onClearReply?: () => void;
}) {
  const t = useTranslations("WhatsApp");
  const inbox = useWhatsApp();
  const draft = useComposerDraft(conversationId);
  const text = draft.text;
  const [submitting, setSubmitting] = useState(false);
  const [templateOpen, setTemplateOpen] = useState(false);
  const [attachOpen, setAttachOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [kind, setKind] = useState<ComposerKind>("IMAGE");
  const [recording, setRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [recordError, setRecordError] = useState<string | null>(null);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [voiceUrl, setVoiceUrl] = useState<string | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const recordTimer = useRef<number | null>(null);
  const recordChunks = useRef<Blob[]>([]);
  const voiceUrlRef = useRef<string | null>(null);
  const mounted = useRef(true);
  const mediaKey = useRef(newIdempotencyKey());
  const templateKey = useRef(newIdempotencyKey());
  const fileInput = useRef<HTMLInputElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const composingRef = useRef(false);
  const eligibility = conversationEligibility(inbox.selectedConversation);
  const trimmed = text.replace(/^[\s\uFEFF\u200B]+|[\s\uFEFF\u200B]+$/g, "");
  const enabled = inbox.hasSendPermission && !submitting && !inbox.sending;
  const canSubmitText =
    enabled &&
    inbox.canSend &&
    trimmed.length > 0 &&
    trimmed.length <= WHATSAPP_TEXT_BODY_MAX;
  const canSendTemplate = Boolean(enabled && inbox.canSendTemplate);
  const canSendMedia = Boolean(enabled && inbox.canSendMedia);
  const canRecord = typeof MediaRecorder !== "undefined" && typeof navigator.mediaDevices?.getUserMedia === "function";
  const uploadLimits = inbox.connection?.mediaUploadMaxBytes ?? null;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      const active = recorder.current;
      recorder.current = null;
      if (recordTimer.current != null) window.clearInterval(recordTimer.current);
      recordTimer.current = null;
      if (active) {
        active.ondataavailable = null;
        active.onstop = null;
        if (active.state !== "inactive") active.stop();
        active.stream.getTracks().forEach((track) => track.stop());
      }
      if (voiceUrlRef.current) URL.revokeObjectURL(voiceUrlRef.current);
      voiceUrlRef.current = null;
    };
  }, []);

  function replaceVoiceUrl(next: string | null) {
    if (voiceUrlRef.current) URL.revokeObjectURL(voiceUrlRef.current);
    voiceUrlRef.current = next;
    setVoiceUrl(next);
  }

  function hint(): string | null {
    if (!inbox.hasSendPermission && !inbox.simulationActive) return t("composer.noPermission");
    if (!inbox.selectedConversationId) return t("composer.selectConversation");
    if (!eligibility) return t("composer.loadingDetail");
    if (inbox.canSend) return null;
    if (eligibility.reason === "QR_REQUIRED") return t("composer.reason.QR_REQUIRED");
    if (eligibility.reason === "PROVIDER_NOT_AUTHENTICATED") {
      return t("composer.reason.PROVIDER_NOT_AUTHENTICATED");
    }
    if (eligibility.reason === "CUSTOMER_SERVICE_WINDOW_CLOSED" && eligibility.canSendTemplate) {
      return t("composer.reason.CUSTOMER_SERVICE_WINDOW_CLOSED");
    }
    return t(`composer.reason.${eligibility.reason}`);
  }

  /** Returns false (and explains) when the file is over the backend's effective limit. */
  function withinUploadLimit(next: File, nextKind: ComposerKind): boolean {
    const uploadKind: WhatsAppUploadKind = nextKind === "VOICE" ? "AUDIO" : nextKind;
    const limit = uploadLimits?.[uploadKind];
    if (!limit || next.size <= limit) {
      setMediaError(null);
      return true;
    }
    setMediaError(
      t("media.tooLarge", {
        kind: t(`messageType.${uploadKind}`),
        limit: (Math.floor((limit / (1024 * 1024)) * 10) / 10).toString(),
      }),
    );
    return false;
  }

  function attach(next: File | null, nextKind: ComposerKind) {
    if (next && !withinUploadLimit(next, nextKind)) return;
    mediaKey.current = newIdempotencyKey();
    setFile(next);
  }

  function clearVoicePreview() {
    replaceVoiceUrl(null);
    if (kind === "VOICE") attach(null, "VOICE");
  }

  function stopRecording(discard: boolean) {
    const active = recorder.current;
    recorder.current = null;
    if (recordTimer.current != null) window.clearInterval(recordTimer.current);
    recordTimer.current = null;
    setRecording(false);
    if (!active) return;
    if (discard) recordChunks.current = [];
    active.onstop = () => {
      active.stream.getTracks().forEach((track) => track.stop());
      if (discard || !mounted.current) return;
      const blob = new Blob(recordChunks.current, { type: active.mimeType || "audio/webm" });
      const extension = blob.type.includes("ogg") ? "ogg" : blob.type.includes("mp4") ? "m4a" : "webm";
      const voice = new File([blob], `voice.${extension}`, { type: blob.type || "audio/webm" });
      if (!withinUploadLimit(voice, "VOICE")) return;
      replaceVoiceUrl(URL.createObjectURL(blob));
      setKind("VOICE");
      attach(voice, "VOICE");
    };
    if (active.state !== "inactive") active.stop();
  }

  async function startRecording() {
    setRecordError(null);
    if (!canRecord) {
      setRecordError(t("media.micMissing"));
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!mounted.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      const preferred = ["audio/ogg;codecs=opus", "audio/webm;codecs=opus", "audio/webm", "audio/mp4"].find((item) =>
        MediaRecorder.isTypeSupported(item),
      );
      const next = new MediaRecorder(stream, preferred ? { mimeType: preferred } : undefined);
      recordChunks.current = [];
      next.ondataavailable = (event) => {
        if (event.data.size > 0) recordChunks.current.push(event.data);
      };
      next.start();
      recorder.current = next;
      setRecordSeconds(0);
      setRecording(true);
      recordTimer.current = window.setInterval(() => setRecordSeconds((value) => value + 1), 1000);
    } catch {
      if (mounted.current) setRecordError(t("media.micDenied"));
    }
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (file && canSendMedia) {
      const sentTo = conversationId;
      setSubmitting(true);
      const outcome = await inbox.sendMedia(
        { file, messageType: kind, caption: trimmed || undefined },
        mediaKey.current,
      );
      if (outcome === "ACCEPTED" || outcome === "UNKNOWN") {
        setComposerDraftText(sentTo, "");
        settleComposerDraft(sentTo, outcome);
      } else if (outcome === "FAILED") {
        settleComposerDraft(sentTo, outcome);
      }
      if (!mounted.current) return;
      setSubmitting(false);
      if (!keepsKey(outcome)) mediaKey.current = newIdempotencyKey();
      if (outcome === "ACCEPTED" || outcome === "UNKNOWN") {
        setFile(null);
        replaceVoiceUrl(null);
      }
      return;
    }
    if (!canSubmitText) return;
    const sentTo = conversationId;
    const key = claimComposerDraftKey(sentTo, JSON.stringify([trimmed, replyTo?.id ?? null]));
    setSubmitting(true);
    const outcome = await inbox.sendText(trimmed, key, replyTo?.id);
    settleComposerDraft(sentTo, outcome);
    if (!mounted.current) return;
    setSubmitting(false);
    if (outcome === "ACCEPTED" || outcome === "UNKNOWN") onClearReply?.();
  }

  const sendError = resolveWhatsAppErrorMessage(t, inbox.sendError);
  const outcomeNotice = draft.notice ? t(`composer.outcome.${draft.notice}`) : null;

  const replyPreview =
    replyTo?.textBody?.trim() ||
    replyTo?.caption?.trim() ||
    (replyTo ? t(`messageType.${replyTo.messageType}`) : "");

  return (
    <form
      ref={formRef}
      className={styles.composer}
      data-testid="whatsapp-composer"
      onSubmit={onSubmit}
    >
      {replyTo ? (
        <div className={styles.replyBar} data-testid="whatsapp-composer-reply">
          <span className={styles.replyLabel}>{t("group.replyingTo")}</span>
          <span className={styles.replyText} dir="auto">{replyPreview}</span>
          <Button type="button" variant="ghost" size="sm" onClick={() => onClearReply?.()}>
            {t("group.clearReply")}
          </Button>
        </div>
      ) : null}
      {hint() ? <p className={styles.hint}>{hint()}</p> : null}
      {sendError ? (
        <p className={styles.sendError} role="alert">
          {sendError}
        </p>
      ) : null}
      {outcomeNotice && !sendError ? (
        <p className={styles.sendError} role="status" data-testid="whatsapp-send-outcome">
          {outcomeNotice}
        </p>
      ) : null}
      {draft.recoverableText ? (
        <div className={styles.file} data-testid="whatsapp-send-recovery">
          <span dir="auto">{draft.recoverableText}</span>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => restoreComposerDraft(conversationId)}
          >
            {t("composer.outcome.restore")}
          </Button>
        </div>
      ) : null}
      {recordError || mediaError ? (
        <p className={styles.sendError} role="alert" data-testid="whatsapp-media-error">
          {recordError ?? mediaError}
        </p>
      ) : null}
      {recording ? (
        <div className={styles.file} data-testid="whatsapp-recording">
          {t("media.recording")} {String(Math.floor(recordSeconds / 60)).padStart(2, "0")}:
          {String(recordSeconds % 60).padStart(2, "0")}
          <Button type="button" variant="secondary" size="sm" onClick={() => stopRecording(false)}>
            {t("media.stop")}
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={() => stopRecording(true)}>
            {t("media.cancel")}
          </Button>
        </div>
      ) : null}
      {voiceUrl && file && kind === "VOICE" ? (
        <div className={styles.file} data-testid="whatsapp-voice-preview">
          <audio controls src={voiceUrl} />
          <Button type="button" variant="ghost" size="sm" onClick={clearVoicePreview}>
            {t("media.cancel")}
          </Button>
        </div>
      ) : null}
      {file && kind !== "VOICE" ? (
        <p className={styles.file} data-testid="whatsapp-selected-file">
          <span dir="auto">{file.name}</span> · <span dir="ltr">{(file.size / 1024).toFixed(0)} KB</span>
          <Button type="button" variant="ghost" size="sm" onClick={() => attach(null, kind)}>
            {t("media.remove")}
          </Button>
        </p>
      ) : null}
      <div className={styles.row}>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={!canSendMedia}
          data-testid="whatsapp-attach"
          aria-label={t("media.attach")}
          aria-expanded={attachOpen}
          onClick={() => setAttachOpen((open) => !open)}
        >
          <Icon name="mdi:paperclip" size={16} />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={!canSendMedia || recording}
          data-testid="whatsapp-record"
          aria-label={t("media.record")}
          onClick={() => void startRecording()}
        >
          <Icon name="mdi:microphone" size={16} />
        </Button>
        <textarea
          className={styles.input}
          value={text}
          dir="auto"
          disabled={!enabled || (!inbox.canSend && !file)}
          maxLength={WHATSAPP_TEXT_BODY_MAX}
          placeholder={t("composer.placeholder")}
          aria-label={t("composer.inputLabel")}
          rows={1}
          onChange={(event) => setComposerDraftText(conversationId, event.target.value)}
          onCompositionStart={() => {
            composingRef.current = true;
          }}
          onCompositionEnd={() => {
            composingRef.current = false;
          }}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing || composingRef.current) {
              return;
            }
            event.preventDefault();
            if (file ? !canSendMedia : !canSubmitText) return;
            formRef.current?.requestSubmit();
          }}
        />
        {canSendTemplate ? (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            data-testid="whatsapp-use-template"
            onClick={() => setTemplateOpen(true)}
          >
            {t("templates.use")}
          </Button>
        ) : null}
        <Button
          type="submit"
          variant="primary"
          size="md"
          disabled={file ? !canSendMedia : !canSubmitText}
          aria-label={t("composer.send")}
        >
          <Icon name="mdi:send" size={16} />
        </Button>
      </div>
      {attachOpen ? (
        <div className={styles.attach} data-testid="whatsapp-attach-menu">
          {(["IMAGE", "DOCUMENT", "AUDIO", "VIDEO"] as const).map((item) => (
            <Button
              key={item}
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                clearVoicePreview();
                setKind(item);
                fileInput.current?.click();
              }}
            >
              {t(`messageType.${item}`)}
            </Button>
          ))}
        </div>
      ) : null}
      <input
        ref={fileInput}
        type="file"
        hidden
        onChange={(event) => {
          attach(event.target.files?.[0] ?? null, kind);
          setAttachOpen(false);
          event.target.value = "";
        }}
      />
      <WhatsAppTemplateDialog
        open={templateOpen}
        onClose={() => setTemplateOpen(false)}
        sending={inbox.sending || submitting}
        simulationTemplates={inbox.simulationActive ? inbox.simulationTemplates : undefined}
        onSend={async (input) => {
          const outcome = await inbox.sendTemplate(input, templateKey.current);
          if (!keepsKey(outcome)) templateKey.current = newIdempotencyKey();
          return outcome === "ACCEPTED" || outcome === "UNKNOWN";
        }}
      />
    </form>
  );
}
