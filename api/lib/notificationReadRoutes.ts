import type { Express, Request, Response } from 'express';
import type { SupabaseClient } from '@supabase/supabase-js';
import { requireTenantReadAccess } from './secureRoutes.js';
import { assertZeladorOrGlobalAdmin } from './tenantAccess.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RECEIPT_TYPES = new Set(['enviado', 'aceito', 'rejeitado', 'encerrado']);

export function registerNotificationReadRoutes(app: Express, db: SupabaseClient) {
  async function authorize(req: Request, res: Response) {
    const access = await requireTenantReadAccess(db, req, res, req.body?.tenantId || req.query.tenantId);
    if (!access) return null;
    if (!(await assertZeladorOrGlobalAdmin(db, access.user, access.tenantId))) {
      res.status(403).json({ error: 'Acesso restrito à zeladoria.' });
      return null;
    }
    res.setHeader('Cache-Control', 'private, no-store');
    return access;
  }

  app.get('/api/notifications/read-state', async (req, res) => {
    const access = await authorize(req, res);
    if (!access) return;
    try {
      const { data, error } = await db.from('notification_read_receipts')
        .select('notification_key').eq('user_id', access.user.id).eq('tenant_id', access.tenantId)
        .order('read_at', { ascending: false }).limit(5000);
      if (error) throw error;
      return res.json({ data: data || [] });
    } catch {
      return res.status(503).json({ error: 'Não foi possível consultar as leituras dos avisos.' });
    }
  });

  // Plain UUIDs retain the existing notification endpoint and its response.
  app.patch('/api/notifications/:id/read', async (req, res, next) => {
    const key = String(req.params.id);
    if (UUID.test(key)) return next();
    const access = await authorize(req, res);
    if (!access) return;
    const [kind, id, eventType, extra] = key.split(':');
    if (!UUID.test(id || '') || extra ||
        !['aviso', 'suporte', 'comprovante'].includes(kind) ||
        (kind === 'comprovante' ? !RECEIPT_TYPES.has(eventType) : Boolean(eventType))) {
      return res.status(400).json({ error: 'Identificador de notificação inválido.' });
    }
    try {
      if (kind === 'aviso') {
        const profiles = await db.from('perfil_lider').select('id,tenant_id')
          .or(`id.eq.${access.tenantId},tenant_id.eq.${access.tenantId}`);
        if (profiles.error) throw profiles.error;
        const refs = [...new Set([access.tenantId, ...(profiles.data || []).flatMap(p => [p.id, p.tenant_id])].filter(Boolean))];
        const result = await db.from('notificacoes').update({ lida: true })
          .eq('id', id).in('tenant_id', refs).select('id,lida').maybeSingle();
        if (result.error) throw result.error;
        if (!result.data) return res.status(404).json({ error: 'Notificação não encontrada.' });
        if (!result.data.lida) throw new Error('Read was not confirmed');
        return res.json({ success: true });
      }

      let visible = false;
      if (kind === 'suporte') {
        const result = await db.from('support_messages')
          .select('id,support_tickets!inner(owner_id)').eq('id', id)
          .eq('author_role', 'support').eq('support_tickets.owner_id', access.user.id).maybeSingle();
        if (result.error) throw result.error;
        visible = Boolean(result.data);
      } else {
        const result = await db.from('mensalidade_comprovante_eventos').select('id')
          .eq('envio_id', id).eq('tipo', eventType).eq('tenant_id', access.tenantId).limit(1).maybeSingle();
        if (result.error) throw result.error;
        visible = Boolean(result.data);
      }
      if (!visible) return res.status(404).json({ error: 'Notificação não encontrada.' });
      const saved = await db.from('notification_read_receipts').upsert({
        user_id: access.user.id, tenant_id: access.tenantId, notification_key: key,
      }, { onConflict: 'user_id,tenant_id,notification_key' }).select('notification_key').single();
      if (saved.error || saved.data?.notification_key !== key) throw saved.error || new Error('Read was not confirmed');
      return res.json({ success: true });
    } catch {
      return res.status(503).json({ error: 'Não foi possível confirmar a leitura deste aviso.' });
    }
  });
}
