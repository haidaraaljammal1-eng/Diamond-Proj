# WhatsApp Backend — Final (Phases 1–10) + provider adapters

Diamond WhatsApp is **manual staff communication only**. No AI, chatbot, auto-reply, campaigns, bulk/broadcast, scheduled send, automatic Customer create/update, or fake Meta/UltraMsg/Whapi success.

## Active provider (this deployment)

- **Shared-office production path:** `WHATSAPP_PROVIDER=WHAPI` for the single ELITE/UNIQUE office number.
- UltraMsg remains a supported adapter: `ULTRAMSG_INSTANCE_ID`, `ULTRAMSG_API_URL`, server-only `ULTRAMSG_TOKEN`.
- Whapi token: server-only `WHAPI_TOKEN`. Never in frontend, OpenAPI, docs, logs, AuditLog, or DTOs.
- Tokens never appear in frontend, OpenAPI, docs, logs, AuditLog, or DTOs. There is no `NEXT_PUBLIC_ULTRAMSG_TOKEN` or `NEXT_PUBLIC_WHAPI_TOKEN`.

The Inbox, conversations, messages, unread, SSE/outbox, customer link, and permissions stay provider-agnostic. Provider adapters own connection, send, webhook, and composer-eligibility.

Meta Cloud API code remains in-tree (`MetaCloudWhatsAppProvider`) for future reuse. It is not the active runtime when `WHATSAPP_PROVIDER` is `WHAPI` or `ULTRAMSG`.

### Provider capabilities (UltraMsg V1)

`supportsQrAuthentication=true`, `supportsEmbeddedSignup=false`, `supportsFreeText=true`, `supportsTemplates=false`, `requiresCustomerServiceWindow=false`, image/document/audio/video=true, provider read receipt exists but Diamond does **not** auto-call `/chats/read`. Frontend derives UI from `connection.capabilities`, not scattered `if provider === ULTRAMSG`.

### Session status

UltraMsg `initialize|qr|retrying|loading|authenticated|disconnected|standby` maps to Diamond `INITIALIZING|QR_REQUIRED|RETRYING|LOADING|AUTHENTICATED|DISCONNECTED|STANDBY|UNKNOWN`. Only **AUTHENTICATED** is send-ready. Diamond never relies on UltraMsg’s “queue while unauthorized” behavior: if the session is not authenticated, `/messages/*` is not called (`WHATSAPP_PROVIDER_NOT_AUTHENTICATED` / `WHATSAPP_QR_REQUIRED`).

### Connection

Additive columns only: `providerInstanceId`, `providerApiUrl`, `providerSessionStatus`, `providerSessionCheckedAt`, `webhookCallbackCiphertext`. Token stays in encrypted `credentialCiphertext`. Meta `wabaId` / `phoneNumberId` remain nullable for historical rows.

| Method | Path | Purpose |
| --- | --- | --- |
| `POST` | `/whatsapp/connection/bootstrap` | Server-side UltraMsg env bootstrap (`whatsapp.manage_connection`). Validates `/instance/status` + `/instance/me`, encrypts token, retires previous active connection without delete. |
| `GET` | `/whatsapp/connection/qr` | Sanitized QR for Manage WhatsApp. `whatsapp.manage_connection` only. Never logged or stored in localStorage. Empty when already authenticated. Does **not** call `/instance/clear`. |
| `POST` | `/whatsapp/connection/webhook/activate` | Provider-aware. UltraMsg: GET settings → preserve `sendDelay`/`sendDelayMax` → set webhook fields only → verify. Requires public `PUBLIC_BACKEND_URL` (https, not localhost) **and** `ULTRAMSG_CONFIGURE_WEBHOOK=true`. |

### UltraMsg webhook

`POST /whatsapp/webhooks/ultramsg/:callbackKey` — public, no JWT, **not** Meta HMAC. Compensating controls: high-entropy callback key (path), constant-time compare, instanceId match, JSON size limit, rate limit, schema validation, hash/event-key idempotency. **This is not provider HMAC authentication.**

Events: `message_received` → inbound Conversation/Message; `message_create` → reconcile outbound `providerMessageId` (no duplicate bubble); `message_ack` → monotonic SENT/DELIVERED/READ (`pending` safe, `server`→SENT, `device`→DELIVERED, `read`/`played`→READ). Groups (`@g.us`) persist `IGNORED` (`ULTRAMSG_GROUP_NOT_SUPPORTED`) and never appear in Inbox. 1:1 identity is exact `number@c.us` (`providerChatId`); match digits strip only `@c.us`. No Customer auto-create/link.

### Outbound

Text: `POST /messages/chat` form `to`+`body` (max 4096). Recipient from persisted `providerChatId`. Media: `/messages/image|document|audio|video` with **base64** (no public unauthenticated file URL). Limits: image/audio 16MB, video 32MB, document 30MB, caption 1024, filename 255, intersected with Diamond `MAX_UPLOAD_SIZE`. HTTP 200 ≠ SENT (`ACCEPTED` only). No POST retry. UNKNOWN has no auto-resend.

Optional `/chats` history import is **not** implemented (schema not live-verified). Diamond PostgreSQL remains Inbox source of truth.

### Live gates

- Webhook mutate: only if `PUBLIC_BACKEND_URL` is public HTTPS **and** `ULTRAMSG_CONFIGURE_WEBHOOK=true`.
- Live outbound: only if `ULTRAMSG_TEST_RECIPIENT` is set. Never pick a recipient from existing chats.
- Destructive UltraMsg APIs (`/instance/clear`, logout, restart, chat/message delete) are forbidden in application code.

### Whapi provider (WHAPI-1 / WHAPI-2)

Third provider enum value: `WHAPI`. Select with `WHATSAPP_PROVIDER=WHAPI` and server-only `WHAPI_TOKEN` (Bearer to `https://gate.whapi.cloud`). Optional `WHAPI_CHANNEL_ID`, `WHAPI_WEBHOOK_SECRET`, `WHAPI_WEBHOOK_CALLBACK_KEY`. Webhook: `POST /whatsapp/webhooks/whapi/:callbackKey` with header `X-Diamond-Whapi-Secret`. Subscription covers `messages.post`, `messages.patch`, `messages.delete`, and `statuses.post`. Official payloads `messages_updates`, `messages_removed`, and `messages_removed_all` are parsed. Outbound PDF uses `POST /messages/document` with base64 data URI. Invoice routing uses capability `supportsDirectOutboundMedia` (not QR auth). Outbound recipient addressing uses `recipientAddressing` (`WA_ID` vs `PROVIDER_CHAT_ID`) via `resolveProviderRecipient()` — independent of media transport. Connection readiness uses `isWhatsAppConnectionOperational()` plus durable `suspendedAt`. Staff mark-read calls best-effort `markProviderMessageRead` only when `supportsProviderReadReceipt` (Whapi only; UltraMsg advertises false). Settings writes read current provider settings first and preserve unrelated webhook registrations. Meta and UltraMsg remain unchanged.

Historical Meta phases remain documented below. The active adapter is selected by `WHATSAPP_PROVIDER`.

- **Phase 1:** secure office connection (credentials / WABA / phone).
- **Phase 2:** secure Meta webhook ingress (verify, signature, route, idempotent store).
- **Phase 3:** Conversation + Message domain, office unread, sanitized Inbox read APIs.
- **Phase 4:** staff Inbox UI at `/[locale]/whatsapp` (`whatsapp.read`). See `DOCU/05-pages/whatsapp.md`.
- **Phase 5:** manual staff TEXT send inside an existing conversation (`whatsapp.send`). Recipient is server-derived. 24-hour customer service window is enforced server-side.
- **Phase 6:** authenticated SSE Inbox notifications (`GET /whatsapp/realtime`, `whatsapp.read`). SSE is not the source of truth.
- **Final:** approved templates, authenticated media proxy + outbound media, Embedded Signup / webhook activate UI contract, optional explicit Customer link.

**LIVE META VERIFICATION is deferred** (no usable Meta Developer account). Domain/UI/tests are ready. Runtime without Meta config fails closed (`WhatsAppUnconfiguredProvider`). Test doubles live under `tests/` only.

Dedicated module: `APP/backend/src/modules/whatsapp/`. Independent of Contracts, Vehicles, Finance, Maintenance, GPS, and Road Liabilities.

## Phase 1 — secure connection

`LINKED` means: provider authorization validated, WABA validated, phone number validated, credential stored encrypted (`enc:v1:` AES-256-GCM). It does **not** mean webhook active or messaging ready.

One current office connection (V1): partial unique index + `whatsapp_connection` advisory lock. Replacing A with B retires A (`DISCONNECTED`, credential wiped) only after B is fully validated.

Mutations: `whatsapp.manage_connection`. `GET /whatsapp/connection` is sanitized status for Inbox banners and accepts `whatsapp.read` **or** `whatsapp.manage_connection`.

| Method | Path | Purpose |
| --- | --- | --- |
| `POST` | `/whatsapp/connection/attempts` | Start attempt + frontend-safe bootstrap |
| `POST` | `/whatsapp/connection/attempts/:id/authorize` | Server-side code exchange |
| `POST` | `/whatsapp/connection/attempts/:id/select` | Promote validated WABA/phone |
| `GET` | `/whatsapp/connection` | Sanitized status (`webhookStatus`, `lastWebhookAt`). Readable with `whatsapp.read` or `whatsapp.manage_connection` |
| `POST` | `/whatsapp/connection/disconnect` | Local disconnect (no Meta phone deletion) |

Never returned, logged, audited, or documented as examples: access token, `META_APP_SECRET`, verify token, ciphertext.

Runtime: configured Meta provider, or `WhatsAppUnconfiguredProvider` (`WHATSAPP_PROVIDER_NOT_CONFIGURED`). Test doubles are in-memory injection only; production refuses injection.

## Phase 2 — secure webhook ingress

Public provider callbacks (no Diamond JWT). Security is provider-specific.

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/whatsapp/webhooks/meta` | Meta `hub.mode` / `hub.verify_token` / `hub.challenge`. Success returns **plain text** challenge. Fail closed `403`. |
| `POST` | `/whatsapp/webhooks/meta` | Signed events. Raw-body HMAC. |

### Verify token

`META_WHATSAPP_WEBHOOK_VERIFY_TOKEN` is server-only. Not in the database, frontend, OpenAPI examples, responses, or logs (request URLs redact `hub.verify_token`). Empty token never matches.

### Raw-body signature

`X-Hub-Signature-256: sha256=<hex>` is HMAC-SHA256 of the **exact raw request bytes** with `META_APP_SECRET`, compared in constant time.

Do not `JSON.stringify` a parsed body and HMAC that reconstruction. Missing / malformed / invalid signatures return `403` with **no database write**.

### Persistence

`WhatsAppWebhookEvent` is the durable receipt (not AuditLog, not a Message table). One sanitized JSON payload per event. Secrets in unexpected keys are redacted. Customer text may exist on the event row for replay; it is not logged at INFO and is not written to AuditLog (`request.setAudit({ skip: true })`).

Idempotency: unique `providerEventKey` (`wamid:{id}` for messages, `wamid:{id}:status:{status}` for statuses). Concurrent duplicates use unique constraint / `skipDuplicates` and return HTTP 200.

### Routing

Route on server-validated `entry.id` (WABA) **and** `value.metadata.phone_number_id` against a **current** connection (`LINKED` / `LINKING` / `REAUTH_REQUIRED` / `ERROR`). Not display phone, not customer `wa_id`, not client input.

Unknown WABA/phone: persist `IGNORED` + `WHATSAPP_WEBHOOK_CONNECTION_NOT_FOUND`, HTTP **200** (do not retry). Never attach to another account. Replaced connection B receives B events; historical rows keep their original `connectionId`. A `DISCONNECTED` row is not revived.

### Normalization (Phase 2 only)

Supported: `MESSAGE_RECEIVED` (text body extracted; other types store `messageType` only) and `MESSAGE_STATUS`. Preserve exact `wa_id`. Parse Meta unix-second timestamps into `occurredAt`; `receivedAt` is server time. Malformed timestamps → `occurredAt` null, no crash.

No Customer / Contract / Vehicle / Finance side effects. No media download. No auto-reply.

### Readiness

`webhookStatus`: `NOT_CONFIGURED | PENDING | ACTIVE | ERROR` — distinct from `LINKED`. `lastWebhookAt` updates on a successfully routed ingest. `ACTIVE` here means Diamond received a signed, routed webhook; it is not messaging-ready.

### WABA subscription adapter

`subscribeWaba()` / `getWebhookSubscriptionStatus()` exist on `WhatsAppProvider` (`POST|GET /{waba-id}/subscribed_apps`). **Not called automatically** from select or webhook receipt. Unconfigured → `WHATSAPP_PROVIDER_NOT_CONFIGURED`. No fake subscription success.

## Environment

Optional: `META_APP_ID`, `META_APP_SECRET`, `META_GRAPH_API_VERSION` (default `v25.0`), `META_WHATSAPP_CONFIG_ID`, `META_WHATSAPP_WEBHOOK_VERIFY_TOKEN`.

Live Meta Developer verification is deferred (no usable account in this environment). Tests use isolated secrets and signed fixtures.

## Phase 3 — Conversation + Message

Provider webhook ingestion stays provider-facing. Conversation/Message is Diamond-facing. Routes do not write messages from raw Meta JSON; `WhatsAppWebhookService` calls `materializeInboundMessage()` with normalized fields.

### Identity

Conversation uniqueness: `(connectionId, customerWaId)`. Exact Meta `wa_id` is stored as-is (no `+`, no country-code guessing, no Diamond Customer id). The same customer on two office connections is two conversations. Replacing connection A with B does **not** migrate A’s threads. Historical rows stay on the original `WhatsAppConnection`. A `DISCONNECTED` connection is not used for new webhook routing (Phase 2 current-status rule); existing conversations remain readable with `whatsapp.read`.

### WhatsAppMessage

Normalized business row only. Provider JSON stays on `WhatsAppWebhookEvent`. No media binaries, no Meta media download. Direction `INBOUND` / `OUTBOUND` (outbound exists for later send; Phase 3 creates inbound rows only). Inbound `providerStatus` is null — incoming messages are never labeled `SENT`. Status webhooks may update **existing OUTBOUND** rows; missing `providerMessageId` is kept on the event and is not invented as an outbound message.

Idempotency: unique `(connectionId, providerMessageId)` plus `createMany({ skipDuplicates: true })`. Duplicate `wamid` does not insert a second row, does not increment unread, and does not move `lastMessage*`. Concurrent duplicate ingest is serialized with advisory lock `whatsapp_conversation` + unique constraint.

Chronology uses `providerOccurredAt`, then `createdAt`, then stable `id`. Late older messages are stored; they do not replace `lastMessageId` / `lastMessageAt` / `lastMessagePreview` / `lastInboundAt`. Undated incoming never replaces a dated last message.

Preview: TEXT truncated (160 chars, no HTML). Non-text preview is `null`; `lastMessageType` carries the type for the frontend to localize later.

Customer display name: latest non-empty provider profile name. Null/empty does not erase a useful name. This is not a Diamond Customer name authority.

### Unread (office-level)

`unreadCount` is **Diamond staff unread**, not Meta delivery or customer read. Each newly inserted inbound message increments by 1 exactly once. V1 is office-level (not per-user). `lastReadAt` / `lastReadByUserId` record who last marked the thread read internally.

`POST /whatsapp/conversations/:id/read` (`whatsapp.read`) sets `unreadCount = 0`. It does **not** call Meta and does **not** send a WhatsApp read receipt.

### Read APIs

Permission: `whatsapp.read` (catalog + `system_admin` seed). Verify via `/auth/me`. Not a role-name check. `whatsapp.send` is a separate Phase 5 permission and is not implied by read.

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/whatsapp/conversations` | Paginated list (`page` / `pageSize`). `search` on `customerWaId`, `customerDisplayName`, `lastMessagePreview`. `unread=true` → `unreadCount > 0`. |
| `GET` | `/whatsapp/conversations/:id` | Detail + connection display phone / verified name + optional explicit Customer link (PII only if Customer ACL allows). |
| `GET` | `/whatsapp/conversations/:id/messages` | Newest first (`providerOccurredAt` desc, `createdAt` desc, `id` desc), then older pages. |
| `POST` | `/whatsapp/conversations/:id/read` | Internal mark-read. |

Unknown id → safe 404. Responses never include access tokens, ciphertext, verify token, `META_APP_SECRET`, or raw webhook payload.

### Processing state

Supported `MESSAGE_RECEIVED` on a current connection is marked `PROCESSED` only after conversation + message persistence commits (same transaction). Materialization failure leaves the event `FAILED` (`WHATSAPP_INBOUND_MATERIALIZATION_FAILED`) for retry. Retry is idempotent.

### Privacy / retention

Do not log customer message bodies at INFO. Audit `WHATSAPP_CONVERSATION_READ` stores conversation id only. Message retention/deletion is a deployment/business decision; Phase 3 does not auto-delete history. No fake production/dev chat seed.

### Not in Phase 3

Inbox UI, composer, AI/chatbot/auto-reply, campaigns, Customer auto-link, media download, and any Contract / Vehicle / Finance / Maintenance / GPS side effects. Manual outbound send is Phase 5.

## Phase 5 — manual outbound TEXT send

Staff types one text message in an existing `WhatsAppConversation`. Diamond validates permission and eligibility, creates one outbound `WhatsAppMessage`, then calls Meta **once** through `WhatsAppProvider.sendTextMessage()`. No AI, auto-reply, bulk, templates, media, scheduled send, or new-chat initiation.

### Official provider boundary

`POST /{phone-number-id}/messages` (Cloud API text contract). Bearer token is the decrypted connection credential. Body uses `messaging_product: whatsapp`, `recipient_type: individual`, `to` = `conversation.customerWaId`, `type: text`. HTTP **retries are disabled** for this POST. GET/inspect calls may keep existing read retries.

Client body is `{ text }` only. Route id is the conversation. Backend derives recipient (`customerWaId`), connection (`connectionId`), `phoneNumberId`, and credential. Extra fields such as `to` / `wa_id` are rejected.

Text: trim ends only (preserve line breaks, Unicode, Arabic, English, emoji). Empty/whitespace-only rejected. Maximum **4096** characters (official Cloud API text cap).

### Permission

`whatsapp.send` is catalog-seeded and distinct from `whatsapp.read` and `whatsapp.manage_connection`. Verify via `/auth/me`. The send route uses `sensitiveMutationRateLimit()`.

### Eligibility (server authority)

Every send re-checks: authenticated user, `whatsapp.send`, conversation exists, current office connection is this conversation’s connection, status `LINKED`, `webhookStatus = ACTIVE`, credential decrypts, provider configured, 24-hour window open, valid text.

Window: `expiresAt = lastInboundAt + 24 absolute hours`. Open only while `now < expiresAt`. Equal-to-boundary is **closed**. `lastInboundAt` is the latest valid inbound `providerOccurredAt`. Missing/undated inbound does **not** open the window (`CUSTOMER_SERVICE_WINDOW_UNKNOWN`). Closed window does **not** call Meta for free-form text/media (`WHATSAPP_CUSTOMER_SERVICE_WINDOW_CLOSED`). Approved templates may still send when the connection is ready.

Historical conversations on a retired/disconnected connection stay readable and are not sendable (`WHATSAPP_CONVERSATION_CONNECTION_INACTIVE`). Unconfigured Meta → `WHATSAPP_PROVIDER_NOT_CONFIGURED` (no fake `wamid`, no simulation fallback). Inactive webhook → `WHATSAPP_WEBHOOK_NOT_ACTIVE`.

Detail read projection includes:

```
messagingEligibility: { canSendText, canSendMedia, canSendTemplate, reason, windowExpiresAt }
```

Reasons: `READY | NO_ACTIVE_CONNECTION | CONNECTION_INACTIVE | WEBHOOK_NOT_ACTIVE | CUSTOMER_SERVICE_WINDOW_CLOSED | CUSTOMER_SERVICE_WINDOW_UNKNOWN | PROVIDER_NOT_CONFIGURED`.

### Send flow

1. Transaction A: validate, advisory lock, reserve idempotency, create OUTBOUND TEXT `PENDING` (`sentByUserId` from auth, `providerOccurredAt` null, `providerMessageId` null), update conversation summary (`lastMessage*` / `lastOutboundAt`), **do not** increment `unreadCount`. Commit.
2. One provider POST.
3. Transaction B: `ACCEPTED` + persist `providerMessageId`, or `FAILED` / `UNKNOWN`. Then reconcile any `MESSAGE_STATUS` events that arrived before the wamid was saved.

`sendState` (`PENDING | ACCEPTED | FAILED | UNKNOWN`) is Diamond’s provider-request outcome. `providerStatus` remains webhook-owned (`SENT | DELIVERED | READ | FAILED`). HTTP 200 + wamid means **ACCEPTED**, not SENT.

Definite provider rejection keeps the local row (`FAILED`). Ambiguous timeout/network after the request may have been sent → `UNKNOWN`. **No automatic retry** (duplicate customer messages).

### Idempotency

Required `Idempotency-Key` (8–128 chars). Bound to actor + conversation + normalized text fingerprint on `WhatsAppOutboundAttempt`. Same key + same payload returns the existing attempt and does **not** call Meta again. Same key + different payload → `IDEMPOTENCY_KEY_REUSED`. Concurrent duplicates: unique `(actorUserId, idempotencyKeyHash)` + conversation advisory lock → one provider call.

### Webhook status

`MESSAGE_STATUS` updates **OUTBOUND** rows only, by `(connectionId, providerMessageId)`. Monotonic: SENT → DELIVERED → READ. No READ→DELIVERED or DELIVERED→SENT regression. FAILED does not overwrite DELIVERED/READ. Unknown wamid stays on the webhook event (no invented outbound row). Internal mark-read still does **not** send Meta read receipts.

### Audit / logs

`WHATSAPP_MESSAGE_SEND_ATTEMPTED | ACCEPTED | FAILED` store actor, conversation id, message id, connection id, send state. **Not** message text, tokens, or raw Meta bodies. INFO logs follow the same rule. Provider errors are mapped to domain reasons; raw JSON is not returned.

### API

| Method | Path | Purpose |
| --- | --- | --- |
| `POST` | `/whatsapp/conversations/:id/messages` | Manual TEXT send (`whatsapp.send`, `Idempotency-Key`) |

Live Meta send verification is **deferred** (no usable Developer account). Automated tests use an in-memory provider double under `tests/` only. Runtime without Meta config fails closed.

### Not in Phase 5

Templates, media send, bulk/campaigns, scheduled send, auto-reply, new-chat initiation, Meta read receipts, Customer auto-link, and any Contract / Vehicle / Finance / Maintenance / GPS / Stripe / TARS side effects. Realtime SSE is Phase 6.

## Phase 6 — authenticated SSE notifications

SSE is a **notification transport only**. Source of truth remains the database and existing WhatsApp REST APIs. No business operation depends on an SSE client being connected. Inbox load, conversation open, send, and manual Refresh work if the stream is down.

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/whatsapp/realtime` | Long-lived SSE (`whatsapp.read`). `Content-Type: text/event-stream`. `Cache-Control: no-cache, no-store`. `Connection: keep-alive`. `X-Accel-Buffering: no`. Compression disabled on this route. |

### Auth

Same Diamond JWT as other admin APIs: `Authorization: Bearer`. **Never** `?token=`. Native `EventSource` is not used because it cannot send that header. Losing `whatsapp.read` / session ends the stream.

### Post-commit publishing

Domain services write a `DomainOutboxEvent` (`eventType` `whatsapp.*`, ids only) **inside** the same Prisma transaction as the conversation/message/connection change. After `withTransaction` resolves, `WhatsAppRealtimePublisher` fans out in-process. A rolled-back transaction writes no outbox row and publishes nothing. Duplicate Meta webhooks that insert no new message do not emit `whatsapp.message.received`.

### Multi-instance

API replicas exist in this codebase. An in-memory hub alone would miss events when the webhook hits instance A and the SSE client is on B. V1 therefore:

1. Durably writes WhatsApp rows to the existing `DomainOutboxEvent` table (not a second archive).
2. Each listening API process polls new `whatsapp.*` outbox ids (~1s) and publishes locally (deduped by event id).
3. On connect, optional `Last-Event-ID` replays ids inside a **15-minute** retention window, then purge.

This is **not** Redis. Documented limitation: replay is bounded; clients must REST-reconcile after reconnect if they were disconnected longer than retention. Complaint outbox workers ignore `whatsapp.*` types.

`SINGLE_INSTANCE_REALTIME_ONLY` is **not** claimed. Shared DB poller is the cross-instance path. REST remains the recovery path.

### Heartbeat / proxies

Comment heartbeat `: ping` every 15s. Reverse proxies must not buffer this route (`X-Accel-Buffering: no`, `compress: false`). Do not apply a short HTTP timeout to the stream. Subscriber cap: 40 connections per process.

### Event vocabulary (identifiers only)

| Event | When |
| --- | --- |
| `whatsapp.conversation.created` | New conversation row committed |
| `whatsapp.conversation.read` | Office unread went to 0 (not a Meta read receipt) |
| `whatsapp.message.received` | New inbound message row |
| `whatsapp.message.outbound_created` | New outbound row (other staff tabs) |
| `whatsapp.message.send_state_changed` | `PENDING` → `ACCEPTED` / `FAILED` / `UNKNOWN` |
| `whatsapp.message.provider_status_changed` | Webhook `SENT` / `DELIVERED` / `READ` / `FAILED` after a real status change |
| `whatsapp.connection.updated` | Connection or webhook status actually changed |

Envelope: `eventId`, `type`, optional `conversationId` / `messageId` / `connectionId`, `occurredAt`, optional `sendState` / `providerStatus`. **Never** message body, Meta tokens, ciphertext, verify token, app secret, authorization code, or raw webhook JSON.

### Tests without live Meta

Phase 6 is covered by signed webhook fixtures, DB commits, and authenticated SSE fetch clients. A live Meta Developer account is not required.

## Deployment notes (SSE)

- Disable response buffering for `/whatsapp/realtime` (nginx `X-Accel-Buffering: no` is already set; also `proxy_buffering off` if a proxy ignores that header).
- Idle timeouts should exceed the 15s heartbeat.
- Do not gzip this route (already `compress: false`).

## Final — templates, media, Embedded Signup, Customer link

Still one conversation, one staff action, one message. No campaigns.

### Templates (`whatsapp.send`)

`GET /whatsapp/templates` lists Diamond DTOs for the **active** WABA (server-selected). `sendable` is computed on the backend (V1: `APPROVED` + TEXT header/body, no dynamic URL buttons). `POST /whatsapp/conversations/:id/template-messages` body: `{ name, language, headerParameters?, bodyParameters? }`. Recipient is `conversation.customerWaId`. Same outbound idempotency / `ACCEPTED ≠ SENT` / webhook status as text.

### Media

Authenticated on-demand proxy: `GET /whatsapp/messages/:id/media` (`whatsapp.read`). Diamond does **not** archive inbound binaries into Attachment storage. Provider media IDs expire → `WHATSAPP_MEDIA_UNAVAILABLE`. No Meta URL or Bearer token is returned to the browser.

Outbound V1: IMAGE / DOCUMENT / AUDIO / VIDEO via `POST /whatsapp/conversations/:id/media-messages` (multipart, open 24h window only). Official Cloud API size limits and `MAX_UPLOAD_SIZE` (stricter wins). Caption for image/video/document only (max 1024). Same idempotency / UNKNOWN / no auto-retry rules.

### Embedded Signup / webhook activate (`whatsapp.manage_connection`)

Existing attempt / authorize / select / disconnect remain. `POST /whatsapp/connection/webhook/activate` calls `subscribeWaba` then `getWebhookSubscriptionStatus`. `webhookStatus` is `ACTIVE` only after provider confirmation. Failed setup is `ERROR`, never a fake ACTIVE. No phone registration, PIN, or Meta deletion.

Public client values (App ID, Embedded Signup config id) come from the attempt bootstrap. `META_APP_SECRET` stays server-only.

### Customer matching (`whatsapp.read` / `whatsapp.link_customer`)

`GET /whatsapp/conversations/:id/customer-match` is read-only. Match is exact digit equality after existing `normalizePhone`. No country-code guessing. States: `NO_MATCH` / `NO_SAFE_MATCH` / `ONE_MATCH` / `AMBIGUOUS`. Never auto-link, never create/update Customer.

`POST` / `DELETE /whatsapp/conversations/:id/customer-link` require `whatsapp.link_customer`. Customer ACL (`customers.read` + branch visibility) is not bypassed. Audit `WHATSAPP_CUSTOMER_LINKED` / `WHATSAPP_CUSTOMER_UNLINKED` stores ids only. Realtime: `whatsapp.conversation.updated`.

`GET /whatsapp/conversations/:id/customer-context` is read-only for linked conversations. Customer fields need `customers.read` + branch visibility. Contract summary needs `contracts.read` and returns at most one active blocking rental (`PAID` / `ACTIVE` / `RETOUT`) or, when none, the latest contract. Company code/name come from `Contract.companyId` (ELITE / UNIQUE isolation follows normal contract visibility).

### Live Meta still deferred

Unverified live Graph calls are not claimed. Automated tests use `tests/helpers/fake-whatsapp-provider.ts`.

## Whapi message integrity (P0)

Whapi `messages[]` and `statuses[]` are applied element by element. Each element has its own `providerEventKey`, so a retry does not insert a second row. Distinct statuses and distinct edits keep distinct keys. The public Whapi webhook uses `whatsappWebhookRateLimit` (3,000 requests per minute on that route only). It does not use the login limiter. A failed batch item is stored as `FAILED` and the response stays 500 so the provider retries that payload. Finished rows are not run again.

A Mobile/Web echo attaches only when exactly one pending Diamond send has the same text inside 15 minutes. Several identical texts stay unmatched, and Diamond stores the echo as its own outbound row. Status webhooks that arrive first stay on `WhatsAppWebhookEvent` and are applied when the outbound row exists. `READ` does not move backward to `DELIVERED` or `SENT`.

Conversation order uses provider time, then `createdAt`, then id. A status, read receipt, edit, deletion, or older message does not move `lastMessageAt`. Unread increases for a new inbound row ahead of the conversation head whose provider time is within 15 minutes of receipt. Older history does not increase it. Edits update `textBody`. Deletions keep the row, clear the visible body, and set `revoked`. Both flags live in `displayPayload.whapi` (`editedAt`, `revokedAt`). No new table.

SSE replays at most 100 events. A larger gap or an expired cursor sends `whatsapp.realtime.resync`. That frame is not treated as a copy of a business event, and the open thread is merged with the server page. Groups stay excluded until the group stage. Shared media files are described under Whapi media and voice (P2).

Unread still ignores an inbound whose provider time is more than 15 minutes before receipt, including a genuine delayed message. That exclusion stays until final acceptance changes it.

## Whapi channel replacement (P1)

One office Whapi channel. ELITE and UNIQUE share it. `POST /whatsapp/connection/whapi` (`whatsapp.manage_connection`) accepts the API token and channel id. The token and a generated webhook secret are encrypted in the existing connection columns (`credentialCiphertext`, `webhookCallbackCiphertext`). The secret is not a new column: version 2 of that ciphertext is JSON `{v, callbackKey, webhookSecret}`; older rows remain a raw callback key and still accept `WHAPI_WEBHOOK_SECRET`.

The route checks Whapi health and channel identity, suspends the current Whapi session, registers `messages` post and `statuses` post, then commits the new row. Health `channel_id` is the Whapi channel id. `user.id` is the WhatsApp account and is not compared as the channel id when `channel_id` is present. A different channel id disconnects the previous row and clears its token. Conversations stay on their original connection and leave the active inbox. A failed webhook registration does not restore sending on the previous channel. Same-channel save updates that row in place. Successful connect may enqueue a **QUEUED** P3-A history run (`WHATSAPP_HISTORY_SYNC_ENQUEUE_ON_CONNECT`); execution stays off until `WHATSAPP_HISTORY_SYNC_AUTO_EXECUTE=true` or staff **Sync history** in Manage WhatsApp.

`PUBLIC_BACKEND_URL` and the Whapi API host stay deployment settings. Channel token, channel id, callback key, and webhook secret come from the active connection after this setup. Inbound events must match that connection's callback and channel id. A send re-reads the active credential immediately before the provider call and does not leave on a suspended or replaced channel.

## Whapi media and voice (P2)

Inbound Whapi files carry a media id on the object named by the message type (`image`, `video`, `document`, `audio`, `voice`, `sticker`). Diamond stores that id on `providerMediaId` and downloads the bytes with `GET /media/{id}`. The browser never receives the token, the id, or a filesystem path. Voice notes use `POST /messages/voice` and must be OGG/Opus. An OGG recording is sent as-is. A browser WebM/Opus or MP4/AAC recording is converted by a short-lived `ffmpeg` child process (`WHATSAPP_FFMPEG_PATH`, or `ffmpeg` on PATH). That process is required on any deployment that accepts those recordings. It is not a resident service: at most two conversions run, two more may wait, each is limited to 20 seconds and the audio size cap, and its temp files are removed when it exits. Text, webhooks, and the inbox do not wait on it. Stickers are WebP via `POST /messages/sticker`.

Message text and metadata stay on `WhatsAppMessage`. The bytes live under `WHATSAPP_MEDIA_ROOT` (default `<repo>/var/whatsapp-media`, outside `APP/backend/src`) with a random relative key. `displayPayload.mediaStore` records the key, sha256, size, `ingestedAt`, and `expiresAt` (168 hours after the message row `createdAt`). A later or retried archive does not move that deadline. `cleanupExpiredWhatsAppMedia` deletes the file after that time and sets `expired` without deleting the message. An expired file is not downloaded again. A repeated webhook does not write a second file when the first file is already stored. `runWhatsAppMediaCleanupCycle` drains bounded batches with a session advisory lock. When `SCHEDULER_ENABLED=true`, the background scheduler runs that cycle on its poll interval (alongside other cycles, including GPS when enabled). When `SCHEDULER_ENABLED=false`, `whatsapp-media-cleanup` plugin runs the same cycle on API startup and every `WHATSAPP_MEDIA_CLEANUP_INTERVAL_MS` (default 24h) without starting GPS or the full scheduler. Toggle with `WHATSAPP_MEDIA_CLEANUP_ENABLED`.

## Whapi history sync (P3-A)

Read-only Whapi `GET /chats` and `GET /messages/list/{ChatID}` backfill **1:1** chats for the active `connectionId` only. Groups stay excluded. Imports use `(connectionId, providerMessageId)` idempotency, skip unread and per-message SSE, store media metadata without bulk download, and finish with one `whatsapp.realtime.resync`. State lives in `whatsapp_history_sync_runs` with resumable offsets. Routes: `GET/POST /whatsapp/connection/history-sync` (`whatsapp.manage_connection` to start/cancel). Does not change channel settings, webhooks, or `FullHistory`.

On API listen, `whatsapp-history-sync` plugin reconciles runs: inactive connections → `CANCELLED`; when `WHATSAPP_HISTORY_SYNC_AUTO_EXECUTE=false`, interrupted `RUNNING` → `QUEUED` with `WHATSAPP_HISTORY_SYNC_INTERRUPTED` (no Whapi calls). Channel replacement cancels active runs on the disconnected connection. Retriable Whapi `429`/`5xx` use bounded backoff per run. Batch work uses a **session advisory lock** per run id (cross-process) plus an in-process guard.

**P3-B incremental:** `mode` `FULL` | `INCREMENTAL` on start; per-chat checkpoints in `whatsapp_connection_chat_sync_checkpoints`; incremental uses `desc` list + overlap window and skips already-seen messages. Whapi `400` on `messages/list` is classified (unsupported chat vs auth vs explicit invalid request when the body says so) and recorded in `skippedChats` with `completedWithSkips` when any chat is skipped. `WHATSAPP_HISTORY_SYNC_AUTO_INCREMENTAL_ON_CONNECT` (default false) enqueues incremental when checkpoints exist. Staff **Sync history** defaults to `FULL` when no checkpoints exist, otherwise `INCREMENTAL` (`suggestedSyncMode` on status). Admin may force `FULL` with confirmation.

**P3-C contacts:** Read-only Whapi `GET /contacts` (paginated) and lazy `GET /contacts/{id}/profile-picture` per conversation. Metadata in `whatsapp_contact_profiles` + `whatsapp_contact_sync_states`, scoped by `connectionId`. Display title priority: linked Customer name → stored `customerDisplayName` → Whapi contact name (never overwrites linked customers or with empty values). `@lid` stays opaque unless `providerChatId` matches. No auto Customer create/link. Contact sync runs in bounded batches after a completed history import. `GET /whatsapp/conversations/:id/avatar` proxies Whapi with a short in-memory cache (no VPS disk store). Inbox list/detail expose `displayTitle` and `hasAvatar`.

**P3-C contact refresh:** Post-history contact sync remains automatic. Staff may also call `POST /whatsapp/connection/contact-sync/start` (`whatsapp.manage_connection`) to queue the same bounded Whapi contact worker without a history run. Duplicate in-process workers are suppressed per `connectionId`; display-name updates emit `whatsapp.conversation.updated` for inbox reconcile.

**P3-D groups:** `WhatsAppConversation.kind` is `DIRECT` (default) or `GROUP`. Group identity uses the full Whapi `@g.us` id as `customerWaId` / `providerChatId` (never normalized to a phone). History sync adds a `GROUPS` phase (`GET /groups` → queue → `GET /messages/list/{groupId}`) with the same checkpoints, locks, dedupe, and SSE historical suppression as P3-A/B. Live Whapi webhooks ingest group messages with participant attribution in `displayPayload.group`. `GET /whatsapp/conversations/:id/group` returns sanitized participant display names only. Customer match/link/context and template send are blocked for `GROUP`. Outbound text/media uses provider chat id; optional `replyToMessageId` maps to Whapi `quoted`. Group icons are lazy via existing avatar route when `whatsapp_group_profiles.hasIcon` is true.

Each staff browser can opt in to save new inbound files into a folder chosen on that device. The folder handle stays in IndexedDB and is never sent to the API. iPhone and browsers without directory access keep the manual Download action. Saving runs only while the WhatsApp page is open. The 15-minute unread exclusion from P0 is unchanged.

## Shared office inbox and historical channels

ELITE and UNIQUE share one WhatsApp number, one office connection, and one inbox. Conversation list, messages, media, and SSE stay office-wide for staff with `whatsapp.read`. Customer PII still uses `customers.read` plus branch visibility. Customer-context contract summaries require that same visible customer; `contracts.read` alone does not reveal rentals for a hidden customer. Once the customer is visible, both companies' bounded rental summaries may appear.

The conversation list shows only current connection statuses. A staff member with `whatsapp.read` may still open a historical conversation by UUID after a channel replacement. Message history and protected media stay readable. Avatar fetch stays blocked for `DISCONNECTED` connections because replacement wipes the previous credential. Sending is allowed only on the current LINKED, unsuspended, operational connection.

Functional RBAC V2 maps the WhatsApp page to `diamond.fn.whatsapp.full`, which grants the four legacy WhatsApp keys together. Legacy roles keep the granular keys. `GET /whatsapp/connection` remains readable with `whatsapp.read` or `whatsapp.manage_connection` in the legacy schema.

## Durable suspension, webhooks, send recovery, media

Local administrative suspension is stored on `whatsapp_connections.suspendedAt` and is independent of provider health. Health refresh cannot clear it. Failed replacement leaves the previous channel suspended and unable to send. Resume is explicit: `POST /whatsapp/connection/whapi/resume` (`whatsapp.manage_connection`) re-verifies provider identity, channel identity, and webhook configuration.

Whapi settings writes read current settings first, keep unrelated webhook registrations, and verify only the exact Diamond callback. Subscription includes `messages.post`, `messages.patch`, `messages.delete`, and `statuses.post`. Official `messages_updates` / `messages_removed` payloads are parsed. `messages_removed_all` is recorded as `WHATSAPP_WEBHOOK_CHAT_CLEARED_RETAINED` and never deletes Diamond archives, customers, invoices, or documents.

Outbound success requires a provider message id and `sent !== false`. HTTP 200 alone is not SENT. Stale PENDING attempts are recovered without blind resend. UNKNOWN stays visible and is not retried automatically. Text idempotency fingerprints include `replyToMessageId`.

Effective upload limits are the minimum of application, provider, encoding, and request caps. Downloads are bounded before full buffering. Local WhatsApp media expires 168 hours after the message row `createdAt`. A late or retried archive does not move that deadline and does not restore a file that already expired. Interrupted archives recover in bounded cycles.

`POST /whatsapp/connection/bootstrap` with `WHATSAPP_PROVIDER=WHAPI` uses the same office configuration as `POST /whatsapp/connection/whapi`: connection lease, identity check, durable suspension before replacement, and webhook read-back. A failed bootstrap leaves the previous channel suspended. A first connection is created only after that verification. Whapi settings writes preserve `callback_persist` when the provider returned a boolean, including `false`, and do not set it when it was absent. `pdo_sync`, `offline_mode`, `full_history`, and `auto_read_messages` are written back because Whapi resets those when a PATCH omits them.

Customer-context contract summaries use `contractListCompanyWhere`, the same company predicate as `GET /contracts`. There is no separate company ACL. A reader who can see the linked customer and holds `contracts.read` sees the same companies the contracts list would return for that customer. A hidden customer still yields no rental summary.

Migration `20261221090000_whatsapp_connection_suspension` adds `webhookVerifiedAt`, `suspendedAt`, `suspendedReason`, and `suspendedByUserId`.
