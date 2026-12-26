import type { SupabaseClient } from '@supabase/supabase-js';
import { nightModeState, NIGHT_TIME_ZONE } from '../../lib/nightMode.js';
import { resolveLeaderId } from './tenantAccess.js';
import { sendGiraDispatchSummaryWhatsApp } from './giraDispatchSummaryWhatsApp.js';

const dateInBrasilia = new Intl.DateTimeFormat('en-CA', {
  timeZone: NIGHT_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
});

type Notice = {
  tenant_id: string | null;
  tracking: { metadata?: { eventId?: string } };
  created_at: string;
  available_at: string;
  finished_at: string | null;
  status: string;
  external_id: string | null;
};

export function completedNightGiraBatches(rows: Notice[], since: string) {
  const groups = new Map<string, { tenantId: string; eventId: string; notices: Notice[] }>();
  for (const notice of rows) {
    const tenantId = notice.tenant_id;
    const eventId = notice.tracking?.metadata?.eventId;
    if (!tenantId || !eventId) continue;
    const release = nightModeState(new Date(notice.created_at)).nextDispatchAt || notice.available_at;
    const key = `night-gira-summary:${tenantId}:${eventId}:${dateInBrasilia.format(new Date(release))}`;
    const group = groups.get(key) || { tenantId, eventId, notices: [] };
    group.notices.push(notice);
    groups.set(key, group);
  }
  return [...groups.entries()].filter(([, group]) =>
    !group.notices.some(row => row.status === 'pending' || row.status === 'processing')
    && group.notices.some(row => row.finished_at && Date.parse(row.finished_at) >= Date.parse(since))
    && group.notices.some(row => row.status !== 'cancelled'),
  );
}

export async function sendCompletedNightGiraSummaries(
  sb: SupabaseClient,
  options: { now?: Date; only?: { tenantId: string; eventId: string } } = {},
) {
  const now = options.now || new Date();
  if (nightModeState(now).active) return { sent: 0, skipped: 0, failed: 0 };
  const day = dateInBrasilia.format(now);
  const since = new Date(`${day}T08:00:00-03:00`).toISOString();
  const earliest = new Date(Date.parse(since) - 48 * 3600_000).toISOString();
  const pageSize = 1000;
  const rows: Notice[] = [];
  for (let offset = 0; ; offset += pageSize) {
    let query = sb.from('night_outbound_queue')
      .select('tenant_id,tracking,created_at,available_at,finished_at,status,external_id')
      .eq('source', 'aviso_gira').gte('created_at', earliest);
    if (options.only) query = query.eq('tenant_id', options.only.tenantId)
      .eq('tracking->metadata->>eventId', options.only.eventId);
    const { data, error } = await query.order('id').range(offset, offset + pageSize - 1);
    if (error) throw error;
    rows.push(...data);
    if (data.length < pageSize) break;
  }

  const result = { sent: 0, skipped: 0, failed: 0 };
  for (const [key, { tenantId, eventId, notices }] of completedNightGiraBatches(rows, since)) {
    try {
      const { data: recorded, error: trackingError } = await sb.from('whatsapp_deliveries')
        .select('id').eq('idempotency_key', key).maybeSingle();
      if (trackingError) throw trackingError;
      if (recorded) { result.skipped++; continue; }

      const { data: event, error: eventError } = await sb.from('calendario_axe')
        .select('titulo,data,hora,tenant_id,lider_id').eq('id', eventId).maybeSingle();
      if (eventError) throw eventError;
      if (!event || ![event.tenant_id, event.lider_id].includes(tenantId)) { result.skipped++; continue; }

      const ids = [...new Set(notices.filter(row => row.status === 'sent' && row.external_id).map(row => row.external_id!))];
      const failures = notices.filter(row => row.status === 'failed').length;
      let delivered = 0;
      let rejected = 0;
      if (ids.length) {
        const { data, error } = await sb.from('whatsapp_deliveries')
          .select('status').eq('tenant_id', tenantId).in('external_id', ids);
        if (error) throw error;
        delivered = data.filter(row => ['delivered', 'read'].includes(row.status)).length;
        rejected = data.filter(row => row.status === 'failed').length;
      }
      const unknown = notices.filter(row => row.status === 'unknown').length;
      const eligible = ids.length + failures + unknown;
      if (!eligible) { result.skipped++; continue; }
      const sent = await sendGiraDispatchSummaryWhatsApp(sb, {
        tenantId,
        leaderId: await resolveLeaderId(sb, tenantId),
        eventoRotulo: `${event.titulo} — ${String(event.data).slice(0, 10).split('-').reverse().join('/')} ${String(event.hora || '').slice(0, 5)}`.trim(),
        externalIds: ids,
        apiErrors: failures,
        eligible,
        dispatchStatus: 'sent',
        idempotencyKey: key,
        stats: { enviados: ids.length, entregues: delivered, falhas: failures + rejected,
          pendentes: ids.length - delivered - rejected + unknown, eligible },
      });
      if (sent.sent && sent.reason !== 'night-queued') result.sent++;
      else { result.failed++; console.warn('[night-gira-summary]', key, sent.reason); }
    } catch (error) {
      result.failed++;
      console.warn('[night-gira-summary]', key, error instanceof Error ? error.message : error);
    }
  }
  return result;
}
