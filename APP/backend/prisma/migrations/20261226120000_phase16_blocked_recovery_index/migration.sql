-- Phase 16: BLOCKED attach recovery orders by updatedAt so retries cannot starve.
-- The existing (attachStatus, occurredAt) index cannot serve that sort.
CREATE INDEX "salik_canonical_events_attachStatus_updatedAt_idx"
  ON "salik_canonical_events"("attachStatus", "updatedAt");
