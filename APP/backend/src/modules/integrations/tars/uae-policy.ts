// No reviewed portal profile is compiled into this candidate. This set cannot
// be populated by local configuration or a worker health report.
// Real TARS maps Diamond RETURN_RENTAL to a deferred no-op and SETTLE_RENTAL to
// the single observed Close Contract action (undamaged vehicles only).
const reviewedProfiles: readonly string[] = [];
type LiveGrant = {
  company: number;
  device: string;
  profileHash: string;
  origin: string;
  expires: number;
  operations: readonly string[];
  allowDeclaration: boolean;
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
  return { status: "CONFIRMED", did: row.did, receipt: row.receipt } as const;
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
