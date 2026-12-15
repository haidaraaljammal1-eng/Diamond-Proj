import type { Page } from "playwright";
import {
  calendarDate,
  dubaiFields,
  MissingInput,
  setDate,
  setFuel,
  vueMultiselectOption,
} from "../field-adapters";
import type { PortalSelectors } from "../selectors/types";
import { portalLocator } from "../portal-locator";
import { requireSelector } from "../selectors/load";
import { humanPause } from "../browser/pacing";

export const MANUAL_TARS_COMPLETION_STAGE = "MANUAL_TARS_COMPLETION" as const;

export function vehicleReturnConfirmedUndamaged(payload: Record<string, unknown>): boolean {
  if (payload.vehicleDamaged === true) return false;
  if (payload.vehicleUndamaged === true) return true;
  const marks = payload.damageIn;
  if (Array.isArray(marks) && marks.length > 0) return false;
  const notes = String(payload.returnNotes ?? payload.notes ?? "").toLowerCase();
  if (/damage|dent|scratch|accident/.test(notes)) return false;
  return false;
}

function locate(page: Page, selectors: PortalSelectors, key: string) {
  return portalLocator(page, requireSelector(selectors, key));
}

export async function fillRealCloseContract(
  page: Page,
  selectors: PortalSelectors,
  input: {
    rentalLocationLabel: string;
    checkInAt: string;
    odometer: string;
    fuelEighths: number;
    undamaged: boolean;
  },
): Promise<"ready" | "manual"> {
  if (!input.undamaged) return "manual";
  const loc = locate(page, selectors, "closeRentalLocation");
  await vueMultiselectOption(loc, input.rentalLocationLabel, "rentalLocation");
  const when = dubaiFields(input.checkInAt);
  await setDate(locate(page, selectors, "closeCheckInDate"), calendarDate(when.date));
  await locate(page, selectors, "closeCheckInTime").fill(when.time);
  await locate(page, selectors, "closeOdometer").fill(input.odometer);
  await setFuel(locate(page, selectors, "closeFuel"), input.fuelEighths);
  const damage = locate(page, selectors, "closeDamageCheckbox");
  if (await damage.isChecked()) throw new MissingInput("vehicleDamaged");
  return "ready";
}

export async function submitRealCloseContract(
  page: Page,
  selectors: PortalSelectors,
): Promise<void> {
  const toggle = locate(page, selectors, "closeDeclarationToggle");
  if ((await toggle.getAttribute("aria-checked")) !== "true") await toggle.click();
  await humanPause();
  await locate(page, selectors, "closeContractSubmit").click();
}