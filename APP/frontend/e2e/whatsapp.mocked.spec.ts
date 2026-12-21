import { expect, test, type Page, type Route } from "@playwright/test";

/**
 * Mocked WhatsApp inbox coverage. Staff login still uses the local app shell,
 * but every WhatsApp HTTP/SSE call is fulfilled in the browser. No Whapi,
 * UltraMsg, or Meta request leaves the test process.
 */

const CONVO_A = "11111111-1111-4111-8111-111111111111";
const CONVO_B = "22222222-2222-4222-8222-222222222222";
const MSG_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const MSG_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const MSG_EDIT = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const MSG_REVOKED = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

type SendMode = "accepted" | "failed" | "unknown";

const WHAPI_CAPABILITIES = {
  provider: "WHAPI",
  supportsQrAuthentication: true,
  supportsDirectOutboundMedia: true,
  recipientAddressing: "PROVIDER_CHAT_ID",
  supportsEmbeddedSignup: false,
  supportsFreeText: true,
  supportsTemplates: false,
  requiresCustomerServiceWindow: false,
  supportsImage: true,
  supportsDocument: true,
  supportsAudio: true,
  supportsVideo: true,
  supportsProviderReadReceipt: true,
  supportsWebhookReceived: true,
  supportsWebhookCreate: true,
  supportsWebhookAck: true,
};

function json(route: Route, data: unknown, meta?: unknown) {
  return route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify(meta === undefined ? { data } : { data, meta }),
  });
}

function conversation(id: string, title: string, preview: string) {
  return {
    id,
    kind: "DIRECT",
    customerWaId: id === CONVO_A ? "971500000001" : "971500000002",
    customerDisplayName: title,
    displayTitle: title,
    hasAvatar: false,
    lastMessagePreview: preview,
    lastMessageType: "TEXT",
    lastMessageAt: "2026-12-21T12:00:00.000Z",
    unreadCount: 0,
    lastInboundAt: "2026-12-21T12:00:00.000Z",
    customerLinked: false,
    connection: { displayPhoneNumber: "971500000000", verifiedName: "Diamond Office" },
  };
}

function detail(id: string, title: string, preview: string, suspended: boolean) {
  return {
    ...conversation(id, title, preview),
    lastReadAt: "2026-12-21T12:00:00.000Z",
    createdAt: "2026-12-21T10:00:00.000Z",
    customerLink: { linked: false, customer: null, linkedAt: null },
    messagingEligibility: {
      canSendText: !suspended,
      canSendMedia: !suspended,
      canSendTemplate: false,
      reason: suspended ? "CONNECTION_SUSPENDED" : "READY",
      windowExpiresAt: null,
    },
  };
}

function message(
  id: string,
  text: string,
  extras: Record<string, unknown> = {},
) {
  return {
    id,
    direction: "INBOUND",
    messageType: "TEXT",
    textBody: text,
    caption: null,
    mediaFilename: null,
    mediaMimeType: null,
    mediaSizeBytes: null,
    hasProtectedMedia: false,
    templateName: null,
    templateLanguage: null,
    templatePreview: null,
    location: null,
    contacts: null,
    reaction: null,
    interactive: null,
    providerOccurredAt: "2026-12-21T12:00:00.000Z",
    receivedAt: "2026-12-21T12:00:00.000Z",
    providerStatus: null,
    sendState: null,
    ...extras,
  };
}

async function login(page: Page, locale: "ar" | "en") {
  await page.goto(`/${locale}/login`, { waitUntil: "domcontentloaded", timeout: 60_000 });
  if (!page.url().includes("/login")) return;
  await page.getByLabel(/البريد|email/i).fill("admin@diamond.test");
  await page.getByLabel(/كلمة المرور|password/i).fill("Diamond123!");
  await page.getByRole("button", { name: /دخول|login|sign in/i }).click();
  await page.waitForURL((url) => !url.pathname.includes("/login"), { timeout: 90_000 });
}

async function mockWhatsApp(page: Page, options: { suspended?: boolean; sendMode?: SendMode } = {}) {
  const suspended = options.suspended === true;
  const sendMode = options.sendMode ?? "accepted";
  await page.route(/\/whatsapp(\/|$)/, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace(/^.*\/whatsapp/, "/whatsapp");
    const method = request.method();

    if (path === "/whatsapp/realtime") {
      return route.fulfill({
        status: 200,
        headers: {
          "content-type": "text/event-stream",
          "cache-control": "no-cache",
        },
        body: ": connected\n\n",
      });
    }

    if (path === "/whatsapp/connection" && method === "GET") {
      return json(route, {
        status: "LINKED",
        provider: "WHAPI",
        displayPhoneNumber: "971500000000",
        verifiedName: "Diamond Office",
        businessAccountName: null,
        connectedAt: "2026-12-21T09:00:00.000Z",
        connectedBy: { id: 1, name: "Admin" },
        lastValidatedAt: "2026-12-21T09:00:00.000Z",
        webhookStatus: "ACTIVE",
        lastWebhookAt: "2026-12-21T11:00:00.000Z",
        webhookVerifiedAt: "2026-12-21T09:05:00.000Z",
        webhookDelivery: "RECEIVING",
        providerSessionStatus: "AUTHENTICATED",
        suspended,
        suspendedAt: suspended ? "2026-12-21T11:30:00.000Z" : null,
        suspendedReason: suspended ? "REPLACEMENT_INCOMPLETE" : null,
        capabilities: WHAPI_CAPABILITIES,
        mediaUploadMaxBytes: {
          IMAGE: 5_000_000,
          DOCUMENT: 10_000_000,
          AUDIO: 5_000_000,
          VIDEO: 10_000_000,
        },
      });
    }

    if (path === "/whatsapp/conversations" && method === "GET") {
      return json(
        route,
        [
          conversation(CONVO_A, "Alpha Customer", "Hello from Alpha"),
          conversation(CONVO_B, "Beta Customer", "Hello from Beta"),
        ],
        { page: 1, pageSize: 20, total: 2, totalPages: 1 },
      );
    }

    const detailMatch = path.match(/^\/whatsapp\/conversations\/([^/]+)$/);
    if (detailMatch && method === "GET") {
      const id = detailMatch[1]!;
      return json(
        route,
        id === CONVO_B
          ? detail(CONVO_B, "Beta Customer", "Hello from Beta", suspended)
          : detail(CONVO_A, "Alpha Customer", "Hello from Alpha", suspended),
      );
    }

    const messagesMatch = path.match(/^\/whatsapp\/conversations\/([^/]+)\/messages$/);
    if (messagesMatch && method === "GET") {
      const id = messagesMatch[1]!;
      const rows =
        id === CONVO_B
          ? [message(MSG_B, "Hello from Beta")]
          : [
              message(MSG_REVOKED, "gone", { revoked: true, textBody: null }),
              message(MSG_EDIT, "Edited hello", { edited: true }),
              message(MSG_A, "Hello from Alpha"),
            ];
      return json(route, rows, { page: 1, pageSize: 20, total: rows.length, totalPages: 1 });
    }

    if (messagesMatch && method === "POST") {
      const id = messagesMatch[1]!;
      const payload = request.postDataJSON() as { text?: string };
      if (sendMode === "failed") {
        return route.fulfill({
          status: 422,
          contentType: "application/json",
          body: JSON.stringify({
            error: { code: "WHATSAPP_SEND_FAILED", message: "Send failed" },
          }),
        });
      }
      const sendState = sendMode === "unknown" ? "UNKNOWN" : "ACCEPTED";
      const outbound = message("eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee", payload.text ?? "", {
        direction: "OUTBOUND",
        sendState,
        providerStatus: null,
      });
      return json(route, {
        message: outbound,
        conversation: conversation(
          id,
          id === CONVO_B ? "Beta Customer" : "Alpha Customer",
          payload.text ?? "",
        ),
      });
    }

    if (path.endsWith("/read") && method === "POST") {
      const id = path.split("/")[3]!;
      return json(
        route,
        id === CONVO_B
          ? detail(CONVO_B, "Beta Customer", "Hello from Beta", suspended)
          : detail(CONVO_A, "Alpha Customer", "Hello from Alpha", suspended),
      );
    }

    if (path.includes("/customer-match")) {
      return json(route, { state: "NO_SAFE_MATCH", customer: null });
    }
    if (path.includes("/customer-context")) {
      return json(route, { linked: false, customer: null, contracts: null });
    }
    if (path === "/whatsapp/templates") {
      return json(route, []);
    }

    return json(route, null);
  });
}

test.describe("WhatsApp mocked inbox", () => {
  test.use({
    launchOptions: {
      args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"],
    },
  });

  test("shows live realtime, drafts, edits, and conversation isolation", async ({ page }) => {
    await mockWhatsApp(page);
    await login(page, "ar");
    await page.goto("/ar/whatsapp", { waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("whatsapp-screen")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("whatsapp-realtime-status")).toHaveAttribute("data-status", "live");
    await expect(page.getByTestId("whatsapp-realtime-status")).toContainText("مباشر");

    await page.getByTestId("whatsapp-conversation-row").filter({ hasText: "Alpha Customer" }).click();
    await expect(page.getByTestId("whatsapp-message-revoked")).toBeVisible();
    await expect(page.getByText("Edited hello")).toBeVisible();
    await page.getByLabel(/رسالة|message/i).fill("مسودة ألفا");
    await page.getByTestId("whatsapp-conversation-row").filter({ hasText: "Beta Customer" }).click();
    await expect(page.getByLabel(/رسالة|message/i)).toHaveValue("");
    await page.getByLabel(/رسالة|message/i).fill("Beta draft");
    await page.getByTestId("whatsapp-conversation-row").filter({ hasText: "Alpha Customer" }).click();
    await expect(page.getByLabel(/رسالة|message/i)).toHaveValue("مسودة ألفا");
  });

  test("keeps the draft after a confirmed failure and warns on unknown send", async ({ page }) => {
    await mockWhatsApp(page, { sendMode: "failed" });
    await login(page, "en");
    await page.goto("/en/whatsapp", { waitUntil: "domcontentloaded" });
    await page.getByTestId("whatsapp-conversation-row").filter({ hasText: "Alpha Customer" }).click();
    await page.getByLabel(/message/i).fill("Keep this draft");
    await page.getByRole("button", { name: /send/i }).click();
    await expect(page.getByLabel(/message/i)).toHaveValue("Keep this draft");

    await page.unroute(/\/whatsapp(\/|$)/);
    await mockWhatsApp(page, { sendMode: "unknown" });
    await page.getByRole("button", { name: /send/i }).click();
    await expect(page.getByTestId("whatsapp-send-outcome")).toBeVisible();
  });

  test("shows the suspended banner and disables sending", async ({ page }) => {
    await mockWhatsApp(page, { suspended: true });
    await login(page, "en");
    await page.goto("/en/whatsapp", { waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("whatsapp-connection-banner")).toHaveAttribute("data-kind", "suspended");
    await page.getByTestId("whatsapp-conversation-row").filter({ hasText: "Alpha Customer" }).click();
    await expect(page.getByLabel(/message/i)).toBeDisabled();
  });

  test("isolates attachments and cancels a mocked voice recording", async ({ page, context }) => {
    await context.grantPermissions(["microphone"]);
    await mockWhatsApp(page);
    await login(page, "en");
    await page.goto("/en/whatsapp", { waitUntil: "domcontentloaded" });
    await page.getByTestId("whatsapp-conversation-row").filter({ hasText: "Alpha Customer" }).click();
    await page.getByTestId("whatsapp-attach").click();
    const fileChooserPromise = page.waitForEvent("filechooser");
    await page.getByTestId("whatsapp-attach-menu").getByRole("button").first().click();
    const chooser = await fileChooserPromise;
    await chooser.setFiles({
      name: "alpha.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("alpha-attachment"),
    });
    await expect(page.getByTestId("whatsapp-selected-file")).toContainText("alpha.txt");
    await page.getByTestId("whatsapp-conversation-row").filter({ hasText: "Beta Customer" }).click();
    await expect(page.getByTestId("whatsapp-selected-file")).toHaveCount(0);

    await page.getByTestId("whatsapp-conversation-row").filter({ hasText: "Alpha Customer" }).click();
    await page.getByTestId("whatsapp-record").click();
    await expect(page.getByTestId("whatsapp-recording")).toBeVisible();
    await page.getByRole("button", { name: /cancel/i }).click();
    await expect(page.getByTestId("whatsapp-recording")).toHaveCount(0);
    await page.getByTestId("whatsapp-conversation-row").filter({ hasText: "Beta Customer" }).click();
    await expect(page.getByTestId("whatsapp-recording")).toHaveCount(0);
  });

  for (const viewport of [
    { name: "360", width: 360, height: 740 },
    { name: "390", width: 390, height: 844 },
    { name: "768", width: 768, height: 1024 },
    { name: "desktop", width: 1440, height: 900 },
  ]) {
    test(`renders Arabic and English layouts at ${viewport.name}`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await mockWhatsApp(page);
      await login(page, "ar");
      await page.goto("/ar/whatsapp", { waitUntil: "domcontentloaded" });
      await expect(page.getByTestId("whatsapp-screen")).toBeVisible();
      await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
      await page.goto("/en/whatsapp", { waitUntil: "domcontentloaded" });
      await expect(page.getByTestId("whatsapp-screen")).toBeVisible();
      await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
    });
  }
});
