import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { env } from "src/config/env";
import { WhapiClient, WhapiHttpError } from "src/modules/whatsapp/providers/whapi.client";
import { WhapiWhatsAppProvider } from "src/modules/whatsapp/providers/whapi.provider";
import { META_CLOUD_CAPABILITIES, WHAPI_CAPABILITIES } from "src/modules/whatsapp/whatsapp.capabilities";
import { WHATSAPP_MEDIA_MAX_BYTES } from "src/modules/whatsapp/whatsapp.constants";
import { base64RawMaxBytes, whatsappOutboundMediaMaxBytes } from "src/modules/whatsapp/whatsapp.media";

describe("effective outbound media limit", () => {
  it("never exceeds what fits in the provider's base64 payload", () => {
    assert.equal(base64RawMaxBytes(10_000_000), 7_500_000);
    assert.ok(Buffer.alloc(7_500_000).toString("base64").length <= 10_000_000);
    assert.ok(Buffer.alloc(7_500_001).toString("base64").length > 10_000_000);
    const limits = whatsappOutboundMediaMaxBytes(WHAPI_CAPABILITIES);
    for (const kind of ["IMAGE", "DOCUMENT", "AUDIO", "VIDEO"] as const) {
      assert.ok(limits[kind] <= 7_500_000, kind);
      assert.ok(limits[kind] <= env.MAX_UPLOAD_SIZE, kind);
      assert.ok(limits[kind] <= WHATSAPP_MEDIA_MAX_BYTES[kind], kind);
    }
  });

  it("Meta Cloud is bounded by Diamond policy and the upload limit only", () => {
    const limits = whatsappOutboundMediaMaxBytes(META_CLOUD_CAPABILITIES);
    assert.equal(limits.DOCUMENT, Math.min(WHATSAPP_MEDIA_MAX_BYTES.DOCUMENT, env.MAX_UPLOAD_SIZE));
  });
});

function streamOf(chunks: number, chunkBytes: number, onPull: () => void): ReadableStream<Uint8Array> {
  let sent = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      onPull();
      if (sent >= chunks) {
        controller.close();
        return;
      }
      sent += 1;
      controller.enqueue(new Uint8Array(chunkBytes));
    },
  });
}

describe("bounded Whapi binary download", () => {
  it("rejects a declared oversize body without reading it", async () => {
    let pulls = 0;
    const client = new WhapiClient({
      apiUrl: "https://gate.whapi.cloud",
      token: "t",
      fetchImpl: async () =>
        new Response(streamOf(10, 1024, () => (pulls += 1)), {
          status: 200,
          headers: { "content-length": String(10 * 1024) },
        }),
    });
    await assert.rejects(client.getBinary("/media/x", 1000, 4096), (err: unknown) => {
      return err instanceof WhapiHttpError && err.code === "VALIDATION_FAILED";
    });
    assert.ok(pulls <= 1);
  });

  it("stops streaming once an undeclared body passes the bound", async () => {
    let pulls = 0;
    const client = new WhapiClient({
      apiUrl: "https://gate.whapi.cloud",
      token: "t",
      fetchImpl: async () => new Response(streamOf(1000, 1024, () => (pulls += 1)), { status: 200 }),
    });
    await assert.rejects(client.getBinary("/media/x", 1000, 4096), (err: unknown) => {
      return err instanceof WhapiHttpError && err.code === "VALIDATION_FAILED";
    });
    assert.ok(pulls < 20, `read ${pulls} chunks`);
  });

  it("returns a body within the bound and does not read an error body", async () => {
    const ok = new WhapiClient({
      apiUrl: "https://gate.whapi.cloud",
      token: "t",
      fetchImpl: async () => new Response(new Uint8Array(4096), { status: 200, headers: { "content-type": "image/png" } }),
    });
    const got = await ok.getBinary("/media/x", 1000, 4096);
    assert.equal(got.body.length, 4096);
    assert.equal(got.contentType, "image/png");

    const missing = new WhapiClient({
      apiUrl: "https://gate.whapi.cloud",
      token: "t",
      fetchImpl: async () => new Response("not found", { status: 404 }),
    });
    const notFound = await missing.getBinary("/media/x");
    assert.equal(notFound.status, 404);
    assert.equal(notFound.body.length, 0);
  });

  it("provider media download reports an oversize file as a validation failure", async () => {
    const provider = new WhapiWhatsAppProvider("https://gate.whapi.cloud", async () =>
      new Response(new Uint8Array(1), {
        status: 200,
        headers: { "content-length": String(64 * 1024 * 1024) },
      }),
    );
    const result = await provider.downloadMedia("token", "whapi-media:jpeg-b487668896662779cbdb29a3c29c0a9a-804713c25d2b57");
    assert.deepEqual(result, { ok: false, code: "VALIDATION_FAILED" });
  });
});
