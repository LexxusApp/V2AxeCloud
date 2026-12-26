import type { Express, Request, Response } from 'express';
import { randomUUID } from 'node:crypto';
import type { AdminConsoleRouteDeps } from './adminConsoleDeps.js';
import { getBearerToken } from './requireAuth.js';
import { logEvent } from './auditLog.js';
import { validateMaintenanceNotice, MaintenanceNoticeValidationError, type MaintenanceNotice } from '../../lib/maintenanceNotice.js';

export const MAINTENANCE_SETTING_ID = 'system_maintenance_notice';
type AdminGuard = (req: Request, res: Response) => Promise<{ user: { id: string; email?: string | null } } | null>;

export function registerMaintenanceNoticeRoutes(app: Express, deps: Pick<AdminConsoleRouteDeps, 'supabaseAdmin' | 'verifyUser'>, requireAdmin: AdminGuard) {
  let cache: { notice: MaintenanceNotice | null; expires: number } | null = null;
  let pending: Promise<MaintenanceNotice | null> | null = null;
  const load = async (fresh = false): Promise<MaintenanceNotice | null> => {
    if (!fresh && cache && cache.expires > Date.now()) return cache.notice;
    if (!fresh && pending) return pending;
    const task = (async () => {
      const { data, error } = await deps.supabaseAdmin.from('global_settings').select('data').eq('id', MAINTENANCE_SETTING_ID).maybeSingle();
      if (error) throw error;
      const notice = (data?.data as MaintenanceNotice | undefined) || null;
      cache = { notice, expires: Date.now() + 5_000 };
      return notice;
    })();
    pending = task;
    try { return await task; } finally { if (pending === task) pending = null; }
  };
  const save = async (notice: MaintenanceNotice) => {
    const { error } = await deps.supabaseAdmin.from('global_settings').upsert({ id: MAINTENANCE_SETTING_ID, data: notice, updated_at: notice.updatedAt }, { onConflict: 'id' });
    if (error) throw error;
    cache = { notice, expires: Date.now() + 5_000 };
  };
  const audit = (req: Request, user: { id: string; email?: string | null }, notice: MaintenanceNotice) => {
    void logEvent(deps.supabaseAdmin, { eventType: notice.published ? 'system.maintenance_notice.published' : 'system.maintenance_notice.ended', userId: user.id, userEmail: user.email, targetType: 'global_settings', targetId: MAINTENANCE_SETTING_ID, description: notice.published ? 'Aviso de manutenção publicado ou atualizado para todos os terreiros.' : 'Aviso de manutenção encerrado pelo admin.', metadata: { ...notice }, req });
  };
  const noCache = (_req: Request, res: Response, next: () => void) => { res.setHeader('Cache-Control', 'private, no-store, max-age=0'); next(); };

  app.get('/api/system/maintenance-notice', noCache, async (req, res) => {
    const token = getBearerToken(req);
    if (!token) return res.status(401).json({ error: 'Não autorizado.' });
    try {
      const { user, error } = await deps.verifyUser(token);
      if (error || !user) return res.status(401).json({ error: 'Sessão inválida.' });
      const notice = await load();
      return res.json({ notice: notice?.published && Date.parse(notice.visibleUntil) > Date.now() ? notice : null, serverNow: new Date().toISOString() });
    } catch { return res.status(503).json({ error: 'Não foi possível consultar o aviso do sistema.' }); }
  });
  app.get('/api/admin-console/maintenance-notice', noCache, async (req, res) => {
    if (!await requireAdmin(req, res)) return;
    try { return res.json({ notice: await load(true), serverNow: new Date().toISOString() }); }
    catch { return res.status(503).json({ error: 'Não foi possível carregar o aviso. Tente novamente.' }); }
  });
  app.post('/api/admin-console/maintenance-notice', noCache, async (req, res) => {
    const ctx = await requireAdmin(req, res);
    if (!ctx) return;
    try {
      const value = validateMaintenanceNotice(req.body);
      const notice = { ...value, revision: randomUUID(), updatedAt: new Date().toISOString() };
      await save(notice); audit(req, ctx.user, notice);
      return res.json({ notice });
    } catch (error) {
      return res.status(error instanceof MaintenanceNoticeValidationError ? 400 : 503).json({ error: error instanceof MaintenanceNoticeValidationError ? error.message : 'Não foi possível publicar o aviso. Nenhuma confirmação foi recebida.' });
    }
  });
  app.post('/api/admin-console/maintenance-notice/end', noCache, async (req, res) => {
    const ctx = await requireAdmin(req, res);
    if (!ctx) return;
    try {
      const previous = await load(true);
      if (!previous) return res.json({ notice: null });
      const notice = { ...previous, published: false, revision: randomUUID(), updatedAt: new Date().toISOString() };
      await save(notice); audit(req, ctx.user, notice);
      return res.json({ notice });
    } catch { return res.status(503).json({ error: 'Não foi possível encerrar o aviso. Tente novamente.' }); }
  });
}
