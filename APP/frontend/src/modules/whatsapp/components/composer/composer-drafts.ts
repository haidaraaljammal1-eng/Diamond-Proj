"use client";

import { useSyncExternalStore } from "react";
import type { WhatsAppSendOutcome } from "../../types/whatsapp.types";

/**
 * UI-only text drafts per conversation for the browser session. A send that finishes after
 * the user switched chats settles the draft of the chat it was sent to, never the open one.
 */
export interface WhatsAppComposerDraft {
  text: string;
  idempotencyKey: string;
  /** Payload the key was first used for; a different payload needs a different key. */
  keyPayload: string | null;
  notice: "failed" | "unknown" | null;
  /** Text removed from the input after an uncertain send. Restoring it is explicit and does not send. */
  recoverableText: string | null;
}

const drafts = new Map<string, WhatsAppComposerDraft>();
const listeners = new Set<() => void>();
const EMPTY: WhatsAppComposerDraft = {
  text: "",
  idempotencyKey: "",
  keyPayload: null,
  notice: null,
  recoverableText: null,
};

function newIdempotencyKey(): string {
  return crypto.randomUUID();
}

function emit() {
  for (const listener of listeners) listener();
}

function current(conversationId: string): WhatsAppComposerDraft {
  return drafts.get(conversationId) ?? { ...EMPTY, idempotencyKey: newIdempotencyKey() };
}

function write(conversationId: string, next: WhatsAppComposerDraft) {
  drafts.set(conversationId, next);
  emit();
}

export function setComposerDraftText(conversationId: string, text: string) {
  const draft = current(conversationId);
  if (draft.text === text && drafts.has(conversationId)) return;
  write(conversationId, {
    ...draft,
    text,
    notice: null,
    recoverableText: text.trim() ? null : draft.recoverableText,
  });
}

/** Same payload keeps its key (safe retry); a changed payload gets a fresh key. */
export function claimComposerDraftKey(conversationId: string, payload: string): string {
  const draft = current(conversationId);
  const idempotencyKey =
    draft.keyPayload !== null && draft.keyPayload !== payload ? newIdempotencyKey() : draft.idempotencyKey;
  write(conversationId, { ...draft, idempotencyKey, keyPayload: payload, notice: null });
  return idempotencyKey;
}

export function settleComposerDraft(conversationId: string, outcome: WhatsAppSendOutcome) {
  const draft = current(conversationId);
  if (outcome === "ACCEPTED") {
    drafts.delete(conversationId);
    emit();
    return;
  }
  if (outcome === "UNKNOWN") {
    // The provider may already have the message. Take it out of the input so Send
    // cannot repeat it, and keep the text for an explicit restore.
    const recoverableText = draft.text.trim() ? draft.text : draft.recoverableText;
    write(conversationId, {
      ...EMPTY,
      idempotencyKey: newIdempotencyKey(),
      notice: "unknown",
      recoverableText,
    });
    return;
  }
  if (outcome === "FAILED" || outcome === "REJECTED") {
    write(conversationId, {
      ...draft,
      idempotencyKey: newIdempotencyKey(),
      keyPayload: null,
      notice: outcome === "FAILED" ? "failed" : null,
    });
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Puts a recovered uncertain message back into the input. Does not send it. */
export function restoreComposerDraft(conversationId: string) {
  const draft = current(conversationId);
  const text = draft.recoverableText ?? "";
  if (!text.trim()) return;
  write(conversationId, {
    text,
    idempotencyKey: newIdempotencyKey(),
    keyPayload: null,
    notice: "unknown",
    recoverableText: null,
  });
}

export function peekComposerDraft(conversationId: string): WhatsAppComposerDraft {
  return drafts.get(conversationId) ?? EMPTY;
}

export function useComposerDraft(conversationId: string): WhatsAppComposerDraft {
  return useSyncExternalStore(
    subscribe,
    () => drafts.get(conversationId) ?? EMPTY,
    () => EMPTY,
  );
}

export function resetComposerDraftsForTests() {
  drafts.clear();
  emit();
}
