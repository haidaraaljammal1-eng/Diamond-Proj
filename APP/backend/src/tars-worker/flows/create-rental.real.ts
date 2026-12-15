import type { Page } from "playwright";
import type { TarsPortalJob } from "@prisma/client";
import {
  calendarDate,
  dubaiFields,
  fillDuplicateByLabel,
  MissingInput,
  setDate,
  setFuel,
  vueMultiselectOption,
} from "../field-adapters";
import type { DocumentSlot } from "../../modules/integrations/tars/portal-document";
import type { PortalFlowContext } from "./flow-context";
import { clickSelector, locateSelector } from "./portal-flow.util";
import type { PortalSelectors } from "../selectors/types";
import type { TarsCreateRentalPayload } from "src/modules/integrations/tars/tars-create-rental.payload";
import { uaeMobile } from "src/modules/integrations/tars/tars-create-rental.payload";
import { loadPortalWizardConfig } from "../portal-wizard-config";
import { MANUAL_TARS_COMPLETION_STAGE } from "./close-contract.real";
import { requireSelector } from "../selectors/load";
import { unpackDocument } from "../../modules/integrations/tars/portal-document";

async function fillIfPresent(
  page: Page,
  selectors: PortalSelectors,
  key: string,
  value: string | number | null,
): Promise<void> {
  if (value === null || value === "") return;
  const field = locateSelector(page, selectors, key);
  if (/Date$|DateOfBirth$/.test(key)) return setDate(field, calendarDate(String(value)));
  await field.fill(String(value));
  if ((await field.inputValue()) !== String(value)) throw new MissingInput(key);
}

export async function runRealCreateWizard(
  page: Page,
  selectors: PortalSelectors,
  payload: TarsCreateRentalPayload,
  job: TarsPortalJob,
  ctx: PortalFlowContext,
): Promise<{ manual?: true; reason?: string }> {
  const wizard = await loadPortalWizardConfig(ctx, job.companyId, job.portal);
  if (!wizard.rentalLocationLabel) throw new MissingInput("rentalLocation");
  const c = payload.customer;

  const upload = async (slot: DocumentSlot) => {
    if (!ctx.transport.document) throw new MissingInput("documents." + slot);
    const file = await ctx.transport.document({ workerId: ctx.workerId, jobId: job.id, slot });
    const input = locateSelector(page, selectors, "createRentalFile");
    const allowed =
      slot === "contract" ? ["application/pdf"] : ["image/png", "image/jpeg", "application/pdf"];
    const buffer = unpackDocument(
      file,
      { slot, jobId: job.id, contractId: payload.contract.contractId },
      allowed,
    );
    try {
      await input.setInputFiles({
        name:
          file.slot +
          (file.mime === "application/pdf" ? ".pdf" : file.mime === "image/png" ? ".png" : ".jpg"),
        mimeType: file.mime,
        buffer,
      });
    } finally {
      buffer.fill(0);
      await input.setInputFiles([]).catch(() => undefined);
    }
  };

  const vehicle = locateSelector(page, selectors, "vehicleSearch");
  const plateLabel = [payload.vehicle.plateNumber, payload.vehicle.plateCode]
    .filter(Boolean)
    .join(" ");
  await vueMultiselectOption(
    locateSelector(page, selectors, "vehicleContainer"),
    plateLabel,
    "vehicle.plateNumber",
    requireSelector(selectors, "vehicleOptions"),
  );
  if (payload.mileageOut === null) throw new MissingInput("mileageOut");
  await fillIfPresent(page, selectors, "createMileageOut", payload.mileageOut);
  await clickSelector(page, requireSelector(selectors, "createStepNext1"));

  await clickSelector(page, requireSelector(selectors, "createAddNewCustomer"));
  const typeKey =
    c.category === "RESIDENT"
      ? "createCustomerTypeResident"
      : c.category === "GCC"
        ? "createCustomerTypeGcc"
        : "createCustomerTypeTourist";
  await clickSelector(page, requireSelector(selectors, typeKey));
  await fillIfPresent(page, selectors, "createFirstName", c.firstName);
  await fillIfPresent(page, selectors, "createLastName", c.lastName);
  if (c.gender) {
    await vueMultiselectOption(
      locateSelector(page, selectors, "createGender"),
      c.gender,
      "customer.gender",
    );
  }
  await fillIfPresent(page, selectors, "createDateOfBirth", c.dateOfBirth);
  if (c.nationality) {
    await vueMultiselectOption(
      locateSelector(page, selectors, "createNationality"),
      c.nationality,
      "customer.nationality",
    );
  }
  if (c.category === "TOURIST") {
    await fillIfPresent(page, selectors, "createPassportNumberPart1", c.passportNumber);
    await fillIfPresent(page, selectors, "createPassportIssueDate", c.passportIssueDate);
    await fillIfPresent(page, selectors, "createPassportExpiryDate", c.passportExpiryDate);
    if (c.passportIssuer) {
      await vueMultiselectOption(
        locateSelector(page, selectors, "createPassportIssuer"),
        c.passportIssuer,
        "customer.passportIssuer",
      );
    }
  }
  if (c.category === "RESIDENT") {
    await fillIfPresent(page, selectors, "createEmiratesId", c.emiratesId);
  }
  if (c.category === "GCC") {
    await fillIfPresent(page, selectors, "createGccId", c.emiratesId);
  }
  await fillIfPresent(page, selectors, "createLicenseNumberPart1", c.licenseNumber);
  await fillIfPresent(page, selectors, "createLicenseIssueDate", c.licenseIssueDate);
  await fillIfPresent(page, selectors, "createLicenseExpiryDate", c.licenseExpiryDate);
  if (c.licensePlaceOfIssue && c.category === "GCC") {
    await fillDuplicateByLabel(
      page,
      "#gcc_id_issued_country",
      /licen[cs]e/i,
      c.licensePlaceOfIssue,
      "customer.licensePlaceOfIssue",
    );
  } else if (c.licensePlaceOfIssue) {
    await vueMultiselectOption(
      locateSelector(page, selectors, "createLicensePlaceOfIssue"),
      c.licensePlaceOfIssue,
      "customer.licensePlaceOfIssue",
    );
  }
  await fillIfPresent(page, selectors, "createAddress", c.address);
  await fillIfPresent(page, selectors, "createCity", c.city);
  if (c.region && c.category === "TOURIST")
    await vueMultiselectOption(
      locateSelector(page, selectors, "createRegion"),
      c.region,
      "customer.region",
    );
  if (c.region && c.category !== "TOURIST")
    await vueMultiselectOption(
      locateSelector(page, selectors, "createEmirate"),
      c.region,
      "customer.region",
    );
  if (c.country) {
    await vueMultiselectOption(
      locateSelector(page, selectors, "createCountry"),
      c.country,
      "customer.country",
    );
  }
  const mobile = uaeMobile(c.mobile!);
  if (!mobile) throw new MissingInput("customer.mobile");
  await locateSelector(page, selectors, "createPhoneNumber").fill(mobile);
  await upload("passport");
  await upload("license");
  await clickSelector(page, requireSelector(selectors, "createStepNext2"));

  await fillIfPresent(page, selectors, "createAgreementNumber", payload.contract.contractNumber);
  const start = dubaiFields(payload.agreement.startAt!);
  await fillIfPresent(page, selectors, "createAgreementStartDate", start.date);
  await fillIfPresent(page, selectors, "createAgreementStartTime", start.time);
  const end = dubaiFields(payload.agreement.endAt!);
  await fillIfPresent(page, selectors, "createExpectedReturnDate", end.date);
  await fillIfPresent(page, selectors, "createExpectedReturnTime", end.time);
  await vueMultiselectOption(
    locateSelector(page, selectors, "createRentalLocation"),
    wizard.rentalLocationLabel,
    "rentalLocation",
  );
  await vueMultiselectOption(
    locateSelector(page, selectors, "createEmployeeName"),
    payload.employeeTarsName!,
    "employeeTarsName",
  );
  await setFuel(locateSelector(page, selectors, "createFuelEighths"), payload.fuelOutEighths!);
  await upload("contract");
  await clickSelector(page, requireSelector(selectors, "createStepNext3"));

  if (payload.additionalDriver) {
    return { manual: true, reason: "ADDITIONAL_DRIVER" };
  }
  const next = locateSelector(page, selectors, "createStepNext4");
  if ((await next.count()) !== 1) throw new MissingInput("createStepNext4");
  await next.click();
  return {};
}

export function manualTarsPause(reason: string) {
  return {
    result: { manualTarsCompletion: true, reason },
    pauseInput: { stage: MANUAL_TARS_COMPLETION_STAGE },
  };
}