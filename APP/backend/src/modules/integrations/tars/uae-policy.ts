// No reviewed portal profile is compiled into this candidate. This set cannot
// be populated by local configuration or a worker health report.
// Close Contract is bound to RETURN_RENTAL (Car-In data). SETTLE_RENTAL is not a
// second portal close. reviewedProfiles stays empty, so LIVE mutations stay denied.
const reviewedProfiles: readonly string[] = [];
const READ_ONLY_KINDS = ["LOGIN", "EGRESS_CHECK", "LOOKUP_AGREEMENT"] as const;
type LiveGrant = {
  company: number;
  device: string;
  profileHash: string;
  origin: string;
  expires: number;
  operations: readonly string[];
  allowDeclaration: boolean;
  purpose?: "READ_ONLY_ACCEPTANCE" | "MUTATION_ACCEPTANCE";
};
export function liveCapability(
  mode: string,
  request: { company: number; portal: string; device: string; kind: string; origin: string },
  grant?: LiveGrant,
) {
  if (
    !grant ||
    !["LIVE_READ_ONLY", "LIVE"].includes(mode) ||
    request.portal !== "TARS" ||
    request.company !== grant.company ||
    request.device !== grant.device ||
    request.origin !== grant.origin ||
    !grant.origin.startsWith("https://") ||
    !Number.isFinite(grant.expires) ||
    Date.now() >= grant.expires
  )
    return false;
  if (mode === "LIVE_READ_ONLY") {
    return (
      grant.purpose === "READ_ONLY_ACCEPTANCE" &&
      (READ_ONLY_KINDS as readonly string[]).includes(request.kind) &&
      grant.operations.includes(request.kind)
    );
  }
  if (grant.purpose === "READ_ONLY_ACCEPTANCE") return false;
  if (!reviewedProfiles.includes(grant.profileHash) || !grant.operations.includes(request.kind))
    return false;
  if (["PULL_FINES", "LOOKUP_AGREEMENT"].includes(request.kind)) return true;
  return (
    mode === "LIVE" &&
    ["CREATE_RENTAL", "UPDATE_RENTAL", "RETURN_RENTAL", "SETTLE_RENTAL", "CANCEL_RENTAL"].includes(
      request.kind,
    ) &&
    (request.kind !== "CREATE_RENTAL" || grant.allowDeclaration)
  );
}
type Match = { company: number; agreement: string; did: string; receipt: string; active: boolean };
export function reconcileAgreement(company: number, agreement: string, matches: Match[]) {
  const row = matches[0];
  if (
    !agreement.trim() ||
    matches.length !== 1 ||
    !row ||
    row.company !== company ||
    row.agreement !== agreement ||
    !row.active ||
    !row.did.trim() ||
    !row.receipt.trim()
  )
    return { status: "UNKNOWN_OUTCOME" } as const;
  if (row.did === agreement) return { status: "UNKNOWN_OUTCOME" } as const;
  return { status: "CONFIRMED", did: row.did, receipt: row.receipt } as const;
}

/** Post-close check. A still-active TARS row is not a completed Close Contract. */
export function reconcileClosure(
  company: number,
  agreement: string,
  plate: string,
  matches: Array<Match & { plate?: string }>,
) {
  const row = matches[0];
  if (
    !agreement ||
    !plate ||
    matches.length !== 1 ||
    !row ||
    row.company !== company ||
    row.agreement !== agreement ||
    row.plate !== plate ||
    row.active ||
    !row.did.trim() ||
    row.did === agreement ||
    !row.receipt.trim()
  )
    return { status: "UNKNOWN_OUTCOME" } as const;
  return { status: "CONFIRMED", did: row.did, receipt: row.receipt } as const;
}

export function didFromPortalHref(href: string): string | null {
  const match = href.match(/\/rentals\/B2C:([^/?#]+)/);
  if (!match?.[1]) return null;
  try {
    const did = decodeURIComponent(match[1]);
    return did.trim() ? did : null;
  } catch {
    return null;
  }
}

export function realReadPermitted(payload: unknown, kind: string): boolean {
  if (!payload || typeof payload !== "object") return false;
  const acceptance = (payload as { acceptance?: LiveGrant }).acceptance;
  if (!acceptance || acceptance.purpose !== "READ_ONLY_ACCEPTANCE") return false;
  return liveCapability(
    "LIVE_READ_ONLY",
    {
      company: acceptance.company,
      portal: "TARS",
      device: acceptance.device,
      kind,
      origin: acceptance.origin,
    },
    acceptance,
  );
}

export function realMutationPermitted(payload: unknown): boolean {
  if (!payload || typeof payload !== "object") return false;
  const acceptance = (payload as { acceptance?: LiveGrant }).acceptance;
  if (!acceptance) return false;
  return liveCapability(
    "LIVE",
    {
      company: acceptance.company,
      portal: "TARS",
      device: acceptance.device,
      kind: "CREATE_RENTAL",
      origin: acceptance.origin,
    },
    acceptance,
  );
}

/** No verified post-submit receipt or company-header selector is compiled. */
export function portalConfirmationReady(): boolean {
  return false;
}
// No browser, URL or unbounded query input. Missing, ambiguous and interrupted
// searches all remain uncertain. Reconciliation never submits or retries.
export async function lookupAgreement(
  mode: string,
  scope: { company: number; portal: string; device: string; origin: string },
  agreement: string,
  grant: LiveGrant,
  read: (number: string) => Promise<Match[]>,
) {
  if (!agreement.trim() || !liveCapability(mode, { ...scope, kind: "LOOKUP_AGREEMENT" }, grant))
    throw Error("LOOKUP_NOT_AUTHORIZED");
  try {
    return reconcileAgreement(scope.company, agreement, await read(agreement));
  } catch {
    return { status: "UNKNOWN_OUTCOME" } as const;
  }
}
