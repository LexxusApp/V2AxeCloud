export const BRAZIL_STATE_CODES = new Set(['AC','AL','AP','AM','BA','CE','DF','ES','GO','MA','MT','MS','MG','PA','PB','PR','PE','PI','RJ','RN','RS','RO','RR','SC','SP','SE','TO']);
export function isBrazilState(value: unknown): boolean { return BRAZIL_STATE_CODES.has(String(value || '').trim().toUpperCase()); }
