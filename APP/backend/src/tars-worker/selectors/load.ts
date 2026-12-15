import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import type { PortalSelectors } from "src/tars-worker/selectors/types";
import { SALIK_PORTAL_SELECTORS } from "src/tars-worker/selectors/salik.selectors";
import { TARS_PORTAL_SELECTORS } from "src/tars-worker/selectors/tars.selectors";

const PLACEHOLDER = "PLACEHOLDER_PENDING_SCREENSHOTS";

export function areTarsLiveSelectorsConfigured(): boolean {
  const selectors = loadTarsSelectors();
  const critical = [
    "loginUsername",
    "loginPassword",
    "loginSubmit",
    "otpInput",
    "otpSubmit",
    "createNewB2cLink",
    "dashboardHeading",
  ];
  return critical.every((key) => {
    const value = selectors[key];
    return Boolean(value && value !== PLACEHOLDER);
  });
}

export function requireSelector(selectors: PortalSelectors, name: string): string {
  const value = selectors[name];
  if (!value || value === PLACEHOLDER) {
    throw new Error("SELECTOR_NOT_CONFIGURED");
  }
  return value;
}

function mergeSelectors(base: PortalSelectors, override?: PortalSelectors): PortalSelectors {
  return override ? { ...base, ...override } : { ...base };
}

function readOverrideFile(): PortalSelectors | undefined {
  const file = process.env.TARS_PORTAL_SELECTORS_FILE?.trim();
  if (!file || !existsSync(file)) return undefined;
  const raw = JSON.parse(readFileSync(path.resolve(file), "utf8")) as PortalSelectors;
  return raw;
}

export function loadTarsSelectors(): PortalSelectors {
  return mergeSelectors(TARS_PORTAL_SELECTORS, readOverrideFile());
}

export function loadSalikSelectors(): PortalSelectors {
  return mergeSelectors(SALIK_PORTAL_SELECTORS, readOverrideFile());
}