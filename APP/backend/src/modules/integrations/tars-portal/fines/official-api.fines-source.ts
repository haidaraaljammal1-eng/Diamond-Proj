import type { TarsFinesSource, TarsFinesSourceResult } from "src/modules/integrations/tars-portal/fines/types";

const NOT_IMPLEMENTED: TarsFinesSourceResult = { status: "NOT_IMPLEMENTED" };

export class OfficialApiFinesSource implements TarsFinesSource {
  pullByContract(): Promise<TarsFinesSourceResult> {
    return Promise.resolve(NOT_IMPLEMENTED);
  }

  pullByPlate(): Promise<TarsFinesSourceResult> {
    return Promise.resolve(NOT_IMPLEMENTED);
  }

  pullSince(): Promise<TarsFinesSourceResult> {
    return Promise.resolve(NOT_IMPLEMENTED);
  }
}