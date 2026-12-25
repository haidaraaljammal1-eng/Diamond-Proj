import type { SalikEligibilityStatus } from "@prisma/client";

export function resolveSalikEligibility(input: {
  amountFils: number | null;
  occurredAt: Date;
  financialEffectiveAt: Date | null;
  reviewRequired: boolean;
}): SalikEligibilityStatus {
  if (input.amountFils == null) return "MISSING_AMOUNT";
  if (input.amountFils === 0) return "INFORMATIONAL_ZERO";
  if (input.reviewRequired) return "REVIEW";
  if (!input.financialEffectiveAt) return "NO_EFFECTIVE_TIMESTAMP";
  if (input.occurredAt.getTime() < input.financialEffectiveAt.getTime()) {
    return "BEFORE_EFFECTIVE";
  }
  return "ELIGIBLE_FOR_15D";
}
