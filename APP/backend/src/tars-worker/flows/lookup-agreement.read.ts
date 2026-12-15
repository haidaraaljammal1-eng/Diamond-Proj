type HarnessPayload = {
  harnessMatches?: Array<{
    company: number;
    agreement: string;
    did: string;
    receipt: string;
    active: boolean;
  }>;
};

/** Integration/lab worker bundle only. Office acceptance build aliases this away. */
export async function readAgreementMatches(
  payload: HarnessPayload,
  number: string,
): Promise<NonNullable<HarnessPayload["harnessMatches"]>> {
  if (process.env.TARS_ACCEPTANCE_HARNESS === "true" && payload.harnessMatches) {
    return payload.harnessMatches.filter((row) => row.agreement === number);
  }
  return [];
}