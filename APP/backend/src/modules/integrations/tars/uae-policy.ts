import { TARS_REAL_PORTAL_ORIGIN } from "src/tars-worker/selectors/tars-real.registry";

// No reviewed portal profile is compiled into this candidate. This set cannot
// be populated by local configuration or a worker health report.
// Close Contract is bound to RETURN_RENTAL (Car-In data). SETTLE_RENTAL is not a
// second portal close. reviewedProfiles stays empty, so LIVE mutations stay denied.
const reviewedProfiles: readonly string[] = [];
const READ_ONLY_KINDS = ["LOGIN", "EGRESS_CHECK", "LOOKUP_AGREEMENT"] as const;
export type LiveGrant = {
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
    (grant.purpose === "READ_ONLY_ACCEPTANCE" && grant.origin !== TARS_REAL_PORTAL_ORIGIN) ||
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

export function readGrantFromPayload(payload: unknown): LiveGrant | null {
  if (!payload || typeof payload !== "object") return null;
  const row = payload as { grant?: LiveGrant; acceptance?: LiveGrant };
  return row.grant ?? row.acceptance ?? null;
}

/** Authorization uses job company and bound device identity, not payload alone. */
export function realReadPermitted(
  jobCompanyId: number,
  boundDeviceId: string,
  kind: string,
  grant: LiveGrant,
): boolean {
  if (grant.purpose !== "READ_ONLY_ACCEPTANCE") return false;
  if (jobCompanyId !== grant.company || boundDeviceId !== grant.device) return false;
  return liveCapability(
    "LIVE_READ_ONLY",
    {
      company: jobCompanyId,
      portal: "TARS",
      device: boundDeviceId,
      kind,
      origin: grant.origin,
    },
    grant,
  );
}

export function realMutationPermitted(
  jobCompanyId: number,
  boundDeviceId: string,
  kind: string,
  payload: unknown,
): boolean {
  const grant = readGrantFromPayload(payload);
  if (!grant) return false;
  if (jobCompanyId !== grant.company || boundDeviceId !== grant.device) return false;
  return liveCapability(
    "LIVE",
    {
      company: jobCompanyId,
      portal: "TARS",
      device: boundDeviceId,
      kind,
      origin: grant.origin,
    },
    grant,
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
