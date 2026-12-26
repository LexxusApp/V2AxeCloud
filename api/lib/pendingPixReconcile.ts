import type { SupabaseClient } from "@supabase/supabase-js";
import { asaasGetPayment, hasAsaasConfigured } from './asaasClient.js';
import { confirmAsaasSubscriptionPayment } from './asaasSubscription.js';
import {
  efiPixGetCob,
  resolveEfiPixEnv,
  type EfiPixEnv,
} from "./efiPixApi.js";
import { normalizeBillingCycle } from "./plansCatalog.js";
import {
  normalizePaymentStatus,
  paymentEventKey,
  recordPaymentEvent,
} from "./paymentEvents.js";

import {confirmEfiPixSubscriptionPayment} from './efiPixSubscription.js';

type PendingPixRow = {
  id: string;
  efi_pix_txid: string;
  billing_cycle?: string | null;
  pending_billing_cycle?: string | null;
  last_activated_charge_id?: string | null;
  updated_at?: string | null;
};

type ReconcileDeps = {
  resolveEnv: () => EfiPixEnv | null;
  getCharge: typeof efiPixGetCob;
  confirm: typeof confirmEfiPixSubscriptionPayment;
  record: typeof recordPaymentEvent;
};

const defaultDeps: ReconcileDeps = {
  resolveEnv: resolveEfiPixEnv,
  getCharge: efiPixGetCob,
  confirm: confirmEfiPixSubscriptionPayment,
  record: recordPaymentEvent,
};

/**
 * Segunda linha de confirmação do Pix.
 *
 * O webhook continua sendo o caminho instantâneo. Este reconciliador consulta
 * apenas cobranças ainda pendentes, de modo que um pagamento também libera a
 * conta quando o navegador foi fechado ou a entrega do webhook sofreu atraso.
 */
export async function reconcilePendingEfiPixPayments(
  sb: SupabaseClient,
  options?: { maxBatch?: number; deps?: Partial<ReconcileDeps> }
) {
  const deps = { ...defaultDeps, ...(options?.deps || {}) };
  const env = deps.resolveEnv();
  if (!env && !hasAsaasConfigured()) {
    return { configured: false, scanned: 0, activated: 0, pending: 0, failed: 0 };
  }

  const maxBatch = Math.min(50, Math.max(1, options?.maxBatch || 20));
  const { data, error } = await sb
    .from("subscriptions")
    .select("id, efi_pix_txid, billing_cycle, pending_billing_cycle, last_activated_charge_id, updated_at")
    .not("efi_pix_txid", "is", null)
    .not("pending_billing_cycle", "is", null)
    .limit(maxBatch);
  if (error) throw error;

  const rows = (data || []) as PendingPixRow[];
  let activated = 0;
  let pending = 0;
  let failed = 0;

  for (const row of rows) {
    const txid = String(row.efi_pix_txid || "").trim();
    if (!txid || String(row.last_activated_charge_id || "") === `pix:${txid}`) continue;
    const billingCycle = normalizeBillingCycle(row.pending_billing_cycle || row.billing_cycle);

    // Consult the bank before expiring a charge: WhatsApp Pix remains valid for 3 days.
    const rowAgeMs=row.updated_at?Date.now()-new Date(row.updated_at).getTime():0;

    try {
      if (txid.startsWith('pay_')) {
        const payment = await asaasGetPayment(txid);
        const confirmation = await confirmAsaasSubscriptionPayment(sb, payment, row.id);
        if (confirmation.paid) activated += 1;
        else pending += 1;
        continue;
      }
      // Legacy Stripe payment IDs must never be sent to Efí.
      if (!env || txid.startsWith('pi_')) continue;
      const charge = await deps.getCharge(env, txid);
      if (charge.paid) {
        await deps.confirm(sb,txid,{expectedTenantId:row.id,source:'scheduled_reconcile',verifyBank:async()=>charge});
        activated += 1;
      } else {
        const normalizedStatus = normalizePaymentStatus(charge.status);
        const chargeAgeMs = charge.createdAt ? Date.now() - new Date(charge.createdAt).getTime() : rowAgeMs;
        const maxAgeMs = (charge.expirationSeconds || 86400) * 1000;
        const isExpired = normalizedStatus === "expired" || normalizedStatus === "cancelled" || chargeAgeMs > maxAgeMs;

        if (isExpired) {
          const { error: clearError } = await sb
            .from("subscriptions")
            .update({ pending_billing_cycle: null, updated_at: new Date().toISOString() })
            .eq("id", row.id)
            .eq("efi_pix_txid", txid);
          if (clearError) throw clearError;

          await deps.record(sb, {
            provider: "efi_pix",
            externalId: paymentEventKey([txid, "status", "expired"]),
            tenantId: row.id,
            eventType: "pix_expired",
            status: "expired",
            paymentMethod: "pix",
            billingCycle,
            chargeId: txid,
            message: "Cobrança PIX expirada.",
            metadata: { providerStatus: charge.status, source: "scheduled_reconcile" },
          });
        }
        pending += 1;
      }
    } catch (error) {
      failed += 1;
      console.warn(`[EFI PIX RECONCILE] txid=${txid}:`, error);
    }
  }

  return {
    configured: true,
    scanned: rows.length,
    activated,
    pending,
    failed,
  };
}
