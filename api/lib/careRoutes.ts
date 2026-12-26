import * as presence from './presencePilot.js';
import { createHmac, randomUUID } from 'node:crypto';
import type { Express, Request, Response } from 'express';
import type { SupabaseClient, User } from '@supabase/supabase-js';
import { careActionPermission, careErrorMessage, careErrorStatus, isCareAction, isCarePilotTenant, isPortalAction, CARE_PORTAL_PATH } from '../../lib/care.js';
import { publicFormRateLimit, sensitiveActionRateLimit } from './rateLimit.js';
import { requireAuthOrRespond } from './requireAuth.js';
import { readActiveDelegation } from './delegatedAccess.js';
import { grantAllows } from '../../lib/delegatedPolicy.js';
import { resolveClientIp } from './clientIp.js';
import { normalizeBrazilMsisdn } from './welcomeMessage.js';
import {
  clearCarePortalCookie, consumeCareOtp, requestCareOtp, resolveCarePortalSession,
  revokeCarePortalSession, setCarePortalCookie, type CareOtpDependencies, type CarePortalIdentity,
} from './carePortalAuth.js';

type Dependencies = {
  supabaseAdmin: SupabaseClient;
  verifyUser?: (token: string) => Promise<{ user: User | null; error: Error | null }>;
  otp?: CareOtpDependencies;
  now?: () => number;
};
type CareUser = { id: string; email?: string | null };
type Grant = { manage: boolean; manage_write: boolean; records: boolean; records_manage: boolean; finance: boolean; finance_manage: boolean; owner: boolean };
type JsonObject = Record<string, unknown>;

const ACTION_MUTABLE_FIELDS: Record<string, readonly string[]> = {
  'appointment.book': ['service_id', 'quote_id', 'starts_at', 'return_of'],
  'appointment.reschedule': ['id', 'version', 'starts_at'],
  'appointment.cancel': ['id', 'version', 'reason'],
  'quote.approve': ['id', 'version'],
  'quote.reject': ['id', 'version', 'reason'],
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ISO_DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/;
const GENERIC_OTP_MESSAGE = 'Se houver cadastro elegível, um código foi enviado por WhatsApp.';

function object(value: unknown): JsonObject | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as JsonObject : null;
}

function privateJson(res: Response): void {
  res.setHeader('Cache-Control', 'private, no-store, must-revalidate');
  res.setHeader('Pragma', 'no-cache');
}

function careFailure(res: Response, error: unknown): void {
  const status = careErrorStatus(error);
  if (status >= 500) console.error('[care]', String((error as { code?: unknown } | null)?.code || 'operation_failed'));
  res.status(status).json({ error: careErrorMessage(error) });
}

function hasLevel(value: unknown, level: 'visualizar' | 'gerenciar'): boolean {
  return value === 'gerenciar' || (level === 'visualizar' && value === 'visualizar');
}

async function resolveGrant(sb: SupabaseClient, userId: string, tenantId: string): Promise<Grant | null> {
  if (!isCarePilotTenant(tenantId)) return null;
  if (userId === tenantId) return { owner: true, manage: true, manage_write: true, records: true, records_manage: true, finance: true, finance_manage: true };
  const grant = await readActiveDelegation(sb, userId, tenantId);
  if (!grant) return null;
  const permissions = grant.permissoes as Record<string, unknown>;
  const result = {
    owner: false,
    manage: hasLevel(permissions.care, 'visualizar'),
    manage_write: permissions.care === 'gerenciar',
    records: hasLevel(permissions.care_records, 'visualizar'),
    records_manage: permissions.care_records === 'gerenciar',
    finance: hasLevel(permissions.finance, 'visualizar'),
    finance_manage: permissions.finance === 'gerenciar',
  };
  return result.manage || result.records || result.finance ? result : null;
}

async function requireCareAccess(
  sb: SupabaseClient,
  user: CareUser,
  tenantId: string,
  capability: 'manage' | 'records' | 'finance' | 'any' | 'care' | 'care_records',
  level: 'visualizar' | 'gerenciar' = 'visualizar',
): Promise<Grant | null> {
  const grant = await resolveGrant(sb, user.id, tenantId);
  if (!grant) return null;
  const key = capability === 'care' ? 'manage' : capability === 'care_records' ? 'records' : capability;
  const allowed = key === 'any'
    ? grant.manage || grant.records || grant.finance
    : level === 'visualizar' ? grant[key] : grant.owner || (key === 'manage' ? grant.manage_write : key === 'records' ? grant.records_manage : grant.finance_manage);
  return allowed ? grant : null;
}

async function hasDelegatedLevel(sb: SupabaseClient, userId: string, tenantId: string, capability: string, level: 'visualizar' | 'gerenciar'): Promise<boolean> {
  const grant = await readActiveDelegation(sb, userId, tenantId);
  return Boolean(grant && grantAllows(grant.permissoes, capability, level));
}

function tenantFrom(req: Request): string {
  return String(req.query.tenantId || req.body?.tenantId || '').trim().toLowerCase();
}

async function authenticate(sb: SupabaseClient, req: Request, res: Response, verifyUser?: Dependencies['verifyUser']): Promise<CareUser | null> {
  if (verifyUser) {
    const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
    if (!token) { res.status(401).json({ error: 'Entre na sua conta para continuar.' }); return null; }
    const result = await verifyUser(token);
    if (!result.user || result.error) { res.status(401).json({ error: 'Sua sessão expirou. Entre novamente.' }); return null; }
    return result.user;
  }
  const user = await requireAuthOrRespond(sb, req, res);
  return user ? { id: user.id, email: user.email } : null;
}

function assertSameOrigin(req: Request): boolean {
  const origin = String(req.headers.origin || '').trim();
  if (!origin) return false;
  try {
    const parsed = new URL(origin);
    const hostname = String(req.headers.host || '').toLowerCase();
    if (!hostname || parsed.host.toLowerCase() !== hostname) return false;
    if (parsed.protocol === 'https:') return true;
    return process.env.NODE_ENV !== 'production' && parsed.protocol === 'http:' && /^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(parsed.host);
  } catch { return false; }
}

function requireJson(req: Request): boolean {
  return String(req.headers['content-type'] || '').toLowerCase().includes('application/json');
}

function hashRequestIp(ip: string, tenantId: string): string {
  const key = String(process.env.CARE_OTP_HMAC_SECRET || process.env.WA_META_APP_SECRET || process.env.META_APP_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (key.length < 32) throw new Error('A chave do servidor para o portal está indisponível.');
  return createHmac('sha256', key).update(`care-ip:${tenantId}:${ip}`).digest('hex');
}

function portalPerson(identity: CarePortalIdentity) {
  return { id: identity.id, name: identity.name, phone: identity.phone, email: identity.email || null };
}

function pickArray(value: unknown, fields: readonly string[]): JsonObject[] {
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is JsonObject => Boolean(object(entry))).map((entry) => {
    const out: JsonObject = {};
    for (const key of fields) if (entry[key] !== undefined) out[key] = entry[key];
    return out;
  });
}

function sanitizePortalOverview(raw: unknown, identity: CarePortalIdentity) {
  const input = object(raw) || {};
  return {
    person: portalPerson(identity),
    appointments: pickArray(input.appointments, ['id', 'service_id', 'starts_at', 'ends_at', 'status', 'version', 'service_name']),
    quotes: pickArray(input.quotes, ['id', 'version', 'status', 'guidance', 'expires_at', 'total_cents', 'items']).map((quote) => ({
      ...quote,
      items: pickArray(quote.items, ['name', 'quantity', 'unit_price_cents']),
    })),
    charges: pickArray(input.charges, ['id', 'appointment_id', 'quote_id', 'amount_cents', 'status', 'paid_at']),
    guidance: pickArray(input.guidance, ['id', 'appointment_id', 'guidance', 'created_at']),
  };
}

function sanitizePublic(raw: unknown) {
  const input = object(raw) || {};
  const house = object(input.house) || {};
  const settings = object(input.settings) || {};
  return {
    house: { name: String(house.name || 'Terreiro') },
    services: pickArray(input.services, ['id', 'name', 'description', 'duration_minutes', 'price_cents', 'public_booking', 'version']),
    settings: {
      timezone: String(settings.timezone || 'America/Sao_Paulo'),
      weekly_hours: Array.isArray(settings.weekly_hours) ? settings.weekly_hours.filter((item) => {
        const row = object(item);
        return row && Number.isInteger(row.weekday) && Number(row.weekday) >= 0 && Number(row.weekday) <= 6 && typeof row.start === 'string' && typeof row.end === 'string';
      }).map((item) => ({ weekday: Number((item as JsonObject).weekday), start: String((item as JsonObject).start), end: String((item as JsonObject).end) })) : [],
    },
  };
}

function zonedParts(timestamp: Date, timezone: string) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(timestamp);
  const result: Record<string, number> = {};
  for (const part of parts) if (part.type !== 'literal') result[part.type] = Number(part.value);
  return result;
}

function zonedWallTime(date: string, time: string, timezone: string): Date | null {
  const target = Date.parse(`${date}T${time}:00Z`);
  if (!Number.isFinite(target)) return null;
  let candidate = target;
  for (let i = 0; i < 3; i += 1) {
    const parts = zonedParts(new Date(candidate), timezone);
    const shown = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
    const delta = target - shown;
    if (delta === 0) break;
    candidate += delta;
  }
  const result = new Date(candidate);
  const check = zonedParts(result, timezone);
  const [hour, minute] = time.split(':').map(Number);
  if (check.year !== Number(date.slice(0, 4)) || check.month !== Number(date.slice(5, 7)) || check.day !== Number(date.slice(8, 10)) || check.hour !== hour || check.minute !== minute) return null;
  return result;
}

function localDateAt(date: Date, timezone: string): string {
  const p = zonedParts(date, timezone);
  return `${String(p.year).padStart(4, '0')}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}

function addLocalDays(date: string, amount: number): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + amount);
  return d.toISOString().slice(0, 10);
}

export function calculateCareSlots(options: {
  from: Date; to: Date; timezone: string; durationMinutes: number;
  weeklyHours: Array<{ weekday: number; start: string; end: string }>;
  busy: Array<{ starts_at: string; ends_at: string }>;
  now?: Date;
  stepMinutes?: number;
  maxSlots?: number;
}): Array<{ starts_at: string; ends_at: string }> {
  const { from, to, timezone } = options;
  if (!Number.isFinite(from.getTime()) || !Number.isFinite(to.getTime()) || to <= from || to.getTime() - from.getTime() > 14 * 86_400_000 || options.durationMinutes < 1 || options.durationMinutes > 480) return [];
  const step = options.stepMinutes || 15;
  if (!Number.isInteger(step) || step < 5 || step > 60) return [];
  const occupied = options.busy.flatMap((row) => {
    const start = Date.parse(row.starts_at), end = Date.parse(row.ends_at);
    return Number.isFinite(start) && Number.isFinite(end) && end > start ? [{ start, end }] : [];
  });
  const lower = from.getTime(), upper = to.getTime();
  const now = (options.now || new Date()).getTime();
  const firstDate = localDateAt(from, timezone), lastDate = localDateAt(to, timezone);
  const slots: Array<{ starts_at: string; ends_at: string }> = [];
  for (let date = firstDate, dayCount = 0; date <= lastDate && dayCount < 16; date = addLocalDays(date, 1), dayCount += 1) {
    const weekday = new Date(`${date}T12:00:00Z`).getUTCDay();
    for (const hours of options.weeklyHours.filter((row) => row.weekday === weekday)) {
      if (!/^\d{2}:\d{2}$/.test(hours.start) || !/^\d{2}:\d{2}$/.test(hours.end)) continue;
      const [startHour, startMinute] = hours.start.split(':').map(Number), [endHour, endMinute] = hours.end.split(':').map(Number);
      if (startHour > 23 || endHour > 24 || startMinute > 59 || endMinute > 59) continue;
      const fromMinutes = startHour * 60 + startMinute, toMinutes = endHour * 60 + endMinute;
      if (toMinutes <= fromMinutes) continue;
      for (let minute = fromMinutes; minute + options.durationMinutes <= toMinutes; minute += step) {
        const startLabel = `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
        const endMinute = minute + options.durationMinutes;
        const endLabel = `${String(Math.floor(endMinute / 60)).padStart(2, '0')}:${String(endMinute % 60).padStart(2, '0')}`;
        const start = zonedWallTime(date, startLabel, timezone);
        const end = endLabel.startsWith('24:') ? zonedWallTime(addLocalDays(date, 1), `00:${endLabel.slice(3)}`, timezone) : zonedWallTime(date, endLabel, timezone);
        if (!start || !end) continue;
        const startsAt = start.getTime(), endsAt = end.getTime();
        if (startsAt < lower || startsAt > upper || startsAt <= now || occupied.some((item) => startsAt < item.end && endsAt > item.start)) continue;
        slots.push({ starts_at: start.toISOString(), ends_at: end.toISOString() });
        if (slots.length >= (options.maxSlots || 500)) return slots;
      }
    }
  }
  return slots;
}

function allowedPortalInput(action: string, input: unknown): JsonObject {
  const source = object(input);
  if (!source) throw Object.assign(new Error('Confira os dados enviados.'), { status: 400 });
  const allowed = ACTION_MUTABLE_FIELDS[action];
  if (!allowed) throw Object.assign(new Error('Operação indisponível no portal.'), { status: 403 });
  const result: JsonObject = {};
  for (const key of allowed) if (source[key] !== undefined) result[key] = source[key];
  if (['appointment.reschedule', 'appointment.cancel', 'quote.approve', 'quote.reject'].includes(action) && !UUID.test(String(result.id || ''))) throw Object.assign(new Error('Registro inválido.'), { status: 400 });
  if (action.includes('reschedule') && (typeof result.starts_at !== 'string' || !ISO_DATETIME.test(result.starts_at) || !Number.isFinite(Date.parse(result.starts_at)))) throw Object.assign(new Error('Horário inválido.'), { status: 400 });
  if (result.version !== undefined && (!Number.isSafeInteger(Number(result.version)) || Number(result.version) < 1)) throw Object.assign(new Error('Versão inválida.'), { status: 400 });
  if (['appointment.cancel', 'quote.reject'].includes(action) && result.reason !== undefined && (typeof result.reason !== 'string' || result.reason.length > 500)) throw Object.assign(new Error('Motivo inválido.'), { status: 400 });
  return result;
}

async function readCare(sb: SupabaseClient, actor: string | null, tenantId: string, resource: string, id: string | null = null, person: string | null = null) {
  const { data, error } = await sb.rpc('care_read', { p_actor: actor, p_tenant: tenantId, p_resource: resource, p_id: id, p_person: person });
  if (error) throw error;
  return data;
}

async function mutateCare(sb: SupabaseClient, actor: string | null, tenantId: string, action: string, input: JsonObject, requestId?: string, person: string | null = null) {
  if (!requestId || !UUID.test(requestId)) throw Object.assign(new Error('Identifique a operação antes de salvar.'), {status:400});
  const { data, error } = await sb.rpc('care_mutate', {
    p_actor: actor,
    p_tenant: tenantId,
    p_request: requestId,
    p_action: action,
    p_input: input,
    p_person: person,
  });
  if (error) throw error;
  return data;
}

async function portalSessionOrRespond(sb: SupabaseClient, req: Request, res: Response, tenantId: string, now: number) {
  try {
    const resolved = await resolveCarePortalSession(sb, req, tenantId, now);
    if (!resolved) { res.status(401).json({ error: 'Sua sessão expirou. Solicite um novo código de acesso.' }); return null; }
    return resolved;
  } catch (error) { careFailure(res, error); return null; }
}

export function registerCareRoutes(app: Express, { supabaseAdmin, verifyUser, otp = {}, now = Date.now }: Dependencies): void {
  app.get('/api/v1/consultas/stock-balances',async(req,res)=>{
    privateJson(res);
    try{const user=await authenticate(supabaseAdmin,req,res,verifyUser);if(!user)return;
      const tenantId=tenantFrom(req);if(!isCarePilotTenant(tenantId))return res.status(403).json({error:'Casa fora do piloto.'});
      return res.json({data:await readCare(supabaseAdmin,user.id,tenantId,'stock')});
    }catch(error){careFailure(res,error);}
  });
  function presenceFailure(res: Response,e:unknown){
    if(e instanceof presence.PresenceError)return res.status(e.status).json({error:e.message});
    return careFailure(res,e);
  }
  app.all('/api/v1/presenca-publica', async (req,res)=>{
    privateJson(res);
    try {
      const user=await authenticate(supabaseAdmin,req,res,verifyUser);
      if(!user)return;
      const tenant=tenantFrom(req);
      if(!isCarePilotTenant(tenant)||tenant!==user.id)return res.status(403).json({error:'Área restrita ao titular da casa piloto.'});
      if(!['GET','POST'].includes(req.method))return res.sendStatus(405);
      if(req.method==='POST'&&req.body?.action==='join')return res.json(await presence.join(supabaseAdmin,req.body.id));
      const [agenda,overview]=await Promise.all([presence.events(supabaseAdmin),readCare(supabaseAdmin,user.id,tenant,'overview')]);
      if(req.method==='POST'){
        if(req.body?.action==='resolve')presence.action('',req.body,true);
        else if(req.body?.action==='save')await presence.update(req.body,agenda);
        else return res.status(400).json({error:'Ação indisponível.'});
      }
      return res.json(presence.manager(overview,agenda));
    }catch(e){return presenceFailure(res,e)}
  });
  app.use(CARE_PORTAL_PATH+'/:tenantId/mapa', (_req,res)=>res.status(404).set('Cache-Control','no-store').end());

  app.get('/api/v1/consultas/bootstrap', async (req, res) => {
    privateJson(res);
    try {
      const user = await authenticate(supabaseAdmin, req, res, verifyUser);
      if (!user) return;
      const tenantId = tenantFrom(req);
      if (!isCarePilotTenant(tenantId)) return res.status(403).json({ error: 'Este módulo ainda não está disponível para esta casa.' });
      const grant = await resolveGrant(supabaseAdmin, user.id, tenantId);
      if (!grant) return res.status(403).json({ error: 'Você não tem autorização para acessar esta área.' });
      return res.json(await readCare(supabaseAdmin, user.id, tenantId, 'overview'));
    } catch (error) { careFailure(res, error); }
  });

  app.get('/api/v1/consulentes', async (req, res) => {
    privateJson(res);
    try {
      const user = await authenticate(supabaseAdmin, req, res, verifyUser);
      if (!user) return;
      const tenantId = tenantFrom(req), grant = await requireCareAccess(supabaseAdmin, user, tenantId, 'any');
      if (!grant) return res.status(403).json({ error: 'Você não tem autorização para consultar estas pessoas.' });
      const people = await readCare(supabaseAdmin, user.id, tenantId, 'people');
      return res.json({ data: people });
    } catch (error) { careFailure(res, error); }
  });

  app.post('/api/v1/consulentes', async (req, res) => {
    privateJson(res);
    try {
      const user = await authenticate(supabaseAdmin, req, res, verifyUser);
      if (!user) return;
      const tenantId = tenantFrom(req), grant = await requireCareAccess(supabaseAdmin, user, tenantId, 'manage', 'gerenciar');
      if (!grant) return res.status(403).json({ error: 'Somente a equipe autorizada pode cadastrar pessoas.' });
      const body = object(req.body), input = object(body?.person) || body;
      if (!input) return res.status(400).json({ error: 'Confira os dados enviados.' });
      const data = await mutateCare(supabaseAdmin, user.id, tenantId, 'person.save', input, typeof body?.requestId === 'string' ? body.requestId : undefined);
      return res.status(201).json({ data });
    } catch (error) { careFailure(res, error); }
  });

  app.get('/api/v1/consulentes/:id', async (req, res) => {
    privateJson(res);
    try {
      const user = await authenticate(supabaseAdmin, req, res, verifyUser);
      if (!user) return;
      if (!UUID.test(req.params.id)) return res.status(400).json({ error: 'Identificação inválida.' });
      const tenantId = tenantFrom(req), grant = await requireCareAccess(supabaseAdmin, user, tenantId, 'any');
      if (!grant) return res.status(403).json({ error: 'Você não tem autorização para consultar esta pessoa.' });
      const data = await readCare(supabaseAdmin, user.id, tenantId, 'person', req.params.id);
      return res.json({ data });
    } catch (error) { careFailure(res, error); }
  });

  app.patch('/api/v1/consulentes/:id', async (req, res) => {
    privateJson(res);
    try {
      const user = await authenticate(supabaseAdmin, req, res, verifyUser);
      if (!user) return;
      if (!UUID.test(req.params.id)) return res.status(400).json({ error: 'Identificação inválida.' });
      const tenantId = tenantFrom(req), grant = await requireCareAccess(supabaseAdmin, user, tenantId, 'manage', 'gerenciar');
      if (!grant) return res.status(403).json({ error: 'Somente a equipe autorizada pode atualizar cadastros.' });
      const body = object(req.body), source = object(body?.person) || body;
      if (!source) return res.status(400).json({ error: 'Confira os dados enviados.' });
      const data = await mutateCare(supabaseAdmin, user.id, tenantId, 'person.save', { ...source, id: req.params.id }, typeof body?.requestId === 'string' ? body.requestId : undefined);
      return res.json({ data });
    } catch (error) { careFailure(res, error); }
  });

  app.get('/api/v1/consulentes/:id/prontuario', async (req, res) => {
    privateJson(res);
    try {
      const user = await authenticate(supabaseAdmin, req, res, verifyUser);
      if (!user) return;
      if (!UUID.test(req.params.id)) return res.status(400).json({ error: 'Identificação inválida.' });
      const tenantId = tenantFrom(req), grant = await requireCareAccess(supabaseAdmin, user, tenantId, 'records');
      if (!grant) return res.status(403).json({ error: 'O prontuário exige uma autorização própria.' });
      const data = await readCare(supabaseAdmin, user.id, tenantId, 'notes', req.params.id);
      return res.json({ data });
    } catch (error) { careFailure(res, error); }
  });

  app.post('/api/v1/consulentes/:id/prontuario', async (req, res) => {
    privateJson(res);
    try {
      const user = await authenticate(supabaseAdmin, req, res, verifyUser);
      if (!user) return;
      if (!UUID.test(req.params.id)) return res.status(400).json({ error: 'Identificação inválida.' });
      const tenantId = tenantFrom(req), grant = await requireCareAccess(supabaseAdmin, user, tenantId, 'records', 'gerenciar');
      if (!grant) return res.status(403).json({ error: 'Somente pessoas autorizadas podem registrar no prontuário.' });
      const body = object(req.body), source = object(body?.note) || body;
      if (!source) return res.status(400).json({ error: 'Confira os dados enviados.' });
      const data = await mutateCare(supabaseAdmin, user.id, tenantId, 'note.save', { ...source, person_id: req.params.id }, typeof body?.requestId === 'string' ? body.requestId : undefined);
      return res.status(201).json({ data });
    } catch (error) { careFailure(res, error); }
  });

  app.get('/api/v1/consultas/actions', (_req, res) => res.status(405).set('Allow', 'POST').json({ error: 'Método não permitido.' }));
  app.post('/api/v1/consultas/actions', async (req, res) => {
    privateJson(res);
    try {
      const user = await authenticate(supabaseAdmin, req, res, verifyUser);
      if (!user) return;
      const tenantId = tenantFrom(req), body = object(req.body);
      if (!isCarePilotTenant(tenantId)) return res.status(403).json({ error: 'Este módulo ainda não está disponível para esta casa.' });
      if (!body || !isCareAction(body.action) || !object(body.input)) return res.status(400).json({ error: 'Confira a operação solicitada.' });
      const permission = careActionPermission(body.action);
      const grant = await requireCareAccess(supabaseAdmin, user, tenantId, permission, 'gerenciar');
      if (!grant) return res.status(403).json({ error: 'Você não tem autorização para esta operação.' });
      const requestId = typeof body.requestId === 'string' && UUID.test(body.requestId) ? body.requestId : undefined;
      const result = await mutateCare(supabaseAdmin, user.id, tenantId, body.action, body.input as JsonObject, requestId);
      return res.json(result);
    } catch (error) { careFailure(res, error); }
  });

  const portal = `${CARE_PORTAL_PATH}/:tenantId`;
  app.get(`${portal}/public`, async (req, res) => {
    privateJson(res);
    try {
      if (!isCarePilotTenant(req.params.tenantId)) return res.status(404).json({ error: 'Portal não encontrado.' });
      const data = sanitizePublic(await readCare(supabaseAdmin, null, req.params.tenantId, 'public'));
      return res.json(data);
    } catch (error) { careFailure(res, error); }
  });

  app.get(`${portal}/slots`, async (req, res) => {
    privateJson(res);
    try {
      const tenantId = req.params.tenantId, serviceId = String(req.query.serviceId || ''), fromRaw = String(req.query.from || ''), toRaw = String(req.query.to || '');
      if (!isCarePilotTenant(tenantId)) return res.status(404).json({ error: 'Portal não encontrado.' });
      if (!UUID.test(serviceId) || !ISO_DATETIME.test(fromRaw) || !ISO_DATETIME.test(toRaw)) return res.status(400).json({ error: 'Informe o serviço e o período para consultar horários.' });
      const from = new Date(fromRaw), to = new Date(toRaw), nowDate = new Date(now());
      if (to <= from || to.getTime() - from.getTime() > 14 * 86_400_000) return res.status(400).json({ error: 'Consulte um período de até 14 dias.' });
      const { data: service, error: serviceError } = await supabaseAdmin.from('care_services')
        .select('id,duration_minutes,active,public_booking').eq('tenant_id', tenantId).eq('id', serviceId).eq('active', true).eq('public_booking', true).maybeSingle();
      if (serviceError) throw serviceError;
      if (!service) return res.status(404).json({ error: 'Serviço não disponível para agendamento.' });
      const publicData = sanitizePublic(await readCare(supabaseAdmin, null, tenantId, 'public'));
      const [appointments, blocks] = await Promise.all([
        supabaseAdmin.from('care_appointments').select('starts_at,ends_at,status').eq('tenant_id', tenantId).neq('status', 'cancelled').lt('starts_at', to.toISOString()).gt('ends_at', from.toISOString()),
        supabaseAdmin.from('care_blocks').select('starts_at,ends_at').eq('tenant_id', tenantId).lt('starts_at', to.toISOString()).gt('ends_at', from.toISOString()),
      ]);
      if (appointments.error) throw appointments.error;
      if (blocks.error) throw blocks.error;
      const slots = calculateCareSlots({
        from, to, now: nowDate, timezone: publicData.settings.timezone,
        durationMinutes: Number(service.duration_minutes),
        weeklyHours: publicData.settings.weekly_hours,
        busy: [...(appointments.data || []), ...(blocks.data || [])],
      });
      return res.json({ slots });
    } catch (error) { careFailure(res, error); }
  });

  app.post(`${portal}/otp/request`, publicFormRateLimit, async (req, res) => {
    privateJson(res);
    if (!assertSameOrigin(req)) return res.status(403).json({ error: 'Origem da solicitação inválida.' });
    if (!requireJson(req)) return res.status(415).json({ error: 'Envie os dados em JSON.' });
    try {
      const tenantId = req.params.tenantId;
      const ip = resolveClientIp(req);
      const phone = normalizeBrazilMsisdn(String(req.body?.phone || ''));
      if (!ip || !phone || !isCarePilotTenant(tenantId)) return res.json({ success: true, message: GENERIC_OTP_MESSAGE });
      const result = await requestCareOtp(supabaseAdmin, tenantId, `+${phone}`, hashRequestIp(ip, tenantId), otp);
      return res.json({ success: true, message: GENERIC_OTP_MESSAGE });
    } catch (error) {
      if (careErrorStatus(error) >= 500) console.error('[care-otp/request]', String((error as { code?: unknown } | null)?.code || 'delivery_failed'));
      return res.status(503).json({ error: 'Não foi possível enviar o código por WhatsApp. Tente novamente em instantes.' });
    }
  });

  app.post(`${portal}/otp/verify`, sensitiveActionRateLimit, async (req, res) => {
    privateJson(res);
    if (!assertSameOrigin(req)) return res.status(403).json({ error: 'Origem da solicitação inválida.' });
    if (!requireJson(req)) return res.status(415).json({ error: 'Envie os dados em JSON.' });
    try {
      const tenantId = req.params.tenantId;
      const session = await consumeCareOtp(supabaseAdmin, tenantId, req.body?.phone, req.body?.code, { ...otp, now }, req.body?.name);
      if (!session) return res.status(401).json({ error: 'Código inválido ou expirado. Solicite um novo código.' });
      setCarePortalCookie(res, tenantId, session.token);
      const identity = await resolveCarePortalSession(supabaseAdmin, { headers: { cookie: `${`${'axe_care_portal'}_${tenantId}`}=${session.token}` } } as Request, tenantId, now());
      return res.json({ authenticated: true, person: identity ? portalPerson(identity.identity) : { id: session.personId } });
    } catch (error) { careFailure(res, error); }
  });

  app.get(`${portal}/session`, async (req, res) => {
    privateJson(res);
    const resolved = await portalSessionOrRespond(supabaseAdmin, req, res, req.params.tenantId, now());
    if (!resolved) return;
    return res.json({ authenticated: true, person: portalPerson(resolved.identity) });
  });

  app.post(`${portal}/logout`, async (req, res) => {
    privateJson(res);
    if (!assertSameOrigin(req)) return res.status(403).json({ error: 'Origem da solicitação inválida.' });
    if (!requireJson(req)) return res.status(415).json({ error: 'Envie os dados em JSON.' });
    try {
      await revokeCarePortalSession(supabaseAdmin, req, req.params.tenantId, new Date(now()).toISOString());
      clearCarePortalCookie(res, req.params.tenantId);
      return res.json({ success: true });
    } catch (error) { careFailure(res, error); }
  });

  app.get(`${portal}/overview`, async (req, res) => {
    privateJson(res);
    const resolved = await portalSessionOrRespond(supabaseAdmin, req, res, req.params.tenantId, now());
    if (!resolved) return;
    try {
      const raw = await readCare(supabaseAdmin, null, req.params.tenantId, 'portal_overview', null, resolved.session.personId);
      return res.json(sanitizePortalOverview(raw, resolved.identity));
    } catch (error) { careFailure(res, error); }
  });

  app.post(`${portal}/actions`, async (req, res) => {
    privateJson(res);
    if (!assertSameOrigin(req)) return res.status(403).json({ error: 'Origem da solicitação inválida.' });
    if (!requireJson(req)) return res.status(415).json({ error: 'Envie os dados em JSON.' });
    const tenantId = req.params.tenantId;
    if (!isCarePilotTenant(tenantId)) return res.status(404).json({ error: 'Portal não encontrado.' });
    const resolved = await portalSessionOrRespond(supabaseAdmin, req, res, tenantId, now());
    if (!resolved) return;
    try {
      const body = object(req.body);
      if (!body || !isPortalAction(body.action) || !object(body.input)) return res.status(400).json({ error: 'Operação indisponível no portal.' });
      const requestId = typeof body.requestId === 'string' && UUID.test(body.requestId) ? body.requestId : undefined;
      const input = allowedPortalInput(body.action, body.input);
      if (body.action === 'appointment.book') input.person_id = resolved.session.personId;
      const result = await mutateCare(supabaseAdmin, null, tenantId, body.action, input, requestId, resolved.session.personId);
      return res.json(result);
    } catch (error) { careFailure(res, error); }
  });
}

