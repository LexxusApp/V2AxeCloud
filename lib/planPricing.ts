/** Dias de teste gratuito após cadastro público (sem pagamento antecipado). */
export const TRIAL_DAYS = 15;

/** Preços comerciais do plano Premium AxéCloud (checkout EFI). */
export const PLAN_PRICE_STANDARD_REAIS = 79.9;
export const PLAN_PRICE_FOUNDER_REAIS = 49.9;
export const PLAN_PRICE_STANDARD_CENTS = 7990;
export const PLAN_PRICE_FOUNDER_CENTS = 4990;

export const PLAN_PRICE_STANDARD_LABEL = 'R$ 79,90/mês';
export const PLAN_PRICE_FOUNDER_LABEL = 'R$ 49,90/mês para sempre';

export const LEGACY_MONTHLY_CENTS = 6990;
export const NEW_MONTHLY_FROM = Date.parse("2026-12-26T00:00:00-03:00");

export function standardMonthlyCents(createdAt: string): number {
  const time = Date.parse(createdAt);
  if (!Number.isFinite(time) || !/(Z|[+-]\d{2}:?\d{2})$/i.test(createdAt)) {
    throw Object.assign(new Error("Data de cadastro indisponível."), { status: 503 });
  }
  return time < NEW_MONTHLY_FROM ? LEGACY_MONTHLY_CENTS : PLAN_PRICE_STANDARD_CENTS;
}
