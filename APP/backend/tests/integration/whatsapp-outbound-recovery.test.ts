import { test, before, after, describe, beforeEach } from "node:test";
import assert from "node:assert/strict";
import type { FastifyInstance } from "fastify";
import type { PrismaClient } from "@prisma/client";
import { resetWhatsAppTables } from "../helpers/whatsapp-reset";
import { createFakeWhatsAppProvider } from "../helpers/fake-whatsapp-provider";

const RUN = process.env.RUN_INTEGRATION === "true" && Boolean(process.env.TEST_DATABASE_URL);

const CALLBACK = "test-whapi-recovery-callback-1234";
const SECRET = "test-whapi-recovery-secret-value";
const CHANNEL = "chan-recovery-1";
const CHAT = "971500000501@s.whatsapp.net";
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64",
);

if (!RUN) {
  test("whatsapp outbound recovery skipped (RUN_INTEGRATION=true + TEST_DATABASE_URL)", { skip: true });
} else {
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL!;
  process.env.WHATSAPP_PROVIDER = "WHAPI";
  process.env.WHAPI_WEBHOOK_SECRET = SECRET;
  process.env.WHAPI_WEBHOOK_CALLBACK_KEY = CALLBACK;
  process.env.WHAPI_CHANNEL_ID = CHANNEL;

  describe("WhatsApp outbound recovery", { concurrency: false }, () => {
    let app: FastifyInstance;
    let prisma: PrismaClient;
    let connectionId = "";
    let conversationId = "";
    let actorUserId = 0;
    let echoBeforeResult: string | null = null;
    const fake = createFakeWhatsAppProvider();
    let send!: ReturnType<typeof import("src/modules/whatsapp/whatsapp.send.service").createWhatsAppSendService>;
    let recovery!: typeof import("src/modules/whatsapp/whatsapp.outbound-recovery");
    let header = "";

    function postWebhook(body: unknown) {
      return app.inject({
        method: "POST",
        url: `/whatsapp/webhooks/whapi/${CALLBACK}`,
        headers: { "content-type": "application/json", [header]: SECRET },
        payload: Buffer.from(JSON.stringify(body)),
      });
    }

    function echo(id: string, extra: Record<string, unknown>) {
      return {
        channel_id: CHANNEL,
        messages: [{ id, from_me: true, chat_id: CHAT, timestamp: Math.floor(Date.now() / 1000), ...extra }],
        event: { type: "messages", event: "post" },
      };
    }

    before(async () => {
      const { env } = await import("src/config/env");
      if (!/haidara_test(?:\?|$)/.test(env.DATABASE_URL)) {
        throw new Error("whatsapp outbound recovery tests require haidara_test");
      }
      const { WHAPI_CAPABILITIES } = await import("src/modules/whatsapp/whatsapp.capabilities");
      const { setWhatsAppProviderForTests } = await import("src/modules/whatsapp/whatsapp.provider");
      const { encryptWhatsAppCredential } = await import("src/modules/whatsapp/whatsapp.credentials");
      header = (await import("src/modules/whatsapp/whapi.config")).whapiWebhookSecretHeaderName();
      setWhatsAppProviderForTests({
        ...fake.provider,
        capabilities: () => WHAPI_CAPABILITIES,
        async sendOutboundMedia() {
          const id = `wamid.race.${Date.now()}`;
          if (echoBeforeResult) {
            // Whapi can deliver the echo webhook before the send HTTP response returns.
            const res = await postWebhook(echo(id, { type: "image", source: "api", image: { mime_type: "image/png" } }));
            assert.equal(res.statusCode, 200);
          }
          return { ok: true, value: { providerMessageId: id } };
        },
      });
      const { buildApp } = await import("src/app");
      app = await buildApp();
      prisma = app.prisma;
      send = (await import("src/modules/whatsapp/whatsapp.send.service")).createWhatsAppSendService(app);
      recovery = await import("src/modules/whatsapp/whatsapp.outbound-recovery");
      await resetWhatsAppTables(prisma);
      const user = await prisma.user.findFirstOrThrow({ select: { id: true } });
      actorUserId = user.id;
      const row = await prisma.whatsAppConnection.create({
        data: {
          provider: "WHAPI",
          status: "LINKED",
          providerInstanceId: CHANNEL,
          providerSessionStatus: "AUTHENTICATED",
          webhookStatus: "ACTIVE",
          credentialCiphertext: encryptWhatsAppCredential("whapi-token"),
          webhookCallbackCiphertext: encryptWhatsAppCredential(CALLBACK),
        },
      });
      connectionId = row.id;
    });

    beforeEach(async () => {
      echoBeforeResult = null;
      await prisma.whatsAppOutboundAttempt.deleteMany();
      await prisma.whatsAppMessage.deleteMany();
      await prisma.whatsAppConversation.deleteMany();
      await prisma.whatsAppWebhookEvent.deleteMany();
      const conversation = await prisma.whatsAppConversation.create({
        data: {
          connectionId,
          customerWaId: "971500000501",
          providerChatId: CHAT,
          lastInboundAt: new Date(),
        },
      });
      conversationId = conversation.id;
    });

    after(async () => {
      const { setWhatsAppProviderForTests } = await import("src/modules/whatsapp/whatsapp.provider");
      setWhatsAppProviderForTests(undefined);
      await app.close();
    });

    test("a media echo that arrives before the send result does not create a second row", async () => {
      echoBeforeResult = "yes";
      const result = await send.sendMedia({
        conversationId,
        bytes: PNG,
        declaredMime: "image/png",
        filename: "photo.png",
        requestedKind: "IMAGE",
        caption: null,
        actorUserId,
        idempotencyKey: `race-${Date.now()}`,
        audit: () => {},
      });
      assert.equal(result.message.sendState, "ACCEPTED");
      const rows = await prisma.whatsAppMessage.findMany({ where: { conversationId } });
      assert.equal(rows.length, 1);
      assert.ok(rows[0]?.providerMessageId?.startsWith("wamid.race."));
      const held = await prisma.whatsAppWebhookEvent.count({
        where: { failureCode: recovery.WHATSAPP_ECHO_DEFERRED },
      });
      assert.equal(held, 0);
    });

    test("a phone echo held during an in-flight send is stored once the send settles", async () => {
      const pending = await prisma.whatsAppMessage.create({
        data: {
          conversationId,
          connectionId,
          direction: "OUTBOUND",
          messageType: "IMAGE",
          receivedAt: new Date(),
          sendState: "PENDING",
        },
      });
      const res = await postWebhook(echo("wamid.phone.1", { type: "text", source: "mobile", text: { body: "typed on the phone" } }));
      assert.equal(res.statusCode, 200);
      assert.equal(await prisma.whatsAppMessage.count({ where: { providerMessageId: "wamid.phone.1" } }), 0);

      await prisma.whatsAppMessage.update({ where: { id: pending.id }, data: { sendState: "FAILED" } });
      await recovery.flushDeferredEchoesForConversation(prisma, app.log, conversationId);
      const stored = await prisma.whatsAppMessage.findFirst({ where: { providerMessageId: "wamid.phone.1" } });
      assert.equal(stored?.textBody, "typed on the phone");
      assert.equal(stored?.direction, "OUTBOUND");
    });

    test("a stale PENDING send becomes UNKNOWN once, is never resent, and frees held echoes", async () => {
      const old = new Date(Date.now() - recovery.WHATSAPP_PENDING_SEND_STALE_MS - 60_000);
      const message = await prisma.whatsAppMessage.create({
        data: {
          conversationId,
          connectionId,
          direction: "OUTBOUND",
          messageType: "TEXT",
          textBody: "stuck",
          receivedAt: old,
          sendState: "PENDING",
          createdAt: old,
        },
      });
      await prisma.whatsAppOutboundAttempt.create({
        data: {
          messageId: message.id,
          conversationId,
          connectionId,
          actorUserId,
          idempotencyKeyHash: `stale-${Date.now()}`,
          requestFingerprint: "fp",
          state: "PENDING",
          createdAt: old,
        },
      });
      const res = await postWebhook(echo("wamid.phone.2", { type: "text", source: "web", text: { body: "other text" } }));
      assert.equal(res.statusCode, 200);
      await prisma.whatsAppWebhookEvent.updateMany({
        where: { providerMessageId: "wamid.phone.2" },
        data: { receivedAt: old },
      });

      const sendsBefore = fake.mediaSendCount + fake.sendCount;
      const first = await recovery.runWhatsAppOutboundRecoveryCycle(prisma, app.log);
      assert.equal(first.expiredSends, 1);
      assert.equal(first.recoveredEchoes, 1);
      const after = await prisma.whatsAppMessage.findUniqueOrThrow({ where: { id: message.id } });
      assert.equal(after.sendState, "UNKNOWN");
      const attempt = await prisma.whatsAppOutboundAttempt.findUniqueOrThrow({ where: { messageId: message.id } });
      assert.equal(attempt.state, "UNKNOWN");
      assert.equal(attempt.safeProviderErrorCode, recovery.WHATSAPP_SEND_OUTCOME_UNCONFIRMED);
      assert.equal(await prisma.whatsAppMessage.count({ where: { providerMessageId: "wamid.phone.2" } }), 1);

      const second = await recovery.runWhatsAppOutboundRecoveryCycle(prisma, app.log);
      assert.deepEqual(second, { expiredSends: 0, recoveredEchoes: 0 });
      assert.equal(fake.mediaSendCount + fake.sendCount, sendsBefore);
    });
  });
}
