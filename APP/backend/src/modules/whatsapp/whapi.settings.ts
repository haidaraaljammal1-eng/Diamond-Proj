import { whapiWebhookSecretHeaderName } from "src/modules/whatsapp/whapi.config";

/** Events the Diamond hook needs. Order is the order written; verification ignores order. */
export const DIAMOND_WHAPI_EVENTS: ReadonlyArray<{ type: string; method: string }> = [
  { type: "messages", method: "post" },
  { type: "messages", method: "patch" },
  { type: "messages", method: "delete" },
  { type: "statuses", method: "post" },
];

/**
 * Whapi support (channel settings overview) says a PATCH that omits these returns them
 * to their defaults (`pdo_sync` true, the others false). The OpenAPI update description
 * says an omitted field is left unchanged. Write the current boolean back either way.
 * Proxy, mobile proxy, and masked secrets are never written.
 */
export const WHAPI_SETTINGS_RESET_WHEN_OMITTED = [
  "pdo_sync",
  "offline_mode",
  "full_history",
  "auto_read_messages",
] as const;

/**
 * `callback_persist` has no documented default that we may assume. The update reference
 * says omitted settings that have a default are reset, and the panel copy lists `true`
 * beside this flag. Write the current boolean back, including false. Never invent true
 * when the provider did not return the field.
 */
export const WHAPI_SETTINGS_PRESERVE_WHEN_PRESENT = ["callback_persist"] as const;

const WEBHOOK_PATH_SEGMENT = "/whatsapp/webhooks/whapi/";

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

/** Values the provider masks on read. Writing one back would replace the real secret. */
export function isMaskedSettingValue(value: unknown): boolean {
  if (typeof value !== "string") return false;
  const v = value.trim();
  if (!v) return false;
  return /\*{3,}|•{3,}|x{6,}/i.test(v) || /^\[?(hidden|masked|redacted)\]?$/i.test(v);
}

function hookUrl(hook: unknown): string {
  return asString(asRecord(hook)?.url) ?? "";
}

/** An older Diamond callback on this same backend (a previous callback key). */
export function isStaleDiamondHook(hook: unknown, webhookUrl: string): boolean {
  const url = hookUrl(hook);
  if (!url || url === webhookUrl) return false;
  try {
    const current = new URL(webhookUrl);
    const other = new URL(url);
    const prefix = current.pathname.slice(0, current.pathname.indexOf(WEBHOOK_PATH_SEGMENT));
    return (
      other.origin === current.origin &&
      other.pathname.startsWith(`${prefix}${WEBHOOK_PATH_SEGMENT}`)
    );
  } catch {
    return false;
  }
}

function headerValue(hook: Record<string, unknown>): string | null {
  const headers = asRecord(hook.headers) ?? {};
  const name = whapiWebhookSecretHeaderName();
  const match = Object.keys(headers).find((key) => key.toLowerCase() === name.toLowerCase());
  return match ? asString(headers[match]) : null;
}

function eventSet(hook: Record<string, unknown>): Set<string> {
  const out = new Set<string>();
  const events = Array.isArray(hook.events) ? hook.events : [];
  for (const raw of events) {
    const row = asRecord(raw);
    const type = asString(row?.type)?.toLowerCase();
    if (!type) continue;
    const method = asString(row?.method)?.toLowerCase() ?? "post";
    out.add(`${type}.${method}`);
  }
  return out;
}

function downloadsDisabled(root: Record<string, unknown>): boolean {
  const autoDownload = asRecord(root.media)?.auto_download;
  return (
    autoDownload === undefined ||
    autoDownload === false ||
    (Array.isArray(autoDownload) && autoDownload.length === 0)
  );
}

export interface DiamondHookVerification {
  ok: boolean;
  /** Exactly one hook has the Diamond URL. */
  hookFound: boolean;
  bodyMode: boolean;
  missingEvents: string[];
  /** Header present. When the provider masks it the value cannot be compared. */
  secretHeaderPresent: boolean;
  /** true / false when readable; null when masked. */
  secretMatches: boolean | null;
  downloadsDisabled: boolean;
}

/** Checks only the hook whose URL is the Diamond callback. Other hooks never count. */
export function verifyDiamondWhapiHook(
  settings: unknown,
  expected: { webhookUrl: string; secret: string },
): DiamondHookVerification {
  const root = asRecord(settings) ?? {};
  const hooks = Array.isArray(root.webhooks) ? root.webhooks : [];
  const matching = hooks.filter((hook) => hookUrl(hook) === expected.webhookUrl);
  const hook = matching.length === 1 ? asRecord(matching[0]) : null;
  const events = hook ? eventSet(hook) : new Set<string>();
  const missingEvents = DIAMOND_WHAPI_EVENTS.map((e) => `${e.type}.${e.method}`).filter(
    (key) => !events.has(key),
  );
  const presented = hook ? headerValue(hook) : null;
  const masked = presented !== null && isMaskedSettingValue(presented);
  const secretMatches = presented === null ? false : masked ? null : presented === expected.secret;
  const result: DiamondHookVerification = {
    ok: false,
    hookFound: hook !== null,
    bodyMode: (asString(hook?.mode) ?? "").toLowerCase() === "body",
    missingEvents,
    secretHeaderPresent: presented !== null,
    secretMatches,
    downloadsDisabled: downloadsDisabled(root),
  };
  result.ok =
    result.hookFound &&
    result.bodyMode &&
    missingEvents.length === 0 &&
    result.secretHeaderPresent &&
    secretMatches !== false &&
    result.downloadsDisabled;
  return result;
}

export type WhapiSettingsPlan =
  | { kind: "noop" }
  | { kind: "patch"; body: Record<string, unknown> }
  | { kind: "unsafe"; reason: string };

/**
 * Read-modify-write plan for `PATCH /settings`. Keeps every unrelated hook as returned,
 * replaces only the Diamond hook (and older Diamond callbacks on this backend), writes back
 * settings that reset when omitted, and refuses to write a masked value back.
 */
export function planDiamondWhapiSettings(
  current: unknown,
  desired: { webhookUrl: string; secret: string },
): WhapiSettingsPlan {
  const root = asRecord(current);
  if (!root) return { kind: "unsafe", reason: "SETTINGS_UNREADABLE" };
  if (root.webhooks !== undefined && !Array.isArray(root.webhooks)) {
    return { kind: "unsafe", reason: "WEBHOOKS_UNREADABLE" };
  }
  const hooks = Array.isArray(root.webhooks) ? root.webhooks : [];
  const ownHooks = hooks.filter(
    (hook) => hookUrl(hook) === desired.webhookUrl || isStaleDiamondHook(hook, desired.webhookUrl),
  );
  const unrelated = hooks.filter((hook) => !ownHooks.includes(hook));
  for (const hook of unrelated) {
    const record = asRecord(hook);
    if (!record) return { kind: "unsafe", reason: "UNRELATED_HOOK_UNREADABLE" };
    const headers = asRecord(record.headers) ?? {};
    if (Object.values(headers).some(isMaskedSettingValue)) {
      return { kind: "unsafe", reason: "UNRELATED_HOOK_MASKED" };
    }
  }

  const verification = verifyDiamondWhapiHook(root, desired);
  const staleCount = ownHooks.filter((hook) => hookUrl(hook) !== desired.webhookUrl).length;
  if (verification.ok && verification.secretMatches === true && staleCount === 0) {
    return { kind: "noop" };
  }

  const previous = asRecord(ownHooks.find((hook) => hookUrl(hook) === desired.webhookUrl));
  const preserved: Record<string, unknown> = {};
  if (previous) {
    for (const [key, value] of Object.entries(previous)) {
      if (key === "url" || key === "mode" || key === "headers" || key === "events") continue;
      preserved[key] = value;
    }
  }
  const diamondHook = {
    ...preserved,
    url: desired.webhookUrl,
    mode: "body",
    headers: { [whapiWebhookSecretHeaderName()]: desired.secret },
    events: DIAMOND_WHAPI_EVENTS.map((event) => ({ ...event })),
  };
  const body: Record<string, unknown> = { webhooks: [diamondHook, ...unrelated] };
  for (const key of [...WHAPI_SETTINGS_RESET_WHEN_OMITTED, ...WHAPI_SETTINGS_PRESERVE_WHEN_PRESENT]) {
    if (typeof root[key] === "boolean") body[key] = root[key];
  }
  if (!downloadsDisabled(root)) {
    const media = asRecord(root.media) ?? {};
    body.media = { ...media, auto_download: [] };
  }
  return { kind: "patch", body };
}
