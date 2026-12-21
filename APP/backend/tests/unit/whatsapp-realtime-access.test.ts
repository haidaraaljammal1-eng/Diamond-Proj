import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { isWhatsAppRealtimeAccessLive } from "src/modules/whatsapp/whatsapp.realtime-access";

type Session = { userId: number; revokedAt: Date | null; expiresAt: Date };
type User = {
  id: number;
  email: string;
  status: string;
  roles: { role: { key: string; isSystem: boolean; permissions: { permission: { key: string } }[] } }[];
};

function role(key: string, permissions: string[], isSystem = false) {
  return { role: { key, isSystem, permissions: permissions.map((p) => ({ permission: { key: p } })) } };
}

function fakePrisma(session: Session | null, user: User | null) {
  return {
    authSession: { findUnique: async () => session },
    user: { findUnique: async () => user },
  } as unknown as Parameters<typeof isWhatsAppRealtimeAccessLive>[0];
}

const future = () => new Date(Date.now() + 60 * 60 * 1000);
const liveSession = (): Session => ({ userId: 7, revokedAt: null, expiresAt: future() });
const staff = (permissions: string[], status = "ACTIVE"): User => ({
  id: 7,
  email: "staff@example.test",
  status,
  roles: [role("office_staff", permissions)],
});
const subscriber = { id: 7, sessionId: "session-1" };
const originalV2 = process.env.FUNCTIONAL_RBAC_V2_ENABLED;

describe("WhatsApp realtime stream access recheck", () => {
  afterEach(() => {
    if (originalV2 === undefined) delete process.env.FUNCTIONAL_RBAC_V2_ENABLED;
    else process.env.FUNCTIONAL_RBAC_V2_ENABLED = originalV2;
  });

  it("keeps the stream for an active session that still holds whatsapp.read", async () => {
    process.env.FUNCTIONAL_RBAC_V2_ENABLED = "false";
    assert.equal(await isWhatsAppRealtimeAccessLive(fakePrisma(liveSession(), staff(["whatsapp.read"])), subscriber), true);
  });

  it("ends the stream after logout, session expiry or a session owned by someone else", async () => {
    process.env.FUNCTIONAL_RBAC_V2_ENABLED = "false";
    const user = staff(["whatsapp.read"]);
    assert.equal(
      await isWhatsAppRealtimeAccessLive(fakePrisma({ ...liveSession(), revokedAt: new Date() }, user), subscriber),
      false,
    );
    assert.equal(
      await isWhatsAppRealtimeAccessLive(fakePrisma({ ...liveSession(), expiresAt: new Date(Date.now() - 1000) }, user), subscriber),
      false,
    );
    assert.equal(await isWhatsAppRealtimeAccessLive(fakePrisma({ ...liveSession(), userId: 8 }, user), subscriber), false);
    assert.equal(await isWhatsAppRealtimeAccessLive(fakePrisma(null, user), subscriber), false);
    assert.equal(await isWhatsAppRealtimeAccessLive(fakePrisma(liveSession(), user), { id: 7 }), false);
  });

  it("ends the stream when the account is suspended or the WhatsApp grant is removed", async () => {
    process.env.FUNCTIONAL_RBAC_V2_ENABLED = "false";
    assert.equal(
      await isWhatsAppRealtimeAccessLive(fakePrisma(liveSession(), staff(["whatsapp.read"], "SUSPENDED")), subscriber),
      false,
    );
    assert.equal(await isWhatsAppRealtimeAccessLive(fakePrisma(liveSession(), staff(["contracts.read"])), subscriber), false);
    assert.equal(await isWhatsAppRealtimeAccessLive(fakePrisma(liveSession(), null), subscriber), false);
  });

  it("applies the functional WhatsApp grant when RBAC V2 is on", async () => {
    process.env.FUNCTIONAL_RBAC_V2_ENABLED = "true";
    assert.equal(
      await isWhatsAppRealtimeAccessLive(fakePrisma(liveSession(), staff(["diamond.fn.whatsapp.full"])), subscriber),
      true,
    );
    assert.equal(await isWhatsAppRealtimeAccessLive(fakePrisma(liveSession(), staff(["whatsapp.read"])), subscriber), false);
    const admin: User = { ...staff([]), roles: [role("system_admin", [], true)] };
    assert.equal(await isWhatsAppRealtimeAccessLive(fakePrisma(liveSession(), admin), subscriber), true);
  });
});
