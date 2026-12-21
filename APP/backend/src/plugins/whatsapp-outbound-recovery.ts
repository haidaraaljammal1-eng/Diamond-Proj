import fp from "fastify-plugin";
import { env } from "src/config/env";
import { runWhatsAppOutboundRecoveryCycle } from "src/modules/whatsapp/whatsapp.outbound-recovery";

const INTERVAL_MS = 60_000;

/**
 * Independent WhatsApp outbound recovery when the general scheduler is off: stale PENDING
 * sends become UNKNOWN and held echoes are stored. Never resends anything.
 */
export const whatsappOutboundRecoveryPlugin = fp(async (fastify) => {
  if (env.SCHEDULER_ENABLED) return;

  let running = false;
  let timer: NodeJS.Timeout | undefined;

  async function tick(): Promise<void> {
    if (running) return;
    running = true;
    try {
      const result = await runWhatsAppOutboundRecoveryCycle(fastify.prisma, fastify.log);
      if (result.expiredSends > 0 || result.recoveredEchoes > 0) {
        fastify.log.info(result, "whatsapp-outbound: recovery cycle");
      }
    } catch (err) {
      fastify.log.error({ err }, "whatsapp-outbound: recovery failed");
    } finally {
      running = false;
    }
  }

  fastify.addHook("onListen", async () => {
    timer = setInterval(() => void tick(), INTERVAL_MS);
    timer.unref?.();
    void tick();
  });

  fastify.addHook("onClose", async () => {
    if (timer) clearInterval(timer);
  });
});
