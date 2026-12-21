import { test, before, after, describe, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import type { PrismaClient } from "@prisma/client";
import { resetWhatsAppTables } from "../helpers/whatsapp-reset";
import { createFakeWhatsAppProvider } from "../helpers/fake-whatsapp-provider";

const RUN = process.env.RUN_INTEGRATION === "true" && Boolean(process.env.TEST_DATABASE_URL);
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64",
);
const MEDIA_ID = "png-b487668896662779cbdb29a3c29c0a9a-804713c25d2b57";

if (!RUN) {
  test("whatsapp media archive recovery skipped", { skip: true });
} else {
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL!;
  process.env.SCHEDULER_ENABLED = "false";

  describe("WhatsApp media archive recovery", { concurrency: false }, () => {
    let app: FastifyInstance;
    let prisma: PrismaClient;
    let root = "";
    let connectionId = "";
    let conversationId = "";
    let downloadFails = false;
    let downloads = 0;
    const fake = createFakeWhatsAppProvider();
    let archive!: typeof import("src/modules/whatsapp/whatsapp.media-archive");
    let store!: typeof import("src/modules/whatsapp/whatsapp.media-store");

    async function mediaMessage(id: string, createdAt: Date, displayPayload?: object) {
      return prisma.whatsAppMessage.create({
        data: {
          conversationId,
          connectionId,
          direction: "INBOUND",
          messageType: "IMAGE",
          providerMessageId: id,
          providerMediaId: MEDIA_ID,
          receivedAt: createdAt,
          createdAt,
          ...(displayPayload ? { displayPayload } : {}),
        },
      });
    }

    before(async () => {
      const { env } = await import("src/config/env");
      if (!/haidara_test(?:\?|$)/.test(env.DATABASE_URL)) {
        throw new Error("media archive recovery tests require haidara_test");
      }
      const { WHAPI_CAPABILITIES } = await import("src/modules/whatsapp/whatsapp.capabilities");
      const { setWhatsAppProviderForTests } = await import("src/modules/whatsapp/whatsapp.provider");
      const { encryptWhatsAppCredential } = await import("src/modules/whatsapp/whatsapp.credentials");
      fake.setMedia(PNG, "image/png");
      setWhatsAppProviderForTests({
        ...fake.provider,
        capabilities: () => WHAPI_CAPABILITIES,
        async downloadMedia(token: string, url: string) {
          downloads += 1;
          if (downloadFails) return { ok: false, code: "SEND_UNKNOWN" } as const;
          return fake.provider.downloadMedia(token, url);
        },
      });
      const { buildApp } = await import("src/app");
      app = await buildApp();
      prisma = app.prisma;
      archive = await import("src/modules/whatsapp/whatsapp.media-archive");
      store = await import("src/modules/whatsapp/whatsapp.media-store");
      await resetWhatsAppTables(prisma);
      root = await mkdtemp(path.join(tmpdir(), "diamond-wa-recovery-"));
      const connection = await prisma.whatsAppConnection.create({
        data: {
          provider: "WHAPI",
          status: "LINKED",
          providerInstanceId: "recovery-chan",
          providerSessionStatus: "AUTHENTICATED",
          credentialCiphertext: encryptWhatsAppCredential("whapi-token"),
        },
      });
      connectionId = connection.id;
      const conversation = await prisma.whatsAppConversation.create({
        data: { connectionId, customerWaId: "971500000777", providerChatId: "971500000777@s.whatsapp.net" },
      });
      conversationId = conversation.id;
    });

    beforeEach(async () => {
      downloadFails = false;
      downloads = 0;
      await prisma.whatsAppMessage.deleteMany({ where: { conversationId } });
      await prisma.whatsAppConnection.update({ where: { id: connectionId }, data: { suspendedAt: null } });
    });

    after(async () => {
      const { setWhatsAppProviderForTests } = await import("src/modules/whatsapp/whatsapp.provider");
      setWhatsAppProviderForTests(undefined);
      await rm(root, { recursive: true, force: true });
      await app.close();
    });

    test("archives missed media with the message-anchored deadline", async () => {
      const now = new Date();
      const createdAt = new Date(now.getTime() - 3 * 24 * 60 * 60 * 1000);
      const message = await mediaMessage("recover-1", createdAt);
      const result = await archive.recoverUnarchivedWhatsAppMedia(prisma, undefined, now, root);
      assert.deepEqual(result, { archived: 1, failed: 0 });
      const row = await prisma.whatsAppMessage.findUniqueOrThrow({ where: { id: message.id } });
      const record = store.readMediaStore(row.displayPayload);
      assert.ok(record?.key);
      assert.equal(Date.parse(record.expiresAt), createdAt.getTime() + store.WHATSAPP_MEDIA_RETENTION_MS);
      assert.equal(await store.storedMediaExists(root, record.key), true);
      const again = await archive.recoverUnarchivedWhatsAppMedia(prisma, undefined, now, root);
      assert.deepEqual(again, { archived: 0, failed: 0 });
      assert.equal(downloads, 1);
    });

    test("a failed download backs off instead of retrying every cycle", async () => {
      downloadFails = true;
      const now = new Date();
      const message = await mediaMessage("recover-2", new Date(now.getTime() - 60 * 60 * 1000));
      assert.deepEqual(await archive.recoverUnarchivedWhatsAppMedia(prisma, undefined, now, root), {
        archived: 0,
        failed: 1,
      });
      assert.deepEqual(await archive.recoverUnarchivedWhatsAppMedia(prisma, undefined, now, root), {
        archived: 0,
        failed: 0,
      });
      assert.equal(downloads, 1);
      const row = await prisma.whatsAppMessage.findUniqueOrThrow({ where: { id: message.id } });
      const attempt = (row.displayPayload as { mediaArchive?: { attempts: number } }).mediaArchive;
      assert.equal(attempt?.attempts, 1);

      downloadFails = false;
      const later = new Date(now.getTime() + 11 * 60_000);
      assert.deepEqual(await archive.recoverUnarchivedWhatsAppMedia(prisma, undefined, later, root), {
        archived: 1,
        failed: 0,
      });
    });

    test("never downloads past retention, too early, or for a suspended channel", async () => {
      const now = new Date();
      await mediaMessage("recover-old", new Date(now.getTime() - store.WHATSAPP_MEDIA_RETENTION_MS - 60_000));
      await mediaMessage("recover-fresh", new Date(now.getTime() - 10_000));
      assert.deepEqual(await archive.recoverUnarchivedWhatsAppMedia(prisma, undefined, now, root), {
        archived: 0,
        failed: 0,
      });
      await mediaMessage("recover-suspended", new Date(now.getTime() - 60 * 60 * 1000));
      await prisma.whatsAppConnection.update({ where: { id: connectionId }, data: { suspendedAt: now } });
      assert.deepEqual(await archive.recoverUnarchivedWhatsAppMedia(prisma, undefined, now, root), {
        archived: 0,
        failed: 0,
      });
      assert.equal(downloads, 0);
    });

    test("cleanup removes a legacy record once its message passes the createdAt deadline", async () => {
      const now = new Date();
      const createdAt = new Date(now.getTime() - store.WHATSAPP_MEDIA_RETENTION_MS - 60_000);
      const written = await store.writeStoredMedia(root, PNG);
      const legacy = store.buildMediaStoreRecord({
        key: written.key,
        sha256: written.sha256,
        bytes: PNG.length,
        ingestedAt: new Date(now.getTime() - 60_000),
        voice: false,
      });
      const message = await mediaMessage("legacy-1", createdAt, { mediaStore: legacy });
      const { runWhatsAppMediaCleanupCycle } = await import("src/modules/whatsapp/whatsapp.media-cleanup");
      const result = await runWhatsAppMediaCleanupCycle(prisma, undefined, now, root);
      assert.equal(result.skipped, false);
      assert.equal(result.expired, 1);
      assert.equal(await store.storedMediaExists(root, written.key), false);
      const row = await prisma.whatsAppMessage.findUniqueOrThrow({ where: { id: message.id } });
      assert.equal(store.readMediaStore(row.displayPayload)?.expired, true);
    });
  });
}
