import { test } from "node:test";
import assert from "node:assert/strict";
import Fastify from "fastify";
import { serializerCompiler, validatorCompiler } from "fastify-type-provider-zod";

/**
 * Exercises the real contracts admin route handler for GET /:id/tars/stream:
 * a transient getIntegrationState failure (initial poll and timer ticks) must
 * not kill the SSE connection, and a later successful read must emit.
 */
test("contract TARS SSE stream survives transient integration-state failures", async () => {
  const contractId = crypto.randomUUID();
  let failReads = true;

  const prismaStub = new Proxy(
    {},
    {
      get(_target, model) {
        return new Proxy(
          {},
          {
            get(_m, method) {
              return async () => {
                if (failReads) throw new Error("transient db read failure");
                if (method === "findMany") return [];
                if (method === "count") return 0;
                if (model === "contract" && method === "findUnique") {
                  return {
                    id: contractId,
                    companyId: 1,
                    contractNumber: "C-1",
                    company: { code: "ELITE", legalNameEn: "Elite", legalNameAr: "" },
                  };
                }
                return null;
              };
            },
          },
        );
      },
    },
  );

  const app = Fastify({ logger: false });
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  app.decorate("prisma", prismaStub);
  app.decorateRequest("setAudit", function setAudit() {});
  const { default: contractsAdminRoutes } = await import(
    "src/modules/contracts/routes/admin/route"
  );
  await app.register(contractsAdminRoutes);
  await app.listen({ port: 0, host: "127.0.0.1" });

  try {
    const { port } = app.server.address() as { port: number };
    const res = await fetch(`http://127.0.0.1:${port}/${contractId}/tars/stream`);
    assert.equal(res.status, 200);
    assert.match(String(res.headers.get("content-type")), /text\/event-stream/);

    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let received = "";
    const readUntil = async (needle: string, timeoutMs: number) => {
      const deadline = Date.now() + timeoutMs;
      while (!received.includes(needle)) {
        assert.ok(Date.now() < deadline, `timed out waiting for ${JSON.stringify(needle)}`);
        const { value, done } = await reader.read();
        assert.equal(done, false, "stream ended before the event arrived");
        received += decoder.decode(value, { stream: true });
      }
    };

    await readUntil(": ping", 3_000);

    // The initial poll fails; the connection must stay open with no event.
    await new Promise((resolve) => setTimeout(resolve, 500));
    assert.equal(received.includes("event: tars.contract"), false);

    // Reads recover; the next timer tick emits the contract event.
    failReads = false;
    await readUntil("event: tars.contract", 6_000);

    await reader.cancel();
  } finally {
    await app.close();
  }
});
