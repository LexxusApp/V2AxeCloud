// Deliberate server AND presentation allowlist. Never infer rollout from credentials.
export const MERCADO_PAGO_PILOT_TENANT = 'fad75b91-d2eb-4805-b5a3-c19e8a073bed';
export const isMercadoPagoPilot = (tenant: unknown) => tenant === MERCADO_PAGO_PILOT_TENANT;
export const MP_OPEN_STATUSES = ['creating','unknown','pending','in_process','authorized','in_mediation'];
export const MP_FINAL_STATUSES = ['approved','rejected','cancelled','refunded','charged_back'];
