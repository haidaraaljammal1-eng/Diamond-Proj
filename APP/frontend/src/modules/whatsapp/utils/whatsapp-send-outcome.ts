import type { WhatsAppMessageDto, WhatsAppSendOutcome } from "../types/whatsapp.types";

/** PENDING only comes back when replaying an in-flight key: the outcome is not known yet. */
export function sendOutcomeFromState(state: WhatsAppMessageDto["sendState"]): WhatsAppSendOutcome {
  if (state === "FAILED") return "FAILED";
  if (state === "UNKNOWN" || state === "PENDING") return "UNKNOWN";
  return "ACCEPTED";
}

/** A refused request that repeating cannot fix; timeouts and rate limits stay retryable. */
export function sendOutcomeFromHttpStatus(status: number): WhatsAppSendOutcome {
  return status >= 400 && status < 500 && status !== 408 && status !== 429 ? "REJECTED" : "ERROR";
}
