export const CARE_PILOT_TENANT = 'fad75b91-d2eb-4805-b5a3-c19e8a073bed';
export const CARE_PORTAL_PATH = '/api/v1/portal-consulente';
export const CARE_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const CARE_OTP_TTL_MS = 10 * 60 * 1000;
export const CARE_OTP_RESEND_MS = 60 * 1000;
export const CARE_OTP_MAX_ATTEMPTS = 5;
/** Accept BRL input without mistaking a decimal point for a hundreds multiplier. */
export function parseCareMoney(value:string):number {
  const raw=value.trim();let normalized:string;
  if(raw.includes(',')){
    if(!/^(?:\d{1,3}(?:\.\d{3})+|\d+),\d{1,2}$/.test(raw))return Number.NaN;
    normalized=raw.replaceAll('.','').replace(',','.');
  }else if(/^\d+(?:\.\d{1,2})?$/.test(raw))normalized=raw;
  else if(/^\d{1,3}(?:\.\d{3})+$/.test(raw))normalized=raw.replaceAll('.','');
  else return Number.NaN;
  const cents=Math.round(Number(normalized)*100);
  return Number.isSafeInteger(cents)&&cents>=0&&cents<=99999999999?cents:Number.NaN;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type CareCapabilities = { view?:boolean;manage: boolean; records: boolean; records_manage?:boolean; finance: boolean;finance_manage?:boolean;owner?:boolean };
export type CareSettings = { tenant_id?: string; enabled?: boolean; timezone: string; weekly_hours: Array<{ weekday: number; start: string; end: string }> };
/** Early feedback only: the database still confirms the reservation atomically. */
export function careBookingIssue(settings:Pick<CareSettings,'enabled'|'timezone'|'weekly_hours'>,startsAt:string,durationMinutes:number,appointments:Array<{starts_at:string;ends_at:string;status:string}>=[],blocks:Array<{starts_at:string;ends_at:string}>=[],now=Date.now()):string{
  if(settings.enabled===false)return 'Novos agendamentos estão desabilitados. Confira a configuração de horários e portal.';
  const hours=Array.isArray(settings.weekly_hours)?settings.weekly_hours:[];
  if(!hours.length)return 'A casa ainda não tem períodos de atendimento. Configure os dias e horários antes de reservar.';
  if(!startsAt||!Number.isFinite(durationMinutes)||durationMinutes<=0)return '';
  const start=new Date(startsAt),end=new Date(start.getTime()+durationMinutes*60000);
  if(!Number.isFinite(start.getTime()))return 'Informe uma data e um horário válidos.';
  if(start.getTime()<=now)return 'Escolha uma data e um horário futuros.';
  const parts=(date:Date)=>Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:settings.timezone||'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).formatToParts(date).map(part=>[part.type,part.value]));
  const a=parts(start),b=parts(end),day=`${a.year}-${a.month}-${a.day}`,weekday=new Date(day+'T12:00:00Z').getUTCDay(),time=`${a.hour}:${a.minute}:${a.second}`,endTime=`${b.hour}:${b.minute}:${b.second}`;
  const periods=hours.filter(h=>h.weekday===weekday),sameDay=day===`${b.year}-${b.month}-${b.day}`;
  const fits=periods.some(h=>sameDay&&time>=h.start.slice(0,5)+':00'&&endTime<=h.end.slice(0,5)+':00');
  if(!fits)return periods.length?`O atendimento de ${durationMinutes} minutos precisa caber inteiro em um dos períodos: ${periods.map(h=>h.start.slice(0,5)+' às '+h.end.slice(0,5)).join('; ')} (horário de Brasília).`:'A casa não atende neste dia da semana. Escolha um dia com horários configurados.';
  const overlaps=(item:{starts_at:string;ends_at:string})=>Date.parse(item.starts_at)<end.getTime()&&Date.parse(item.ends_at)>start.getTime();
  if(blocks.some(overlaps))return 'Este período está bloqueado na agenda da casa. Escolha outro horário.';
  if(appointments.some(item=>['confirmed','in_progress'].includes(item.status)&&overlaps(item)))return 'Já existe um atendimento neste período. Escolha outro horário.';
  return '';
}
export type CarePerson = { id: string; name: string; birth_date?: string | null; city?: string | null; phone?: string | null; email?: string | null; source?: string | null; active: boolean; created_at?: string; updated_at?: string; version?: number };
export type CareServiceMaterial = { item_id: string; quantity_milli: number; name?: string; unit?: string };
export type CareService = { id: string; name: string; description?: string | null; duration_minutes: number; price_cents?: number | null; public_booking: boolean; active: boolean; version: number; materials?: CareServiceMaterial[] };
export type CareAppointment = { id: string; person_id: string; service_id?: string | null; quote_id?: string | null; return_of?: string | null; starts_at: string; ends_at: string; status: string; version: number; service_name?: string; person_name?: string };
export type CareNote = { id: string; person_id: string; appointment_id?: string | null; entity?: string | null; private_notes?: string | null; guidance?: string | null; suggested_work?: string | null; shared: boolean; author_id?: string; created_at?: string; updated_at?: string; version?: number };
export type CareQuoteItem = { id?: string; name: string; quantity: number; unit_price_cents: number };
export type CareQuote = { id: string; person_id: string; appointment_id?: string | null; version: number; status: string; guidance?: string | null; expires_at?: string | null; total_cents: number; accepted_at?: string | null; items?: CareQuoteItem[]; materials?: CareServiceMaterial[]; person_name?: string };
export type CareCharge = { id: string; person_id?: string | null; appointment_id?: string | null; quote_id?: string | null; financeiro_id?: string | null; amount_cents: number; status: string; payment_method?: string | null; paid_at?: string | null; created_at?: string; person_name?: string };
export type CareStockItem = { id: string; name: string; unit: string; physical_milli: number; reserved_milli: number; available_milli: number };
export type CareBootstrap = { settings: CareSettings | null; people: CarePerson[]; services: CareService[]; appointments: CareAppointment[]; quotes: CareQuote[]; charges: CareCharge[]; stock: CareStockItem[]; legacy: unknown[]; capabilities: CareCapabilities };
export type PortalOverview = { person: Pick<CarePerson, 'id' | 'name' | 'phone' | 'email'>; appointments: Array<Pick<CareAppointment, 'id' | 'service_id' | 'starts_at' | 'ends_at' | 'status' | 'version' | 'service_name'>>; quotes: Array<Pick<CareQuote, 'id' | 'version' | 'status' | 'guidance' | 'expires_at' | 'total_cents' | 'items'>>; charges: Array<Pick<CareCharge, 'id' | 'appointment_id' | 'quote_id' | 'amount_cents' | 'status' | 'paid_at'>>; guidance: Array<{ id: string; appointment_id?: string | null; guidance: string; created_at: string }> };
export type CarePublic = { house: { name: string }; services: CareService[]; settings: Pick<CareSettings, 'weekly_hours' | 'timezone'> };
export type CareAction = 'encounter.register' | 'quote.accept_in_person' | 'person.save' | 'identity.link' | 'service.save' | 'settings.save' | 'block.save' | 'block.remove' | 'appointment.book' | 'appointment.reschedule' | 'appointment.status' | 'appointment.cancel' | 'note.save' | 'quote.save' | 'quote.send' | 'quote.approve' | 'quote.reject' | 'quote.cancel' | 'quote.start' | 'quote.complete' | 'charge.receive' | 'charge.cancel' | 'charge.refund' | 'stock.correct' | 'legacy.import';

export function isCarePilotTenant(value: unknown): value is typeof CARE_PILOT_TENANT {
  return String(value || '').trim().toLowerCase() === CARE_PILOT_TENANT;
}

export function isCareUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID.test(value);
}

export function normalizeCarePhone(value: unknown): string | null {
  const raw = String(value || '').trim();
  const digits = raw.replace(/\D/g, '');
  if (!digits || digits.length < 10 || digits.length > 15) return null;
  const international = raw.startsWith('+') ? digits : digits.startsWith('55') ? digits : `55${digits}`;
  return international.length >= 12 && international.length <= 15 ? `+${international}` : null;
}

export function isCareAction(value: unknown): value is CareAction {
  return typeof value === 'string' && [
    'encounter.register', 'quote.accept_in_person', 'person.save', 'identity.link', 'service.save', 'settings.save', 'block.save', 'block.remove',
    'appointment.book', 'appointment.reschedule', 'appointment.status', 'appointment.cancel',
    'note.save', 'quote.save', 'quote.send', 'quote.approve', 'quote.reject', 'quote.cancel',
    'quote.start', 'quote.complete', 'charge.receive', 'charge.cancel', 'charge.refund',
    'stock.correct', 'legacy.import',
  ].includes(value);
}

export function careActionPermission(action: string): 'care' | 'care_records' | 'finance' {
  if (action === 'note.save' || action === 'encounter.register') return 'care_records';
  if (action.startsWith('charge.')) return 'finance';
  return 'care';
}

export function isPortalAction(value: unknown): value is 'appointment.book' | 'appointment.reschedule' | 'appointment.cancel' | 'quote.approve' | 'quote.reject' {
  return value === 'appointment.book' || value === 'appointment.reschedule' || value === 'appointment.cancel' || value === 'quote.approve' || value === 'quote.reject';
}

export function careErrorStatus(error: unknown): number {
  const e = error as { code?: unknown; status?: unknown } | null;
  if (Number(e?.status) >= 400 && Number(e?.status) < 600) return Number(e?.status);
  const code = String(e?.code || '');
  if (code === '42501') return 403;
  if (['23505', '40001', '40P01', '55P03', '23P01', 'P0002'].includes(code)) return 409;
  if (code === '55000') return 503;
  if (['22023', '22P02', '23514'].includes(code)) return 400;
  return 500;
}

export function careErrorMessage(error: unknown): string {
  const status = careErrorStatus(error);
  if(String((error as {code?:unknown}|null)?.code||'')==='23P01')return 'Esse horário não está disponível. Confira os períodos de atendimento, os bloqueios e as reservas da casa.';
  if (status === 403) return 'Você não tem autorização para esta operação.';
  if (status === 409) return 'Os dados foram atualizados por outra operação. Atualize e tente novamente.';
  if (status === 400) return String((error as { message?: unknown } | null)?.message || 'Confira os dados enviados.').slice(0, 240);
  return 'Não foi possível concluir esta operação. Tente novamente.';
}

