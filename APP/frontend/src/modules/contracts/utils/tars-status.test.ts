import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import type { ContractTarsStateDto, TarsOperationStatus } from "../types/tars.types.ts";
import {
  TARS_OPERATION_ORDER,
  buildTarsSummary,
  getTarsConnectionPresentation,
  getTarsSectionView,
  getTarsStatusPresentation,
} from "./tars-status.ts";

const MESSAGES_DIR = path.join(import.meta.dirname, "../../../../messages");

function readMessages(locale: "ar" | "en"): Record<string, never> {
  return JSON.parse(
    readFileSync(path.join(MESSAGES_DIR, `${locale}.json`), "utf8"),
  ) as Record<string, never>;
}

function tarsMessages(locale: "ar" | "en"): Record<string, never> {
  const messages = readMessages(locale) as unknown as {
    Contracts: { tars: Record<string, never> };
  };
  return messages.Contracts.tars;
}

const UNIQUE = {
  id: 1,
  code: "UNIQUE",
  displayName: "UNIQUE",
  accentColor: "#C9A15C",
};
const ELITE = {
  id: 2,
  code: "ELITE",
  displayName: "ELITE",
  accentColor: "#3E5C76",
};

function stateWith(
  overrides: Partial<ContractTarsStateDto> = {},
  status: TarsOperationStatus = "NOT_STARTED",
): ContractTarsStateDto {
  return {
    configured: false,
    company: UNIQUE,
    externalContractId: null,
    externalRentalDid: null,
    lastSuccessfulSyncAt: null,
    operations: {
      createRental: status,
      updateRental: status,
      returnRental: status,
      settleRental: status,
      registerContract: status,
      contractAcceptance: status,
      handover: status,
      returnDocumentation: status,
      completeContract: status,
    },
    ...overrides,
  };
}

describe("TARS operation order", () => {
  it("lists official capabilities first, then legacy keys", () => {
    assert.deepEqual(TARS_OPERATION_ORDER.slice(0, 4), [
      "createRental",
      "updateRental",
      "returnRental",
      "settleRental",
    ]);
    assert.equal(TARS_OPERATION_ORDER.length, 9);
  });
});

describe("getTarsConnectionPresentation", () => {
  it("shows an unconfigured provider as neutral, not as a failure", () => {
    assert.deepEqual(getTarsConnectionPresentation(false), {
      translationKey: "notConnected",
      tone: "neutral",
    });
  });

  it("shows a configured provider as connected", () => {
    assert.deepEqual(getTarsConnectionPresentation(true), {
      translationKey: "connected",
      tone: "ok",
    });
  });
});

describe("getTarsStatusPresentation", () => {
  it("maps NOT_STARTED to a neutral marker", () => {
    assert.deepEqual(getTarsStatusPresentation("NOT_STARTED"), {
      status: "NOT_STARTED",
      tone: "neutral",
      syncing: false,
    });
  });

  it("maps PENDING to the warm amber marker", () => {
    assert.deepEqual(getTarsStatusPresentation("PENDING"), {
      status: "PENDING",
      tone: "warn",
      syncing: false,
    });
  });

  it("maps PROCESSING to the gold marker with the subtle sync animation", () => {
    assert.deepEqual(getTarsStatusPresentation("PROCESSING"), {
      status: "PROCESSING",
      tone: "gold",
      syncing: true,
    });
  });

  it("maps SUCCEEDED to the positive marker", () => {
    assert.deepEqual(getTarsStatusPresentation("SUCCEEDED"), {
      status: "SUCCEEDED",
      tone: "ok",
      syncing: false,
    });
  });

  it("maps FAILED to the soft red marker", () => {
    assert.deepEqual(getTarsStatusPresentation("FAILED"), {
      status: "FAILED",
      tone: "bad",
      syncing: false,
    });
  });

  it("falls back to NOT_STARTED for an unknown or missing status", () => {
    assert.equal(getTarsStatusPresentation(undefined).status, "NOT_STARTED");
    assert.equal(getTarsStatusPresentation("SOMETHING_NEW").status, "NOT_STARTED");
  });
});

describe("buildTarsSummary", () => {
  it("renders the unconfigured contract as nine NOT_STARTED rows", () => {
    const summary = buildTarsSummary(stateWith());

    assert.equal(summary.configured, false);
    assert.equal(summary.connection.translationKey, "notConnected");
    assert.equal(summary.rows.length, 9);
    assert.ok(summary.rows.every((row) => row.presentation.status === "NOT_STARTED"));
    assert.equal(summary.externalContractId, null);
    assert.equal(summary.lastSuccessfulSyncAt, null);
  });

  it("keeps each operation on its own status", () => {
    const summary = buildTarsSummary(
      stateWith({
        configured: true,
        operations: {
          createRental: "PENDING_PROVIDER",
          updateRental: "SUBMITTING",
          returnRental: "NOT_STARTED",
          settleRental: "NOT_STARTED",
          registerContract: "SUCCEEDED",
          contractAcceptance: "PROCESSING",
          handover: "PENDING",
          returnDocumentation: "FAILED",
          completeContract: "NOT_STARTED",
        },
      }),
    );

    assert.deepEqual(
      summary.rows.map((row) => [row.key, row.presentation.status]),
      [
        ["createRental", "PENDING_PROVIDER"],
        ["updateRental", "SUBMITTING"],
        ["returnRental", "NOT_STARTED"],
        ["settleRental", "NOT_STARTED"],
        ["registerContract", "SUCCEEDED"],
        ["contractAcceptance", "PROCESSING"],
        ["handover", "PENDING"],
        ["returnDocumentation", "FAILED"],
        ["completeContract", "NOT_STARTED"],
      ],
    );
    assert.equal(summary.connection.translationKey, "connected");
  });

  it("exposes the external TARS reference and last successful sync when present", () => {
    const summary = buildTarsSummary(
      stateWith({
        configured: true,
        externalContractId: "TARS-2026-000411",
        lastSuccessfulSyncAt: "2026-09-09T09:30:00.000Z",
      }),
    );

    assert.equal(summary.externalContractId, "TARS-2026-000411");
    assert.equal(summary.lastSuccessfulSyncAt, "2026-09-09T09:30:00.000Z");
    assert.ok(!Number.isNaN(new Date(summary.lastSuccessfulSyncAt!).getTime()));
  });
});

describe("getTarsSectionView", () => {
  it("shows the skeleton while the projection is still loading", () => {
    assert.deepEqual(getTarsSectionView("loading", null), { kind: "loading" });
    assert.deepEqual(getTarsSectionView("idle", null), { kind: "loading" });
  });

  it("contains a failed integration read inside the TARS section", () => {
    // The Contract Drawer keeps rendering: this view is the whole blast radius.
    assert.deepEqual(getTarsSectionView("error", null), { kind: "error" });
  });

  it("renders the summary once the projection arrives", () => {
    const view = getTarsSectionView("ready", stateWith());
    assert.equal(view.kind, "ready");
  });
});

describe("TARS translations", () => {
  const REQUIRED_STATUSES: TarsOperationStatus[] = [
    "NOT_STARTED",
    "PENDING",
    "PROCESSING",
    "SUBMITTING",
    "PENDING_PROVIDER",
    "SUCCEEDED",
    "FAILED",
  ];

  for (const locale of ["ar", "en"] as const) {
    it(`${locale}.json covers every TARS label`, () => {
      const tars = tarsMessages(locale) as unknown as {
        title: string;
        connected: string;
        notConnected: string;
        notConnectedHint: string;
        reference: string;
        lastSync: string;
        error: string;
        operation: Record<string, string>;
        status: Record<string, string>;
        inline: Record<string, string>;
        retry: string;
        evidenceLink: string;
        renterOtpTitle: string;
        rentalDid: string;
      };

      for (const key of [
        "title",
        "connected",
        "notConnected",
        "notConnectedHint",
        "reference",
        "lastSync",
        "error",
      ] as const) {
        assert.equal(typeof tars[key], "string", `${locale}: missing ${key}`);
        assert.ok(tars[key].length > 0, `${locale}: empty ${key}`);
      }

      for (const key of TARS_OPERATION_ORDER)
        assert.ok(tars.operation[key], `${locale}: missing operation.${key}`);
      for (const status of REQUIRED_STATUSES)
        assert.ok(tars.status[status], `${locale}: missing status.${status}`);
      for (const key of ["createRental", "updateRental", "returnRental", "settleRental"] as const)
        assert.ok(tars.inline[key], `${locale}: missing inline.${key}`);
      for (const key of ["retry", "evidenceLink", "renterOtpTitle", "rentalDid"] as const)
        assert.ok(tars[key], `${locale}: missing ${key}`);
    });
  }

  it("uses the approved Arabic wording", () => {
    const tars = tarsMessages("ar") as unknown as {
      title: string;
      notConnected: string;
      notConnectedHint: string;
      operation: Record<string, string>;
      status: Record<string, string>;
    };

    assert.equal(tars.title, "حالة الربط مع TARS");
    assert.equal(tars.notConnected, "غير متصل حالياً");
    assert.equal(tars.notConnectedHint, "سيتم تفعيل المزامنة عند ربط واجهة TARS الرسمية.");
    assert.equal(tars.operation.createRental, "إنشاء إيجار");
    assert.equal(tars.operation.handover, "تسليم المركبة (قديم)");
    assert.equal(tars.status.PROCESSING, "جارٍ المزامنة");
    assert.equal(tars.status.FAILED, "فشل الربط");
  });

  it("uses the approved English wording", () => {
    const tars = tarsMessages("en") as unknown as {
      title: string;
      notConnected: string;
      notConnectedHint: string;
      operation: Record<string, string>;
      status: Record<string, string>;
    };

    assert.equal(tars.title, "TARS Integration Status");
    assert.equal(tars.notConnected, "Not Connected");
    assert.equal(
      tars.notConnectedHint,
      "Synchronization will be enabled once the official TARS API is configured.",
    );
    assert.equal(tars.operation.createRental, "Create Rental");
    assert.equal(tars.operation.returnDocumentation, "Vehicle Return (legacy)");
    assert.equal(tars.status.PROCESSING, "Syncing");
    assert.equal(tars.status.SUCCEEDED, "Synced");
  });
});

describe("TARS UI staff surface (P7)", () => {
  const COMPONENTS_DIR = path.join(
    import.meta.dirname,
    "../components/contract-tars",
  );

  function stripComments(source: string): string {
    return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  }

  it("keeps inline workflow indicators read-only", () => {
    const inline = stripComments(
      readFileSync(path.join(COMPONENTS_DIR, "contract-tars-inline-status.tsx"), "utf8"),
    );
    assert.ok(!/<button/i.test(inline));
    assert.ok(!/onClick/.test(inline));
  });

  it("exposes staff retry / OTP / evidence only through the contracts API module", () => {
    const api = readFileSync(
      path.join(import.meta.dirname, "../api/tars.api.ts"),
      "utf8",
    );
    assert.ok(api.includes("retryContractTarsOperation"));
    assert.ok(api.includes("verifyContractTarsRenterOtp"));
    assert.ok(api.includes("openContractTarsStream"));
  });
});

/**
 * UNIQUE TARS and ELITE TARS are two separate integrations. The UI must say
 * which one a Contract routes to, and that answer comes from the TARS
 * projection (`Contract.company`), never from the Vehicle.
 */
describe("TARS routing company", () => {
  const COMPONENTS_DIR = path.join(
    import.meta.dirname,
    "../components/contract-tars",
  );

  it("carries UNIQUE through to the section view", () => {
    const view = getTarsSectionView("ready", stateWith({ company: UNIQUE }));
    assert.equal(view.kind, "ready");
    if (view.kind !== "ready") return;
    assert.equal(view.summary.company?.code, "UNIQUE");
    assert.equal(view.summary.company?.displayName, "UNIQUE");
    assert.equal(view.summary.company?.accentColor, "#C9A15C");
  });

  it("carries ELITE through to the section view", () => {
    const view = getTarsSectionView("ready", stateWith({ company: ELITE }));
    assert.equal(view.kind, "ready");
    if (view.kind !== "ready") return;
    assert.equal(view.summary.company?.code, "ELITE");
    assert.equal(view.summary.company?.accentColor, "#3E5C76");
  });

  it("keeps the company separate from the connection state", () => {
    const unconfigured = buildTarsSummary(
      stateWith({ company: ELITE, configured: false }),
    );
    assert.equal(unconfigured.company?.code, "ELITE");
    assert.equal(unconfigured.connection.translationKey, "notConnected");
    assert.equal(unconfigured.configured, false);
  });

  it("survives a projection that carries no company at all", () => {
    const legacy = stateWith();
    delete (legacy as Partial<ContractTarsStateDto>).company;
    const view = getTarsSectionView("ready", legacy);
    assert.equal(view.kind, "ready");
    if (view.kind !== "ready") return;
    // A stale payload drops the marker; it never takes the section down.
    assert.equal(view.summary.company, null);
    assert.equal(view.summary.rows.length, 9);
  });

  it("renders the company through the shared CompanyIdentity, not a TARS badge", () => {
    const source = readFileSync(
      path.join(COMPONENTS_DIR, "contract-tars-status.tsx"),
      "utf8",
    );
    assert.ok(source.includes("CompanyIdentity"));
    assert.ok(source.includes("view.summary.company"));
    // The company must not be read from a Vehicle anywhere in the TARS UI.
    assert.equal(/vehicle/i.test(stripTarsComments(source)), false);
  });

  it("gates staff actions behind permissions in the section component", () => {
    const source = stripTarsComments(
      readFileSync(path.join(COMPONENTS_DIR, "contract-tars-status.tsx"), "utf8"),
    );
    assert.ok(source.includes("usePermissions"));
    assert.ok(source.includes("canOperate"));
    assert.ok(source.includes("canManage"));
  });
});

function stripTarsComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
}
