import {
  calendarDate,
  dubaiFields,
  exactDatalist,
  exactSelect,
  MissingInput,
  setDate,
  setFuel,
  uploadFile,
} from "../field-adapters";
import type { DocumentSlot } from "../../modules/integrations/tars/portal-document";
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
  createRentalMissingFields,
  uaeMobile,
  readCreateRentalJobPayload,
  type TarsCreateRentalPayload,
} from "src/modules/integrations/tars/tars-create-rental.payload";
import {
  armExternalMutation,
  findExistingPortalRentalDid,
  findPortalRentalDidByContractNumber,
  portalMutationOutcomeAfterSubmit,
} from "src/modules/integrations/tars-portal/portal-external-mutation";
import { resolvePortalProfile } from "src/tars-worker/portal-profile";
import { manualTarsPause, runRealCreateWizard } from "src/tars-worker/flows/create-rental.real";
import { resolvePortalBaseUrl } from "src/modules/integrations/tars-portal/portal-base-url";
import {
  portalConfirmationReady,
  realMutationPermitted,
} from "src/modules/integrations/tars/uae-policy";
import { loadPortalWizardConfig } from "src/tars-worker/portal-wizard-config";
import { locateSelector } from "src/tars-worker/flows/portal-flow.util";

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
  const field = page.locator(selector(selectors, key));
  if (key === "createCountry") return exactDatalist(field, String(value));
  if (/Date$|DateOfBirth$/.test(key)) return setDate(field, calendarDate(String(value)));
  await field.fill(String(value));
  if ((await field.inputValue()) !== String(value)) throw new MissingInput(key);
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
  job: TarsPortalJob,
  ctx: PortalFlowContext,
): Promise<void> {
  const c = payload.customer;

  const upload = async (slot: DocumentSlot, section: "Customer" | "Driver" | "Rental") => {
    if (!ctx.transport.document) throw new MissingInput("documents." + slot);
    const id = "create" + section;
    try {
      const file = await ctx.transport.document({ workerId: ctx.workerId, jobId: job.id, slot });
      await uploadFile(
        page.getByTestId(id + "File"),
        page.getByTestId(id + "UploadButton"),
        page.getByTestId(id + "UploadChip"),
        file,
        { slot, jobId: job.id, contractId: payload.contract.contractId },
        slot === "contract" ? ["application/pdf"] : ["image/png", "image/jpeg", "application/pdf"],
      );
    } catch {
      throw new MissingInput("documents." + slot);
    }
  };
  const vehicles = page.locator("#vehicles");
  await exactSelect(
    vehicles,
    payload.vehicle.plateNumber + " | " + payload.vehicle.plateCode,
    "vehicle.plateNumber",
  );
  if ((await vehicles.locator("option:checked").getAttribute("data-available")) !== "yes")
    throw new MissingInput("vehicle.availability");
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
  await fillIfPresent(page, selectors, "createPhoneNumber", uaeMobile(c.mobile!));
  if (c.region) await exactSelect(page.getByTestId("createEmirate"), c.region, "customer.region");
  if ((await page.getByTestId("createPhonePrefix").textContent())?.trim() !== "+971")
    throw new MissingInput("customer.mobile");
  await upload("passport", "Customer");
  await upload("license", "Customer");
  await clickSelector(page, selector(selectors, "createStepNext2"));

  // Step 3: Enter contract details.
  await fillIfPresent(page, selectors, "contractNumber", payload.contract.contractNumber);
  await fillIfPresent(page, selectors, "createAgreementNumber", payload.contract.contractNumber);
  const start = dubaiFields(payload.agreement.startAt!);
  await fillIfPresent(page, selectors, "createAgreementStartDate", start.date);
  await fillIfPresent(page, selectors, "createAgreementStartTime", start.time);
  const end = dubaiFields(payload.agreement.endAt!);
  await fillIfPresent(page, selectors, "createExpectedReturnDate", end.date);
  await fillIfPresent(page, selectors, "createExpectedReturnTime", end.time);
  await exactSelect(
    page.locator(selector(selectors, "createEmployeeName")),
    payload.employeeTarsName!,
    "employeeTarsName",
  );
  await setFuel(page.locator(selector(selectors, "createFuelEighths")), payload.fuelOutEighths!);
  await upload("contract", "Rental");
  await clickSelector(page, selector(selectors, "createStepNext3"));
  const extra = payload.additionalDriver;
  if (extra) {
    await page.getByTestId("createAddNewDriver").click();
    for (const [key, value] of Object.entries(extra)) await page.locator("#extra-" + key).fill(value!);
    await upload("driverIdentity", "Driver");
    await upload("driverLicense", "Driver");
  }
  await clickSelector(page, selector(selectors, "createStepNext4"));
  // UNVERIFIED: a dark, unreadable modal appears between steps 4 and 5 on the
  // real portal. The fake portal models it as a confirm dialog.
  await clickSelector(page, selector(selectors, "createStep4Confirm"));

  // Step 5: summary + declaration, then the caller decides submit vs dry-run.
  const expected = {
    summaryCustomerName: c.firstName + " " + c.lastName,
    summaryPlate: payload.vehicle.plateNumber,
    summaryAgreement: [payload.contract.contractNumber, start.date, start.time].join(" "),
    summaryEmployee: payload.employeeTarsName,
    summaryFuel: payload.fuelOutEighths + "/8",
    summaryCustomerAttachments: "Customer (2)",
    summaryRentalAttachments: "Rental (1)",
    summaryDriverAttachments: extra ? "Driver (2)" : "Driver (0)",
  };
  for (const [key, value] of Object.entries(expected))
    if ((await page.getByTestId(key).textContent())?.trim() !== value)
      throw new MissingInput("summary");
  if (
    process.env.NODE_ENV !== "test" ||
    !["localhost", "127.0.0.1"].includes(new URL(page.url()).hostname)
  )
    throw new MissingInput("declarationPolicy");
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
  if (
    job.contractId !== payload.contract.contractId ||
    job.contractNumber !== payload.contract.contractNumber ||
    job.companyId !== payload.company.companyId
  )
    return { result: {}, errorCode: "PORTAL_INPUT_INCOMPLETE" };
  payload.missing = [...new Set([...payload.missing, ...createRentalMissingFields(payload)])];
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
  const existingDid = job.externalRentalDid ?? integratedDid ?? lookupDid ?? companyLookupDid ?? null;

  // Resume guard: a rental DID already exists for this contract — treat the
  // create as done instead of double-submitting to the portal.
  if (existingDid) {
    return { result: { phase: "CREATE", externalRentalDid: existingDid, resumed: true } };
  }

  const previewBase = resolvePortalBaseUrl(payload.company.companyCode);
  const previewProfile = previewBase ? resolvePortalProfile(previewBase) : null;
  if (previewProfile?.kind === "real") {
    if (payload.additionalDriver) return manualTarsPause("ADDITIONAL_DRIVER");
    const blocked: string[] = [];
    if (payload.mileageOut === null) blocked.push("mileageOut");
    const wizard = await loadPortalWizardConfig(ctx, job.companyId, job.portal);
    if (!wizard.rentalLocationLabel) blocked.push("rentalLocation");
    if (blocked.length > 0) {
      return {
        result: { missing: blocked, phase: "CREATE" },
        pauseInput: { stage: CREATE_RENTAL_MISSING_INPUT_STAGE },
      };
    }
    const deviceId = ctx.boundDeviceId ?? "";
    const mutationAllowed = realMutationPermitted(job.companyId, deviceId, job.kind, job.payload);
    if (!mutationAllowed || !portalConfirmationReady()) {
      return {
        result: {},
        errorCode: mutationAllowed
          ? "PORTAL_CONFIRMATION_UNAVAILABLE"
          : "REAL_MUTATION_NOT_AUTHORIZED",
      };
    }
  }

  const flow = await resolveTarsFlowContext(job, ctx);
  if (!flow.ok) return { result: {}, errorCode: flow.errorCode };
  const { page, baseUrl, selectors, dryRun } = flow;

  const profile = resolvePortalProfile(baseUrl);
  let checkpoint = "navigation";
  try {
    if (profile?.kind === "real") {
      await page.goto(new URL("/apps/business/en/rentals/new", baseUrl).href, {
        waitUntil: "domcontentloaded",
        timeout: 30_000,
      });
      checkpoint = "wizard";
      const manual = await runRealCreateWizard(page, selectors, payload, job, ctx);
      if (manual.manual) return manualTarsPause(manual.reason ?? "MANUAL");
    } else {
      await page.goto(
        `${baseUrl}/contract?flow=create&contractId=${encodeURIComponent(contractId)}&contractNumber=${encodeURIComponent(contractNumber)}`,
        { waitUntil: "domcontentloaded", timeout: 30_000 },
      );
      checkpoint = "wizard";
      await fillCreateWizard(page, selectors, payload, job, ctx);
    }

    if (dryRun) {
      const stopped = await dryRunStopBeforeSubmit(page, `${job.id}-create-dry-${job.attempt}`, ctx);
      return {
        result: { dryRun: true, phase: "CREATE" },
        evidenceKey: stopped.evidenceKey,
        errorCode: stopped.errorCode,
      };
    }

    if (profile?.kind === "real") {
      if (!portalConfirmationReady()) return { result: {}, errorCode: "PORTAL_CONFIRMATION_UNAVAILABLE" };
      const toggle = locateSelector(page, selectors, "createDeclarationToggle");
      if ((await toggle.getAttribute("aria-checked")) !== "true") await toggle.click();
    } else {
      await clickSelector(page, selector(selectors, "createDeclarationToggle"));
    }
    checkpoint = "intent";
    const armed = await armExternalMutation(ctx, job, "CREATE", contractNumber || null);
    if (armed === "UNKNOWN_OUTCOME") return { result: {}, errorCode: armed };
    await clickSelector(page, selector(selectors, "createRentalSubmit"));

    if (profile?.kind === "real") {
      return { result: {}, errorCode: "PORTAL_CONFIRMATION_UNAVAILABLE" };
    }

    const portalError = await page
      .locator('[data-testid="create-error"]')
      .textContent()
      .catch(() => null);
    if (portalError?.trim()) {
      return {
        result: { phase: "CREATE", rejected: true },
        errorCode: "PORTAL_INPUT_INCOMPLETE",
      };
    }

    const did =
      (await page.locator('[data-testid="external-rental-did"]').textContent())?.trim() ?? null;
    if (!did || !(await page.getByTestId("external-rental-did").isVisible()))
      return { result: {}, errorCode: "UNKNOWN_OUTCOME" };
    const receipt =
      (await page.locator('[data-testid="external-reference"]').textContent())?.trim() ?? null;
    if (!receipt || !(await page.getByTestId("external-reference").isVisible()))
      return { result: {}, errorCode: "UNKNOWN_OUTCOME" };
    return {
      result: { phase: "CREATE", externalRentalDid: did, externalReference: receipt },
    };
  } catch (error) {
    if (process.env.NODE_ENV === "test" && !process.env.DIAMOND_INSTANCE)
      console.info(
        "Synthetic create checkpoint",
        checkpoint,
        error instanceof Error ? error.name : "unknown",
      );
    if (error instanceof MissingInput)
      return {
        result: { missing: [error.message], phase: "CREATE" },
        pauseInput: { stage: CREATE_RENTAL_MISSING_INPUT_STAGE },
      };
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
