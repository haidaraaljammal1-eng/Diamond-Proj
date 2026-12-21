import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, it } from "node:test";
import {
  claimComposerDraftKey,
  peekComposerDraft,
  resetComposerDraftsForTests,
  restoreComposerDraft,
  setComposerDraftText,
  settleComposerDraft,
} from "./composer-drafts.ts";
import { sendOutcomeFromHttpStatus, sendOutcomeFromState } from "../../utils/whatsapp-send-outcome.ts";

const here = dirname(fileURLToPath(import.meta.url));

function draftOf(conversationId: string) {
  // Read through the public API: claiming with the same payload returns the stored key.
  return claimComposerDraftKey(conversationId, "__probe__");
}

describe("WhatsApp composer drafts", () => {
  beforeEach(() => resetComposerDraftsForTests());

  it("keeps the same idempotency key for the same payload and rotates it when the payload changes", () => {
    setComposerDraftText("a", "hello");
    const first = claimComposerDraftKey("a", '["hello",null]');
    const retry = claimComposerDraftKey("a", '["hello",null]');
    assert.equal(retry, first);
    const edited = claimComposerDraftKey("a", '["hello again",null]');
    assert.notEqual(edited, first);
  });

  it("keeps drafts and keys apart per conversation", () => {
    setComposerDraftText("a", "for A");
    setComposerDraftText("b", "for B");
    const keyA = claimComposerDraftKey("a", '["for A",null]');
    const keyB = claimComposerDraftKey("b", '["for B",null]');
    assert.notEqual(keyA, keyB);
    settleComposerDraft("a", "ACCEPTED");
    assert.equal(claimComposerDraftKey("b", '["for B",null]'), keyB);
  });

  it("a send that finishes after switching chats settles only its own conversation", () => {
    setComposerDraftText("a", "sent from A");
    const keyA = claimComposerDraftKey("a", '["sent from A",null]');
    setComposerDraftText("b", "typing in B");
    settleComposerDraft("a", "ACCEPTED");
    assert.notEqual(draftOf("a"), keyA);
    const keyB = claimComposerDraftKey("b", '["typing in B",null]');
    assert.equal(claimComposerDraftKey("b", '["typing in B",null]'), keyB);
  });

  it("an unconfirmed send clears the text so it is not sent twice; a failed send keeps it with a new key", () => {
    setComposerDraftText("a", "maybe sent");
    const unknownKey = claimComposerDraftKey("a", '["maybe sent",null]');
    settleComposerDraft("a", "UNKNOWN");
    const held = peekComposerDraft("a");
    assert.equal(held.text, "");
    assert.equal(held.recoverableText, "maybe sent");
    assert.equal(held.notice, "unknown");
    assert.notEqual(held.idempotencyKey, unknownKey);
    restoreComposerDraft("a");
    const restored = peekComposerDraft("a");
    assert.equal(restored.text, "maybe sent");
    assert.equal(restored.recoverableText, null);
    assert.notEqual(restored.idempotencyKey, unknownKey);
    assert.notEqual(claimComposerDraftKey("a", '["maybe sent",null]'), unknownKey);

    resetComposerDraftsForTests();
    setComposerDraftText("a", "not sent");
    const failedKey = claimComposerDraftKey("a", '["not sent",null]');
    settleComposerDraft("a", "FAILED");
    assert.notEqual(claimComposerDraftKey("a", '["not sent",null]'), failedKey);

    resetComposerDraftsForTests();
    setComposerDraftText("a", "timed out");
    const errorKey = claimComposerDraftKey("a", '["timed out",null]');
    settleComposerDraft("a", "ERROR");
    assert.equal(claimComposerDraftKey("a", '["timed out",null]'), errorKey);
  });
});

describe("WhatsApp send outcome mapping", () => {
  it("maps backend send states without treating an in-flight replay as sent", () => {
    assert.equal(sendOutcomeFromState("ACCEPTED"), "ACCEPTED");
    assert.equal(sendOutcomeFromState("FAILED"), "FAILED");
    assert.equal(sendOutcomeFromState("UNKNOWN"), "UNKNOWN");
    assert.equal(sendOutcomeFromState("PENDING"), "UNKNOWN");
  });

  it("only rotates the key on refusals that a retry cannot fix", () => {
    assert.equal(sendOutcomeFromHttpStatus(0), "ERROR");
    assert.equal(sendOutcomeFromHttpStatus(500), "ERROR");
    assert.equal(sendOutcomeFromHttpStatus(408), "ERROR");
    assert.equal(sendOutcomeFromHttpStatus(429), "ERROR");
    assert.equal(sendOutcomeFromHttpStatus(409), "REJECTED");
    assert.equal(sendOutcomeFromHttpStatus(422), "REJECTED");
  });
});

describe("WhatsApp composer lifecycle", () => {
  it("mounts one composer per conversation and releases recording resources on unmount", () => {
    const composer = readFileSync(join(here, "composer.tsx"), "utf8");
    const pane = readFileSync(join(here, "../chat-pane/chat-pane.tsx"), "utf8");
    assert.match(pane, /<WhatsAppComposer\s+key=\{conversation\.id\}/);
    assert.match(composer, /window\.clearInterval\(recordTimer\.current\)/);
    assert.match(composer, /active\.stream\.getTracks\(\)\.forEach\(\(track\) => track\.stop\(\)\)/);
    assert.doesNotMatch(composer, /useState\(""\)/);
  });
});
