function digitsOnly(value: unknown): string {
  return String(value || "").replace(/\D/g, "");
}

function normalizeBrazilianPhone(value: unknown): string | null {
  let digits = digitsOnly(value);
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (digits.startsWith("0") && (digits.length === 11 || digits.length === 12)) {
    digits = digits.slice(1);
  }
  if (digits.length === 10 || digits.length === 11) digits = `55${digits}`;
  if (!/^55[1-9]\d(?:\d{8}|\d{9})$/.test(digits)) return null;
  return digits;
}

/**
 * Resolve o contato que pode receber o CTA público de WhatsApp.
 * Um campo explicitamente informado aceita celular ou WhatsApp Business fixo;
 * números antigos importados do Maps só são aceitos quando têm formato móvel.
 */
export function resolveDiretorioWhatsapp(explicitWhatsapp: unknown, telefone: unknown): string | null {
  const explicit = normalizeBrazilianPhone(explicitWhatsapp);
  if (explicit) return explicit;

  const inferred = normalizeBrazilianPhone(telefone);
  if (!inferred) return null;
  const nationalNumber = inferred.slice(4);
  return nationalNumber.length === 9 && nationalNumber.startsWith("9") ? inferred : null;
}

/**
 * Perfis com WhatsApp de atendimento, contas vinculadas ou telefones móveis válidos
 * disponibilizam o canal direto para a casa.
 */
export function resolveDiretorioPublicWhatsapp(row: Record<string, unknown>): string | null {
  if (row.whatsappDisponivel === false) return null;
  return resolveDiretorioWhatsapp(row.whatsapp_atendimento || row.whatsapp, row.telefone);
}

export function buildDiretorioWhatsappHref(
  profile: { nome: string; slug?: string; gerenciada?: boolean; verificada?: boolean; whatsappDisponivel?: boolean; whatsapp?: string | null; telefone?: string | null },
  preferred?: string | null,
): string | null {
  if (profile.whatsappDisponivel === false) return null;
  const phone = normalizeBrazilianPhone(preferred || profile.whatsapp || profile.telefone);
  if (!phone) return null;
  if (profile.slug && profile.gerenciada) return '/api/v1/public/diretorio/terreiro/' + encodeURIComponent(profile.slug) + '/contato';
  const message = `Olá! Conheci o ${profile.nome} através do AxéCloud Gestão de Terreiros e gostaria de receber mais informações sobre giras e atendimentos.`;
  return 'https://wa.me/' + phone + '?text=' + encodeURIComponent(message);
}

const WHATSAPP_OPEN_MINUTE_BRT = 8 * 60 + 30;
const WHATSAPP_CLOSE_MINUTE_BRT = 22 * 60;

/**
 * Libera o botão público de WhatsApp no diretório apenas entre 08:30 e 21:59 (horário de Brasília),
 * ocultando-o das 22:00 às 08:30 para evitar contatos na madrugada.
 */
export function isDiretorioWhatsappOpen(now: Date = new Date()): boolean {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Sao_Paulo",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const hour = Number(parts.find((p) => p.type === "hour")?.value ?? 0) % 24;
  const minute = Number(parts.find((p) => p.type === "minute")?.value ?? 0);
  const totalMinutes = hour * 60 + minute;
  return totalMinutes >= WHATSAPP_OPEN_MINUTE_BRT && totalMinutes < WHATSAPP_CLOSE_MINUTE_BRT;
}
