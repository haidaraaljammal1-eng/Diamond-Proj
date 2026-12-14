import type { TarsPortalJob } from "@prisma/client";
import { saveContextStorage } from "src/tars-worker/browser/context-manager";
import type { PortalFlowContext } from "src/tars-worker/flows/flow-context";
import {
  clickSelector,
  dryRunStopBeforeSubmit,
  resolveTarsFlowContext,
  selector,
} from "src/tars-worker/flows/portal-flow.util";
import { loadExternalRentalDid } from "src/tars-worker/portal-flow-runtime";
import {
  CREATE_RENTAL_MISSING_INPUT_STAGE,
  readCreateRentalJobPayload,
  type TarsCreateRentalPayload,
} from "src/modules/integrations/tars/tars-create-rental.payload";
import {
  armExternalMutation,
  findExistingPortalRentalDid,
  findPortalRentalDidByContractNumber,
  portalMutationOutcomeAfterSubmit,
} from "src/modules/integrations/tars-portal/portal-external-mutation";

type Page = import("playwright").Page;
type Selectors = ReturnType<typeof import("src/tars-worker/selectors/load").loadTarsSelectors>;

/** Fills a wizard field only when the payload carries a value (null => leave for staff). */
async function fillIfPresent(
  page: Page,
  selectors: Selectors,
  key: string,
  value: string | number | null,
): Promise<void> {
  if (value === null || value === "") return;
  await page.locator(selector(selectors, key)).fill(String(value));
}

/** Splits an ISO timestamp into the portal's separate date and time fields. */
function splitIsoDateTime(iso: string | null): { date: string | null; time: string | null } {
  if (!iso) return { date: null, time: null };
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(iso);
  if (!match) return { date: iso, time: null };
  return { date: match[1] ?? null, time: match[2] ?? null };
}

/**
 * Strips the UAE country code for the portal's composite phone field
 * (flag + fixed +971 prefix + national number, as observed).
 */
function nationalMobile(mobile: string | null): string | null {
  if (!mobile) return null;
  const stripped = mobile.replace(/^\+?971/, "").replace(/\D/g, "");
  return stripped || mobile;
}

/**
 * Drives the 5-step create wizard, structured after the real TARS portal as
 * observed in the client's Dec 2026 screen recording:
 *   1 vehicle -> 2 customer -> 3 contract -> 4 drivers -> 5 summary/submit.
 */
async function fillCreateWizard(
  page: Page,
  selectors: Selectors,
  payload: TarsCreateRentalPayload,
): Promise<void> {
  const c = payload.customer;

  // Step 1: Enter vehicle details.
  await fillIfPresent(page, selectors, "createPlateNumber", payload.vehicle.plateNumber);
  await fillIfPresent(page, selectors, "createPlateCode", payload.vehicle.plateCode);
  await fillIfPresent(page, selectors, "createMileageOut", payload.mileageOut);
  await clickSelector(page, selector(selectors, "createStepNext1"));

  // Step 2: Enter customer details. The existing-customer search is left empty:
  // Diamond always creates the renter it hydrated at Car-Out time.
  const typeCard =
    c.category === "RESIDENT"
      ? "createCustomerTypeResident"
      : c.category === "GCC"
        ? "createCustomerTypeGcc"
        : "createCustomerTypeTourist";
  await clickSelector(page, selector(selectors, typeCard));
  await fillIfPresent(page, selectors, "createFirstName", c.firstName);
  await fillIfPresent(page, selectors, "createLastName", c.lastName);
  await fillIfPresent(page, selectors, "createGender", c.gender);
  await fillIfPresent(page, selectors, "createDateOfBirth", c.dateOfBirth);
  await fillIfPresent(page, selectors, "createNationality", c.nationality);
  // Passport number is TWO adjacent inputs on the real portal. The split
  // semantics (number vs code) are UNVERIFIED; the full number goes into the
  // first input and the fake portal accepts the combined value.
  await fillIfPresent(page, selectors, "createPassportNumberPart1", c.passportNumber);
  await fillIfPresent(page, selectors, "createPassportIssueDate", c.passportIssueDate);
  await fillIfPresent(page, selectors, "createPassportExpiryDate", c.passportExpiryDate);
  await fillIfPresent(page, selectors, "createPassportIssuer", c.passportIssuer);
  await fillIfPresent(page, selectors, "createEmiratesId", c.emiratesId);
  // Driving licence number is likewise TWO adjacent inputs (split UNVERIFIED).
  await fillIfPresent(page, selectors, "createLicenseNumberPart1", c.licenseNumber);
  await fillIfPresent(page, selectors, "createLicenseIssueDate", c.licenseIssueDate);
  await fillIfPresent(page, selectors, "createLicenseExpiryDate", c.licenseExpiryDate);
  await fillIfPresent(page, selectors, "createLicensePlaceOfIssue", c.licensePlaceOfIssue);
  // International Driving License / Visit Expiry exist on the real portal but
  // have no Diamond source field yet: left for staff.
  // Contact section.
  await fillIfPresent(page, selectors, "createAddress", c.address);
  await fillIfPresent(page, selectors, "createCity", c.city);
  await fillIfPresent(page, selectors, "createCountry", c.country);
  await fillIfPresent(page, selectors, "createPhoneNumber", nationalMobile(c.mobile));
  await clickSelector(page, selector(selectors, "createStepNext2"));

  // Step 3: Enter contract details.
  await fillIfPresent(page, selectors, "contractNumber", payload.contract.contractNumber);
  await fillIfPresent(page, selectors, "createAgreementNumber", payload.contract.contractNumber);
  const start = splitIsoDateTime(payload.agreement.startAt);
  await fillIfPresent(page, selectors, "createAgreementStartDate", start.date);
  await fillIfPresent(page, selectors, "createAgreementStartTime", start.time);
  const end = splitIsoDateTime(payload.agreement.endAt);
  await fillIfPresent(page, selectors, "createExpectedReturnDate", end.date);
  await fillIfPresent(page, selectors, "createExpectedReturnTime", end.time);
  // Select Employee dropdown: pick by label when the portal lists the employee;
  // otherwise leave it for staff to pick (null is deliberate).
  if (payload.employeeTarsName) {
    try {
      await page
        .locator(selector(selectors, "createEmployeeName"))
        .selectOption({ label: payload.employeeTarsName });
    } catch {
      /* employee not listed on the portal: left for staff pick */
    }
  }
  // Fuel / Battery Charge Level slider spans 1/8..8/8 on the portal; Diamond's
  // "E" (0) has no slider stop, so it clamps to 1/8.
  if (payload.fuelOutEighths !== null) {
    const eighths = Math.min(8, Math.max(1, payload.fuelOutEighths));
    await page.locator(selector(selectors, "createFuelEighths")).fill(String(eighths));
  }
  // Signed-contract upload: stage the file ref, then press Upload File.
  await fillIfPresent(page, selectors, "createContractPdfRef", payload.contractPdf.path);
  if (payload.contractPdf.path) {
    await clickSelector(page, selector(selectors, "createRentalUploadButton"));
  }
  await clickSelector(page, selector(selectors, "createStepNext3"));

  // Step 4: additional details. The customer is auto-added as the default
  // driver row by the portal itself; extra drivers are out of scope for the
  // single-job payload today.
  await clickSelector(page, selector(selectors, "createStepNext4"));
  // UNVERIFIED: a dark, unreadable modal appears between steps 4 and 5 on the
  // real portal. The fake portal models it as a confirm dialog.
  await clickSelector(page, selector(selectors, "createStep4Confirm"));

  // Step 5: summary + declaration, then the caller decides submit vs dry-run.
  await clickSelector(page, selector(selectors, "createDeclarationToggle"));
}

/**
 * Single-job create wizard. Exactly one CREATE_RENTAL job per contract,
 * enqueued from Car-Out completion with a typed, server-hydrated payload.
 * The two-phase OPEN/ATTACH_RENTER flow and its renter OTP are gone.
 */
export async function runCreateRentalFlow(
  job: TarsPortalJob,
  ctx: PortalFlowContext,
): Promise<{
  result: Record<string, unknown>;
  evidenceKey?: string;
  errorCode?: string;
  pauseInput?: { stage: string; externalRentalDid?: string | null };
}> {
  const payload = readCreateRentalJobPayload(job.payload);
  if (!payload) return { result: {}, errorCode: "PORTAL_INPUT_INCOMPLETE" };

  // Missing required fields: park on the existing WAITING_INPUT path with the
  // precise list (alerting already fired at enqueue time), never a silent fail.
  if (payload.missing.length > 0) {
    return {
      result: { missing: payload.missing, phase: "CREATE" },
      pauseInput: { stage: CREATE_RENTAL_MISSING_INPUT_STAGE },
    };
  }

  const contractId = payload.contract.contractId;
  const contractNumber = payload.contract.contractNumber;
  const integratedDid = await loadExternalRentalDid(ctx, contractId);
  const lookupDid = ctx.prisma ? await findExistingPortalRentalDid(ctx.prisma, contractId) : null;
  const companyLookupDid =
    ctx.prisma && contractNumber
      ? await findPortalRentalDidByContractNumber(ctx.prisma, job.companyId, contractNumber)
      : null;
  const existingDid =
    job.externalRentalDid ?? integratedDid ?? lookupDid ?? companyLookupDid ?? null;

  // Resume guard: a rental DID already exists for this contract — treat the
  // create as done instead of double-submitting to the portal.
  if (existingDid) {
    return { result: { phase: "CREATE", externalRentalDid: existingDid, resumed: true } };
  }

  const flow = await resolveTarsFlowContext(job, ctx);
  if (!flow.ok) return { result: {}, errorCode: flow.errorCode };
  const { page, baseUrl, selectors, dryRun } = flow;

  try {
    const syntheticRenter=!!process.env.DIAMOND_INSTANCE && job.stage==="RENTER_OTP";
    await page.goto(
      `${baseUrl}/contract?flow=create&contractId=${encodeURIComponent(contractId)}&contractNumber=${encodeURIComponent(contractNumber)}${syntheticRenter?"&syntheticRenter=1":""}`,
      { waitUntil: "domcontentloaded", timeout: 30_000 },
    );
    await fillCreateWizard(page, selectors, payload);

    if (dryRun) {
      const stopped = await dryRunStopBeforeSubmit(
        page,
        `${job.id}-create-dry-${job.attempt}`,
        ctx,
      );
      return {
        result: { dryRun: true, phase: "CREATE" },
        evidenceKey: stopped.evidenceKey,
        errorCode: stopped.errorCode,
      };
    }

    // Synthetic challenge only. Real RTA ordering is still unknown.
    if(syntheticRenter){
      await ctx.transport.markWaitingOtp!(job.id,ctx.workerId,"RENTER_OTP");
      const code=await ctx.transport.waitLoginOtp!(job.companyId,job.portal,ctx.workerId,25000,500);
      if(!code)return {result:{},errorCode:"PORTAL_LOGIN_OTP_TIMEOUT"};
      await page.locator('[data-testid="synthetic-renter"]').fill(code);
      if(await page.locator('body[data-renter-verified="true"]').count()!==1)return {result:{},errorCode:"PORTAL_INPUT_INCOMPLETE"};
    }
    const armed = await armExternalMutation(ctx, job, "CREATE", contractNumber || null);
    if (armed === "UNKNOWN_OUTCOME") return { result: {}, errorCode: armed };
    await clickSelector(page, selector(selectors, "createRentalSubmit"));

    const portalError = await page
      .locator('[data-testid="create-error"]')
      .textContent()
      .catch(() => null);
    if (portalError?.trim()) {
      return {
        result: { phase: "CREATE", portalError: portalError.trim() },
        errorCode: "PORTAL_INPUT_INCOMPLETE",
      };
    }

    const did =
      (await page.locator('[data-testid="external-rental-did"]').textContent())?.trim() ?? null;
    if (!did) return { result: {}, errorCode: "PORTAL_UI_CHANGED" };
    const receipt =
      (await page.locator('[data-testid="external-reference"]').textContent())?.trim() ?? null;
    return {
      result: { phase: "CREATE", externalRentalDid: did, externalReference: receipt },
    };
  } catch {
    return {
      result: {},
      errorCode: portalMutationOutcomeAfterSubmit(job),
    };
  } finally {
    try {
      const state = await saveContextStorage(flow.context);
      await ctx.transport.putSession(job.companyId, job.portal, state, ctx.workerId);
    } catch {
      /* session optional */
    }
    await page.close();
  }
}
