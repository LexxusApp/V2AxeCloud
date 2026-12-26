import type { Express } from 'express';
import type { SupabaseClient } from '@supabase/supabase-js';
import { requireAuthOrRespond } from './requireAuth.js';
import { sensitiveActionRateLimit } from './rateLimit.js';
import { changeOwnMemberPassword } from './memberSelfPassword.js';

export function registerMemberSelfPasswordRoutes(app: Express, sb: SupabaseClient) {
  app.post('/api/v1/filho/change-password', sensitiveActionRateLimit, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    const user = await requireAuthOrRespond(sb, req, res);
    if (!user) return;
    try {
      await changeOwnMemberPassword(sb, user.id, req.body);
      return res.json({ success: true, message: 'Senha alterada com sucesso. Use a nova senha no próximo acesso.' });
    } catch (error) {
      const status = Number((error as any)?.statusCode);
      // Never echo database/provider errors or any password supplied in the request.
      return res.status([400,403,409].includes(status) ? status : 500).json({
        error: [400,403,409].includes(status) ? (error as Error).message : 'Não foi possível alterar a senha. Tente novamente.',
      });
    }
  });
}
