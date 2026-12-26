import type { RequestHandler } from 'express';
import type { SupabaseClient } from '@supabase/supabase-js';
import { verifyUser } from './verifyUser.js';
import { assertLiveMemberSession, memberIdentityHint, MEMBER_ACCESS_REVOKED, MEMBER_ACCESS_UNAVAILABLE } from './memberSessionAccess.js';

export function memberSessionMiddleware(sb: SupabaseClient): RequestHandler {
  return async (req, res, next) => {
    if (!req.path.startsWith('/api/') || req.path === '/api/pilot/signout') return next();
    const token = String(req.headers.authorization || '').match(/^Bearer\s+(\S+)$/i)?.[1];
    if (!token) return next();
    try {
      const result = await verifyUser(sb, token);
      if (result.error && (result.error as any).code === MEMBER_ACCESS_REVOKED) throw result.error;
      if (result.error && (result.error as any).code === MEMBER_ACCESS_UNAVAILABLE) throw result.error;
      if (!result.user) {
        const hint = memberIdentityHint(token);
        if (hint) await assertLiveMemberSession(sb, hint);
      }
      return next(); // Existing route authentication still rejects invalid JWTs.
    } catch (error) {
      const code = (error as any)?.code;
      if (code === MEMBER_ACCESS_REVOKED) {
        res.setHeader('Cache-Control', 'private, no-store');
        res.setHeader('Set-Cookie', ['__Host-axecloud-pilot','__Host-axecloud-member-pilot'].map(name =>
          `${name}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`));
        return res.status(401).json({ code, error: 'Seu cadastro de membro foi excluído. Fale com a zeladoria.' });
      }
      return res.status(503).json({ code: MEMBER_ACCESS_UNAVAILABLE, error: 'Não foi possível validar seu vínculo agora. Tente novamente.' });
    }
  };
}
