import type { FastifyInstance } from "fastify";
import { createCallCenterService } from "src/modules/call-center/call-center.service";
import { createComplaintsService } from "src/modules/complaints/complaints.service";
import { createStripeWebhookWorker } from "src/modules/contracts/payment/stripe-webhook-worker.service";
import { createBusinessNotificationOutboxConsumer } from "src/modules/notification-delivery/business-notification-outbox.consumer";
import { createDailyOperationsDigestService } from "src/modules/notification-delivery/daily-operations-digest.service";
import { createRoadLiabilityOutboxConsumer } from "src/modules/road-liabilities/road-liability-outbox-consumer";
import { createInvoiceOutboxConsumer } from "src/modules/invoices/invoice-outbox-consumer";
import { createReportExecService } from "src/modules/reports/report-exec.service";
import { createGpsProviderSyncService } from "src/modules/gps/gps-provider-sync.service";
import { runWhatsAppMediaCleanupCycle } from "src/modules/whatsapp/whatsapp.media-cleanup";
import { runWhatsAppOutboundRecoveryCycle } from "src/modules/whatsapp/whatsapp.outbound-recovery";
import { runPushoverInAppNotificationCleanup } from "src/modules/notification-delivery/pushover-in-app-mirror.service";
import { createTarsLifecycleCycle } from "src/modules/integrations/tars/tars-lifecycle.cycle";
import { createTarsFinesCycle } from "src/modules/integrations/tars-portal/fines/tars-fines.cycle";
import { attachEligibleSalikEvents } from "src/modules/integrations/tars-portal/salik/financial-attach";
import { recoverUnfinishedSalikIngest } from "src/modules/integrations/tars-portal/salik/financial-ingest";

/**
 * The background cycles of the system, driven either by the in-process
 * scheduler plugin (single-service deployment) or by a dedicated worker
 * process. Every cycle is idempotent (advisory locks + status CAS + unique
 * constraints), so overlapping runs across replicas never duplicate work.
 *
 * Each cycle is isolated: a failure in one never prevents the others from
 * running. Logging is deliberately quiet — a line is emitted only when a cycle
 * actually did something, to avoid a noisy heartbeat.
 */
export function createBackgroundRunner(app: FastifyInstance) {
  const callCenter = createCallCenterService(app);
  const complaints = createComplaintsService(app);
  const reportExec = createReportExecService(app);
  const stripeWebhooks = createStripeWebhookWorker(app);
  const roadLiabilityOutbox = createRoadLiabilityOutboxConsumer(app);
  const invoiceOutbox = createInvoiceOutboxConsumer(app);
  const businessNotifications = createBusinessNotificationOutboxConsumer(app);
  const dailyOperationsDigest = createDailyOperationsDigestService(app);
  const gpsProviderSync = createGpsProviderSyncService(app);
  const tarsLifecycle = createTarsLifecycleCycle(app);
  const tarsFinesCycle = createTarsFinesCycle(app);

  async function runAllCycles(): Promise<void> {
    try {
      const cc = await callCenter.runCallCenterCycle();
      if (cc.callbacksPromoted) {
        app.log.info(cc, "call-center: cycle");
      }
    } catch (err) {
      app.log.error({ err }, "call-center: cycle failed");
    }
    try {
      const cm = await complaints.runComplaintCycle();
      if (cm.complaintsCreated || cm.slaWarnings || cm.slaBreaches) {
        app.log.info(cm, "complaint: cycle");
      }
    } catch (err) {
      app.log.error({ err }, "complaint: cycle failed");
    }
    try {
      const rp = await reportExec.runReportCycle();
      if (rp.scheduledReportsRun) {
        app.log.info(rp, "report: cycle");
      }
    } catch (err) {
      app.log.error({ err }, "report: cycle failed");
    }
    try {
      const sw = await stripeWebhooks.runStripeWebhookCycle();
      if (sw.processed) {
        app.log.info(sw, "stripe-webhook: cycle");
      }
    } catch (err) {
      app.log.error({ err }, "stripe-webhook: cycle failed");
    }
    try {
      const rl = await roadLiabilityOutbox.runRoadLiabilityOutboxCycle();
      if (rl.created) {
        app.log.info(rl, "road-liability-outbox: cycle");
      }
    } catch (err) {
      app.log.error({ err }, "road-liability-outbox: cycle failed");
    }
    try {
      const salikIngest = await recoverUnfinishedSalikIngest(app);
      if (salikIngest.recovered) {
        app.log.info(salikIngest, "salik-financial-ingest: recovery");
      }
    } catch (err) {
      app.log.error({ err }, "salik-financial-ingest: recovery failed");
    }
    try {
      const salikAttach = await attachEligibleSalikEvents(app);
      if (salikAttach.attached) {
        app.log.info(salikAttach, "salik-financial-attach: cycle");
      }
    } catch (err) {
      app.log.error({ err }, "salik-financial-attach: cycle failed");
    }
    try {
      const inv = await invoiceOutbox.runInvoiceOutboxCycle();
      if (inv.processed) {
        app.log.info(inv, "invoice-outbox: cycle");
      }
    } catch (err) {
      app.log.error({ err }, "invoice-outbox: cycle failed");
    }
    try {
      const bn = await businessNotifications.consumeOutbox();
      if (bn > 0) {
        app.log.info({ processed: bn }, "business-notification: outbox cycle");
      }
    } catch (err) {
      app.log.error({ err }, "business-notification: outbox cycle failed");
    }
    try {
      const sent = await dailyOperationsDigest.runDueCycle();
      if (sent) {
        app.log.info("pushover: daily-operations-digest sent");
      }
    } catch (err) {
      app.log.error({ err }, "pushover: daily-operations-digest failed");
    }
    try {
      const gps = await gpsProviderSync.runGpsProviderSyncCycle();
      if (gps.accountsAttempted > 0) {
        app.log.info(
          {
            accountsConsidered: gps.accountsConsidered,
            accountsAttempted: gps.accountsAttempted,
          },
          "gps-provider-sync: cycle",
        );
      }
    } catch (err) {
      app.log.error({ err }, "gps-provider-sync: cycle failed");
    }
    try {
      const media = await runWhatsAppMediaCleanupCycle(app.prisma, app.log);
      if (!media.skipped && (media.expired > 0 || media.recovered > 0)) {
        app.log.info(media, "whatsapp-media: cleanup cycle completed");
      }
    } catch (err) {
      app.log.error({ err }, "whatsapp-media: cleanup failed");
    }
    try {
      const outbound = await runWhatsAppOutboundRecoveryCycle(app.prisma, app.log);
      if (outbound.expiredSends > 0 || outbound.recoveredEchoes > 0) {
        app.log.info(outbound, "whatsapp-outbound: recovery cycle");
      }
    } catch (err) {
      app.log.error({ err }, "whatsapp-outbound: recovery failed");
    }
    try {
      const removed = await runPushoverInAppNotificationCleanup(app.prisma);
      if (removed > 0) {
        app.log.info({ removed }, "pushover-in-app: expired notifications removed");
      }
    } catch (err) {
      app.log.error({ err }, "pushover-in-app: cleanup failed");
    }
    try {
      const fines = await tarsFinesCycle.runTarsFinesCycle();
      if (fines.jobsEnqueued > 0 || fines.contractChecks > 0) {
        app.log.info(fines, "tars-fines: cycle");
      }
    } catch (err) {
      app.log.error({ err }, "tars-fines: cycle failed");
    }
    try {
      const tars = await tarsLifecycle.runTarsCycle();
      const touched = tars.refreshed || tars.updateStarted;
      if (touched) {
        app.log.info(tars, "tars-lifecycle: cycle");
      }
    } catch (err) {
      app.log.error({ err }, "tars-lifecycle: cycle failed");
    }
  }

  return {
    runAllCycles,
    runTarsCycle: tarsLifecycle.runTarsCycle,
    runGpsProviderSyncCycle: gpsProviderSync.runGpsProviderSyncCycle,
    runLiveGpsFastSyncCycle: gpsProviderSync.runLiveGpsFastSyncCycle,
  };
}
