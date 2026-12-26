import { createRateLimit } from './rateLimit.js';
export const radarWriteRateLimit = createRateLimit({windowMs:15*60*1000,max:60,keyPrefix:'radar-write',message:{error:'Muitas alterações no Radar. Aguarde alguns minutos antes de continuar.'}});
