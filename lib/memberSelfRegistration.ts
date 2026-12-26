/** Historical pilot ID retained for fixtures; the owner authorized the general rollout. */
export const MEMBER_REGISTRATION_PILOT = 'fad75b91-d2eb-4805-b5a3-c19e8a073bed';
export const memberSelfRegistrationEnabled = (tenantId: unknown) => typeof tenantId === 'string'
  && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(tenantId);

