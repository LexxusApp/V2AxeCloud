export const MAINTENANCE_TIME_ZONE = 'America/Sao_Paulo';

export type MaintenanceNotice = {
  title: string;
  message: string;
  maintenanceStartsAt: string;
  maintenanceEndsAt: string;
  visibleFrom: string;
  visibleUntil: string;
  published: boolean;
  revision: string;
  updatedAt: string;
};

export class MaintenanceNoticeValidationError extends Error {
  status = 400;
}

export function validateMaintenanceNotice(input: unknown, now = Date.now()): Omit<MaintenanceNotice, 'revision' | 'updatedAt'> {
  const body = input && typeof input === 'object' ? input as Record<string, unknown> : {};
  const text = (key: string, label: string, max: number) => {
    const value = typeof body[key] === 'string' ? (body[key] as string).trim() : '';
    if (!value || value.length > max) throw new MaintenanceNoticeValidationError(`${label}: informe de 1 a ${max} caracteres.`);
    return value;
  };
  const date = (key: string, label: string) => {
    const value = body[key];
    if (typeof value !== 'string' || !/T.*(?:Z|[+-]\d{2}:\d{2})$/.test(value) || !Number.isFinite(Date.parse(value))) {
      throw new MaintenanceNoticeValidationError(`${label}: informe uma data e um horário válidos.`);
    }
    return new Date(value).toISOString();
  };
  if (typeof body.published !== 'boolean') throw new MaintenanceNoticeValidationError('Estado do aviso inválido.');
  const value = {
    title: text('title', 'Título', 100), message: text('message', 'Mensagem', 600),
    maintenanceStartsAt: date('maintenanceStartsAt', 'Início da manutenção'),
    maintenanceEndsAt: date('maintenanceEndsAt', 'Fim da manutenção'),
    visibleFrom: date('visibleFrom', 'Começar a exibir'), visibleUntil: date('visibleUntil', 'Parar de exibir'),
    published: body.published,
  };
  if (Date.parse(value.maintenanceEndsAt) <= Date.parse(value.maintenanceStartsAt)) throw new MaintenanceNoticeValidationError('O fim da manutenção deve ser depois do início.');
  if (Date.parse(value.visibleUntil) <= Date.parse(value.visibleFrom)) throw new MaintenanceNoticeValidationError('O fim da exibição deve ser depois do início.');
  if (Date.parse(value.visibleUntil) < Date.parse(value.maintenanceEndsAt)) throw new MaintenanceNoticeValidationError('Mantenha o aviso até o fim previsto da manutenção.');
  if (Date.parse(value.visibleFrom) >= Date.parse(value.maintenanceEndsAt)) throw new MaintenanceNoticeValidationError('O aviso precisa começar antes do fim da manutenção.');
  if (value.published && Date.parse(value.visibleUntil) <= now) throw new MaintenanceNoticeValidationError('Escolha um período de exibição que ainda não terminou.');
  return value;
}

export function maintenanceNoticeVisible(notice: MaintenanceNotice | null, now = Date.now()): boolean {
  return Boolean(notice?.published && Date.parse(notice.visibleFrom) <= now && now < Date.parse(notice.visibleUntil));
}

export function maintenanceWindowLabel(notice: Pick<MaintenanceNotice, 'maintenanceStartsAt' | 'maintenanceEndsAt'>): string {
  if (!Number.isFinite(Date.parse(notice.maintenanceStartsAt)) || !Number.isFinite(Date.parse(notice.maintenanceEndsAt))) return 'Defina o dia e o horário da manutenção';
  const date = new Intl.DateTimeFormat('pt-BR', { timeZone: MAINTENANCE_TIME_ZONE, day: '2-digit', month: '2-digit', year: 'numeric' });
  const time = new Intl.DateTimeFormat('pt-BR', { timeZone: MAINTENANCE_TIME_ZONE, hour: '2-digit', minute: '2-digit' });
  const start = new Date(notice.maintenanceStartsAt), end = new Date(notice.maintenanceEndsAt);
  return date.format(start) === date.format(end)
    ? `${date.format(start)}, das ${time.format(start)} às ${time.format(end)} (Brasília)`
    : `${date.format(start)} às ${time.format(start)} até ${date.format(end)} às ${time.format(end)} (Brasília)`;
}

export function toMaintenanceLocalDate(value: string): string {
  if (!value || !Number.isFinite(Date.parse(value))) return '';
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: MAINTENANCE_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(value));
  const part = (name: string) => parts.find(p => p.type === name)?.value || '';
  return `${part('year')}-${part('month')}-${part('day')}T${part('hour')}:${part('minute')}`;
}

export function fromMaintenanceLocalDate(value: string): string {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return '';
  const target = Date.parse(`${value}:00Z`);
  if (!Number.isFinite(target)) return '';
  let candidate = target;
  for (let i = 0; i < 3; i++) {
    const displayed = toMaintenanceLocalDate(new Date(candidate).toISOString());
    candidate += target - Date.parse(`${displayed}:00Z`);
  }
  const result = new Date(candidate).toISOString();
  return toMaintenanceLocalDate(result) === value ? result : '';
}
