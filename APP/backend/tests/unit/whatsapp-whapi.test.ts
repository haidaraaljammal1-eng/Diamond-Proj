import "../helpers/unit-whapi-env";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { redactSensitiveUrl, sanitizeForAudit } from "src/lib/security/redact";
import { WHAPI_CAPABILITIES } from "src/modules/whatsapp/whatsapp.capabilities";
import { evaluateMessagingEligibility } from "src/modules/whatsapp/whatsapp.eligibility";
import {
  isWhapiConfigured,
  normalizeWhapiApiUrl,
  whapiChannelIdsMatch,
  WHAPI_DEFAULT_API_URL,
  timingSafeWhapiWebhookSecret,
} from "src/modules/whatsapp/whapi.config";
import { mapWhapiHealthStatus } from "src/modules/whatsapp/whapi.status";
import { mapWhapiDeliveryStatus } from "src/modules/whatsapp/whapi.ack";
import {
  customerWaIdFromWhapiChatId,
  isWhapiDirectChatId,
  isWhapiGroupChatId,
  isWhapiLidChatId,
  outboundWhapiChatId,
} from "src/modules/whatsapp/whapi.chat-id";
import { parseWhapiWebhook } from "src/modules/whatsapp/whapi.webhook-parse";
import { WhapiClient } from "src/modules/whatsapp/providers/whapi.client";
import { createWhatsAppProvider, setWhatsAppProviderForTests } from "src/modules/whatsapp/whatsapp.provider";
import { WhapiWhatsAppProvider, parseWhapiSendResponse } from "src/modules/whatsapp/providers/whapi.provider";
import { planDiamondWhapiSettings, verifyDiamondWhapiHook } from "src/modules/whatsapp/whapi.settings";
import { nextProviderStatus } from "src/modules/whatsapp/whatsapp.status";
import { WhatsAppErrorReason } from "src/modules/whatsapp/whatsapp.errors";
import { timingSafeCallbackKey } from "src/modules/whatsapp/ultramsg.webhook-parse";

const MODULE_ROOT = join(process.cwd(), "src/modules/whatsapp");

describe("Whapi messaging eligibility", () => {
  const linked = {
    id: "conn-w",
    status: "LINKED" as const,
    webhookStatus: "ACTIVE" as const,
    hasCredential: true,
    providerSessionStatus: "AUTHENTICATED" as const,
    suspendedAt: null as Date | null,
  };

  it("allows free text without Meta 24h window semantics", () => {
    const ready = evaluateMessagingEligibility({
      conversationConnectionId: "conn-w",
      lastInboundAt: null,
      currentConnection: linked,
      providerConfigured: true,
      capabilities: WHAPI_CAPABILITIES,
      now: new Date(),
    });
    assert.equal(ready.reason, "READY");
    assert.equal(ready.canSendText, true);
    assert.equal(ready.canSendMedia, true);
    assert.equal(ready.canSendTemplate, false);
    assert.equal(ready.windowExpiresAt, null);
    assert.equal(WHAPI_CAPABILITIES.requiresCustomerServiceWindow, false);
  });

  it("blocks every outbound kind while the connection is suspended, even when the session is healthy", () => {
    const suspended = evaluateMessagingEligibility({
      conversationConnectionId: "conn-w",
      lastInboundAt: null,
      currentConnection: { ...linked, suspendedAt: new Date() },
      providerConfigured: true,
      capabilities: WHAPI_CAPABILITIES,
      now: new Date(),
    });
    assert.equal(suspended.reason, "CONNECTION_SUSPENDED");
    assert.equal(suspended.canSendText, false);
    assert.equal(suspended.canSendMedia, false);
    assert.equal(suspended.canSendTemplate, false);
  });
});

describe("Whapi config", () => {
  it("validates API URL host and defaults", () => {
    assert.equal(normalizeWhapiApiUrl(""), WHAPI_DEFAULT_API_URL);
    assert.equal(normalizeWhapiApiUrl("https://gate.whapi.cloud/"), "https://gate.whapi.cloud");
    assert.equal(normalizeWhapiApiUrl("http://gate.whapi.cloud"), WHAPI_DEFAULT_API_URL);
    assert.equal(isWhapiConfigured({ apiUrl: "https://gate.whapi.cloud", token: "x" }), true);
    assert.equal(isWhapiConfigured({ apiUrl: "", token: "" }), false);
    assert.equal(whapiChannelIdsMatch("chan-1", "chan-1"), true);
    assert.equal(whapiChannelIdsMatch("chan-1", "chan-2"), false);
  });

  it("exposes WHAPI capabilities", () => {
    assert.equal(WHAPI_CAPABILITIES.provider, "WHAPI");
    assert.equal(WHAPI_CAPABILITIES.supportsTemplates, false);
    assert.equal(WHAPI_CAPABILITIES.supportsDirectOutboundMedia, true);
    assert.equal(WHAPI_CAPABILITIES.supportsProviderReadReceipt, true);
  });
});

describe("Whapi health mapping", () => {
  it("maps AUTH to AUTHENTICATED and does not fake auth", () => {
    assert.equal(mapWhapiHealthStatus({ status: { text: "AUTH" } }), "AUTHENTICATED");
    assert.equal(mapWhapiHealthStatus({ status: { text: "QR" } }), "QR_REQUIRED");
    assert.notEqual(mapWhapiHealthStatus({ status: { text: "LOADING" } }), "AUTHENTICATED");
  });
});

describe("Whapi client safety", () => {
  it("uses bearer auth and never retries", () => {
    const source = readFileSync(join(MODULE_ROOT, "providers/whapi.client.ts"), "utf8");
    assert.match(source, /authorization:\s*`Bearer \$\{this\.token\}`/);
    assert.doesNotMatch(source, /retry/i);
    assert.doesNotMatch(source, /rejectUnauthorized:\s*false/);
  });

  it("redacts callback keys from URLs", () => {
    const path = redactSensitiveUrl("https://office.example/whatsapp/webhooks/whapi/super-secret-callback");
    assert.equal(path?.includes("super-secret-callback"), false);
    assert.match(path ?? "", /\[REDACTED\]/);
    const source = readFileSync(join(MODULE_ROOT, "providers/whapi.client.ts"), "utf8");
    assert.doesNotMatch(source, /console\.log/i);
    void sanitizeForAudit({ body: "hello" });
  });
});

describe("Whapi webhook settings", () => {
  const webhookUrl = "https://office.example/whatsapp/webhooks/whapi/callback-key-12345678";
  const secretHeader = "X-Diamond-Whapi-Secret";
  const allEvents = [
    { type: "messages", method: "post" },
    { type: "messages", method: "patch" },
    { type: "messages", method: "delete" },
    { type: "statuses", method: "post" },
  ];
  const unrelatedHook = {
    url: "https://crm.example/hook",
    mode: "method",
    headers: { Authorization: "Bearer crm-token" },
    events: [{ type: "chats", method: "post" }],
  };

  function statefulSettings(initial: Record<string, unknown>) {
    let current = initial;
    const patches: Record<string, unknown>[] = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.endsWith("/settings") && init?.method === "PATCH") {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        patches.push(body);
        current = { ...current, ...body };
        return new Response(JSON.stringify({ success: true }), { status: 200 });
      }
      if (url.endsWith("/settings")) return new Response(JSON.stringify(current), { status: 200 });
      return new Response("{}", { status: 404 });
    };
    return { fetchImpl, patches, read: () => current };
  }

  async function apply(fetchImpl: typeof fetch) {
    const provider = new WhapiWhatsAppProvider("https://gate.whapi.cloud", fetchImpl);
    return await provider.applyWebhookSettings(
      "token",
      {
        sendDelay: 0,
        sendDelayMax: 0,
        webhookUrl,
        webhookMessageReceived: true,
        webhookMessageCreate: true,
        webhookMessageAck: true,
        webhookMessageDownloadMedia: false,
      },
      { force: true, webhookSecret: "secret" },
    );
  }

  it("keeps unrelated hooks and reset-on-omit settings, subscribes revisions, verifies by read-back", async () => {
    const state = statefulSettings({
      webhooks: [
        unrelatedHook,
        {
          url: webhookUrl,
          mode: "body",
          headers: { [secretHeader]: "secret" },
          events: [
            { type: "messages", method: "post" },
            { type: "statuses", method: "post" },
          ],
        },
      ],
      full_history: true,
      auto_read_messages: false,
      media: { auto_download: ["image"], init_avatars: true },
    });
    const applied = await apply(state.fetchImpl);
    assert.equal(applied.ok, true);
    if (!applied.ok) return;
    assert.equal(state.patches.length, 1);
    const patch = state.patches[0]!;
    const hooks = patch.webhooks as Record<string, unknown>[];
    assert.equal(hooks.length, 2);
    assert.deepEqual(hooks[1], unrelatedHook);
    assert.deepEqual(hooks[0]!.events, allEvents);
    assert.equal(patch.full_history, true);
    assert.equal(patch.auto_read_messages, false);
    assert.equal("callback_persist" in patch, false);
    assert.equal("pdo_sync" in patch, false);
    assert.deepEqual(patch.media, { auto_download: [], init_avatars: true });
    assert.equal(applied.value.webhookUrl, webhookUrl);
    assert.equal(applied.value.webhookMessageRevisions, true);
    assert.equal(applied.value.webhookVerified, true);
    assert.equal(applied.value.webhookMessageDownloadMedia, false);
  });

  it("writes callback_persist back including false and does not invent it", async () => {
    const keptFalse = statefulSettings({
      callback_persist: false,
      full_history: false,
      offline_mode: true,
      pdo_sync: false,
      webhooks: [],
      media: { auto_download: [] },
    });
    const applied = await apply(keptFalse.fetchImpl);
    assert.equal(applied.ok, true);
    const patch = keptFalse.patches[0]!;
    assert.equal(patch.callback_persist, false);
    assert.equal(patch.full_history, false);
    assert.equal(patch.offline_mode, true);
    assert.equal(patch.pdo_sync, false);
    assert.equal("proxy" in patch, false);

    const absent = statefulSettings({
      webhooks: [],
      media: { auto_download: [] },
    });
    await apply(absent.fetchImpl);
    assert.equal("callback_persist" in absent.patches[0]!, false);
  });

  it("does not patch when the Diamond hook is already current", async () => {
    const state = statefulSettings({
      webhooks: [{ url: webhookUrl, mode: "body", headers: { [secretHeader]: "secret" }, events: allEvents }],
      media: { auto_download: [] },
    });
    const applied = await apply(state.fetchImpl);
    assert.equal(applied.ok, true);
    assert.equal(state.patches.length, 0);
    if (applied.ok) assert.equal(applied.value.webhookVerified, true);
  });

  it("refuses to rewrite settings when an unrelated hook secret is masked", async () => {
    const state = statefulSettings({
      webhooks: [{ ...unrelatedHook, headers: { Authorization: "********" } }],
    });
    const applied = await apply(state.fetchImpl);
    assert.equal(applied.ok, false);
    assert.equal(state.patches.length, 0);
  });

  it("removes an older Diamond callback on the same backend only", () => {
    const plan = planDiamondWhapiSettings(
      {
        webhooks: [
          { url: "https://office.example/whatsapp/webhooks/whapi/old-key-0000", mode: "body", events: [] },
          { url: "https://other.example/whatsapp/webhooks/whapi/foreign", mode: "body", events: [] },
        ],
      },
      { webhookUrl, secret: "secret" },
    );
    assert.equal(plan.kind, "patch");
    if (plan.kind !== "patch") return;
    const urls = (plan.body.webhooks as { url: string }[]).map((hook) => hook.url);
    assert.deepEqual(urls, [webhookUrl, "https://other.example/whatsapp/webhooks/whapi/foreign"]);
  });

  it("verifies only the exact Diamond hook, never events spread across hooks", () => {
    const check = verifyDiamondWhapiHook(
      {
        webhooks: [
          {
            url: webhookUrl,
            mode: "body",
            headers: { [secretHeader]: "secret" },
            events: [{ type: "messages", method: "post" }],
          },
          { url: "https://crm.example/hook", mode: "body", events: allEvents },
        ],
        media: { auto_download: [] },
      },
      { webhookUrl, secret: "secret" },
    );
    assert.equal(check.ok, false);
    assert.deepEqual(check.missingEvents, ["messages.patch", "messages.delete", "statuses.post"]);
    const wrongSecret = verifyDiamondWhapiHook(
      {
        webhooks: [{ url: webhookUrl, mode: "body", headers: { [secretHeader]: "other" }, events: allEvents }],
        media: { auto_download: [] },
      },
      { webhookUrl, secret: "secret" },
    );
    assert.equal(wrongSecret.ok, false);
  });
});

describe("Whapi send response", () => {
  it("accepts a message id, rejects sent=false, and never guesses without an id", () => {
    assert.deepEqual(parseWhapiSendResponse({ sent: true, message: { id: "m1" } }), {
      ok: true,
      value: { providerMessageId: "m1" },
    });
    const rejected = parseWhapiSendResponse({ sent: false, message: { id: "m2" } });
    assert.equal(rejected.ok, false);
    if (!rejected.ok) assert.equal(rejected.code, "SEND_REJECTED");
    const noId = parseWhapiSendResponse({ sent: true });
    assert.equal(noId.ok, false);
    if (!noId.ok) assert.equal(noId.code, "SEND_UNKNOWN");
    const garbage = parseWhapiSendResponse("not json");
    assert.equal(garbage.ok, false);
    if (!garbage.ok) assert.equal(garbage.code, "SEND_UNKNOWN");
  });
});

describe("Whapi send (mocked HTTP)", () => {
  it("posts text without retry", async () => {
    const calls: string[] = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      calls.push(String(input));
      const url = String(input);
      if (url.endsWith("/health")) {
        return new Response(JSON.stringify({ status: { text: "AUTH" } }), { status: 200 });
      }
      if (url.endsWith("/messages/text")) {
        assert.equal(init?.method, "POST");
        const body = JSON.parse(String(init?.body)) as { to: string; body: string };
        assert.equal(body.to, "971500000000@s.whatsapp.net");
        assert.equal(body.body, "hello");
        return new Response(JSON.stringify({ message: { id: "msg-1" } }), { status: 200 });
      }
      return new Response("{}", { status: 404 });
    };
    const provider = new WhapiWhatsAppProvider("https://gate.whapi.cloud", fetchImpl);
    const sent = await provider.sendTextMessage({
      accessToken: "token",
      phoneNumberId: "chan",
      toWaId: "971500000000@s.whatsapp.net",
      text: "hello",
    });
    assert.equal(sent.ok, true);
    if (sent.ok) assert.equal(sent.value.providerMessageId, "msg-1");
    assert.equal(calls.filter((c) => c.includes("/messages/text")).length, 1);
  });

  it("posts document base64 with filename and mime", async () => {
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.endsWith("/health")) {
        return new Response(JSON.stringify({ status: { text: "AUTH" } }), { status: 200 });
      }
      if (url.endsWith("/messages/document")) {
        const body = JSON.parse(String(init?.body)) as Record<string, string>;
        assert.match(body.media ?? "", /^data:application\/pdf;base64,/);
        assert.equal(body.mime_type, "application/pdf");
        assert.equal(body.filename, "Diamond-Invoice-1100.pdf");
        return new Response(JSON.stringify({ id: "doc-1" }), { status: 200 });
      }
      return new Response("{}", { status: 404 });
    };
    const provider = new WhapiWhatsAppProvider("https://gate.whapi.cloud", fetchImpl);
    const sent = await provider.sendOutboundMedia({
      accessToken: "token",
      phoneNumberId: "chan",
      toChatId: "971500000000@s.whatsapp.net",
      kind: "DOCUMENT",
      bytes: Buffer.from("%PDF-1.4"),
      mimeType: "application/pdf",
      filename: "Diamond-Invoice-1100.pdf",
      caption: "Invoice",
    });
    assert.equal(sent.ok, true);
  });
});

describe("Whapi webhook parse", () => {
  it("parses inbound text and group chats", () => {
    const inbound = parseWhapiWebhook(
      {
        channel_id: "chan-1",
        messages: [
          {
            id: "m-in-1",
            from_me: false,
            type: "text",
            chat_id: "971500000000@s.whatsapp.net",
            timestamp: 1_790_000_000,
            text: { body: "customer-secret" },
          },
        ],
        event: { type: "messages", event: "post" },
      },
      "env",
    );
    assert.equal(inbound.kind, "message");
    assert.equal(inbound.fromMe, false);
    assert.equal(inbound.customerWaId, "971500000000");
    assert.equal(inbound.ignoreReason, null);

    const group = parseWhapiWebhook(
      {
        channel_id: "chan-1",
        messages: [
          {
            id: "g1",
            from_me: false,
            type: "text",
            chat_id: "120363@g.us",
            from_name: "Member",
            text: { body: "x" },
          },
        ],
        event: { type: "messages", event: "post" },
      },
      "env2",
    );
    assert.equal(group.ignoreReason, null);
    assert.equal(group.isGroup, true);
    assert.equal(group.customerWaId, "120363@g.us");
    assert.equal(group.senderProviderId, null);
  });

  it("handles outbound echo and @lid safely", () => {
    const echo = parseWhapiWebhook(
      {
        channel_id: "chan-1",
        messages: [
          {
            id: "m-out-1",
            from_me: true,
            type: "text",
            chat_id: "971500000000@s.whatsapp.net",
            source: "mobile",
            text: { body: "from phone" },
          },
        ],
        event: { type: "messages", event: "post" },
      },
      "env3",
    );
    assert.equal(echo.fromMe, true);
    assert.equal(echo.source, "mobile");

    const lid = "123456789@lid";
    assert.equal(isWhapiLidChatId(lid), true);
    assert.equal(isWhapiDirectChatId(lid), true);
    assert.equal(customerWaIdFromWhapiChatId(lid), lid);
    assert.equal(outboundWhapiChatId({ providerChatId: lid, customerWaId: "x" }), lid);
  });

  it("maps delivery statuses monotonically", () => {
    assert.equal(mapWhapiDeliveryStatus("sent"), "SENT");
    assert.equal(mapWhapiDeliveryStatus("delivered"), "DELIVERED");
    assert.equal(mapWhapiDeliveryStatus("read"), "READ");
    assert.equal(nextProviderStatus("READ", "DELIVERED"), "READ");
    const status = parseWhapiWebhook(
      {
        channel_id: "chan-1",
        statuses: [{ id: "m1", status: "delivered", timestamp: 1_790_000_000 }],
        event: { type: "statuses", event: "post" },
      },
      "env4",
    );
    assert.equal(status.kind, "status");
    assert.equal(status.status, "DELIVERED");
  });

  it("validates callback keys and webhook secrets", () => {
    assert.equal(timingSafeCallbackKey("abcd1234", "abcd1234"), true);
    assert.equal(timingSafeCallbackKey("abcd1234", "zzzz1234"), false);
    assert.equal(timingSafeWhapiWebhookSecret("secret-a", "secret-a"), true);
    assert.equal(timingSafeWhapiWebhookSecret("secret-a", "secret-b"), false);
  });
});

describe("Whapi provider factory", () => {
  it("honors test provider injection", () => {
    const mock = new WhapiWhatsAppProvider("https://gate.whapi.cloud");
    setWhatsAppProviderForTests(mock);
    const provider = createWhatsAppProvider();
    assert.equal(provider.name, "whapi");
    setWhatsAppProviderForTests(undefined);
  });

  it("selects Whapi without a preconfigured env token when WHATSAPP_PROVIDER=WHAPI", () => {
    setWhatsAppProviderForTests(undefined);
    const provider = createWhatsAppProvider();
    assert.equal(provider.name, "whapi");
    assert.equal(provider.configured, true);
  });
});
