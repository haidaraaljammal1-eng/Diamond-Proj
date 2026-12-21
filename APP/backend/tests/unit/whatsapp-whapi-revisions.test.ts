import "../helpers/unit-whapi-env";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { parseWhapiWebhookBatch } from "src/modules/whatsapp/whapi.webhook-parse";
import { isStaleWhapiRevision, mergeWhapiRevision } from "src/modules/whatsapp/whatsapp.message-revision";
import { WhatsAppErrorReason } from "src/modules/whatsapp/whatsapp.errors";

const CHAT = "971500000201@s.whatsapp.net";
const ORIGINAL_SENT = 1_790_000_000;
const EDITED = 1_790_000_300;

function textMessage(id: string, body: string, timestamp = ORIGINAL_SENT) {
  return { id, from_me: false, type: "text", chat_id: CHAT, timestamp, text: { body } };
}

describe("Whapi messages.patch (messages_updates)", () => {
  it("treats a text change as an edit timed by the trigger, not the original send time", () => {
    const [parsed] = parseWhapiWebhookBatch(
      {
        messages_updates: [
          {
            id: "msg-1",
            trigger: {
              id: "trigger-1",
              type: "action",
              timestamp: EDITED,
              chat_id: CHAT,
              action: { type: "edit", target: "msg-1", edited_content: { body: "new text" } },
            },
            before_update: textMessage("msg-1", "old text"),
            after_update: textMessage("msg-1", "new text"),
            changes: ["text"],
          },
        ],
        event: { type: "messages", event: "patch" },
        channel_id: "CHAN-A",
      },
      "hash",
    );
    assert.ok(parsed);
    assert.equal(parsed.kind, "message");
    assert.equal(parsed.action, "update");
    assert.equal(parsed.ignoreReason, null);
    assert.equal(parsed.providerMessageId, "msg-1");
    assert.equal(parsed.textBody, "new text");
    assert.equal(parsed.occurredAt?.getTime(), EDITED * 1000);
    assert.match(parsed.providerEventKey, /^whapi:message:msg-1:update:1790000300:/);
  });

  it("ignores poll, event and template updates instead of rewriting the message", () => {
    for (const change of ["poll", "event", "template"]) {
      const [parsed] = parseWhapiWebhookBatch(
        {
          messages_updates: [
            {
              id: "msg-2",
              before_update: textMessage("msg-2", "q"),
              after_update: textMessage("msg-2", "q"),
              changes: [change],
            },
          ],
          event: { type: "messages", event: "patch" },
        },
        "hash",
      );
      assert.equal(parsed?.ignoreReason, WhatsAppErrorReason.WEBHOOK_UNSUPPORTED_EVENT, change);
      assert.doesNotMatch(parsed?.providerEventKey ?? "", /:update:/);
    }
  });

  it("an edit action and its messages.patch share one event key", () => {
    const [fromAction] = parseWhapiWebhookBatch(
      {
        messages: [
          {
            id: "trigger-1",
            type: "action",
            from_me: false,
            chat_id: CHAT,
            timestamp: EDITED,
            action: { type: "edited", target: "msg-1", edited_content: { body: "new text" } },
          },
        ],
        event: { type: "messages", event: "post" },
      },
      "hash-a",
    );
    const [fromPatch] = parseWhapiWebhookBatch(
      {
        messages_updates: [
          {
            id: "msg-1",
            trigger: { id: "trigger-1", timestamp: EDITED, action: { type: "edit", target: "msg-1" } },
            after_update: textMessage("msg-1", "new text"),
            changes: ["text"],
          },
        ],
        event: { type: "messages", event: "patch" },
      },
      "hash-b",
    );
    assert.equal(fromAction?.action, "update");
    assert.equal(fromAction?.providerMessageId, "msg-1");
    assert.equal(fromAction?.providerEventKey, fromPatch?.providerEventKey);
  });
});

describe("Whapi deletions", () => {
  it("parses every id in messages_removed and dedupes with a delete action", () => {
    const parsed = parseWhapiWebhookBatch(
      { messages_removed: ["msg-1", "msg-2"], event: { type: "messages", event: "delete" } },
      "hash",
    );
    assert.deepEqual(
      parsed.map((p) => [p.kind, p.action, p.providerMessageId, p.ignoreReason]),
      [
        ["message", "delete", "msg-1", null],
        ["message", "delete", "msg-2", null],
      ],
    );
    const [fromAction] = parseWhapiWebhookBatch(
      {
        messages: [
          { id: "act-9", type: "action", chat_id: CHAT, timestamp: EDITED, action: { type: "delete", target: "msg-1" } },
        ],
      },
      "other",
    );
    assert.equal(fromAction?.providerEventKey, parsed[0]?.providerEventKey);
  });

  it("records a cleared chat as a trace only", () => {
    const parsed = parseWhapiWebhookBatch(
      { messages_removed_all: CHAT, event: { type: "messages", event: "delete" } },
      "hash",
    );
    assert.equal(parsed.length, 1);
    assert.equal(parsed[0]?.kind, "unknown");
    assert.equal(parsed[0]?.ignoreReason, WhatsAppErrorReason.WEBHOOK_CHAT_CLEARED_RETAINED);
    assert.equal(parsed[0]?.providerMessageId, null);
  });

  it("other action messages (reactions, votes) are not turned into revisions", () => {
    const [parsed] = parseWhapiWebhookBatch(
      {
        messages: [
          { id: "r-1", type: "action", chat_id: CHAT, timestamp: EDITED, action: { type: "reaction", target: "msg-1", emoji: "👍" } },
        ],
      },
      "hash",
    );
    assert.equal(parsed?.action, "create");
    assert.equal(parsed?.providerMessageId, "r-1");
  });
});

describe("revision ordering", () => {
  const edited = mergeWhapiRevision(null, { editedAt: new Date(EDITED * 1000).toISOString() });
  const revoked = mergeWhapiRevision(edited, { revokedAt: new Date(EDITED * 1000).toISOString() });

  it("an older edit never overwrites a newer one", () => {
    assert.equal(isStaleWhapiRevision(edited, "update", new Date((EDITED - 10) * 1000).toISOString()), true);
    assert.equal(isStaleWhapiRevision(edited, "update", new Date((EDITED + 10) * 1000).toISOString()), false);
  });

  it("nothing restores or edits a deleted message", () => {
    assert.equal(isStaleWhapiRevision(revoked, "update", new Date((EDITED + 999) * 1000).toISOString()), true);
    assert.equal(isStaleWhapiRevision(revoked, "delete", new Date().toISOString()), true);
    assert.equal(isStaleWhapiRevision(edited, "delete", new Date().toISOString()), false);
  });
});
