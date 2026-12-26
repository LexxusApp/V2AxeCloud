import type { Express } from 'express';
import type { SupabaseClient } from '@supabase/supabase-js';
import { sensitiveActionRateLimit } from './rateLimit.js';
import { requireApiUser } from './routeAuthHelpers.js';
import { resolveTenantAccessForUser as resolveTenantAccessForUserLib, assertZeladorOrGlobalAdmin } from './tenantAccess.js';
import { resolveDelegatedModuleTenant } from './delegatedAccess.js';
import { safeErrorMessage } from './safeError.js';
import { registerMemberSelfPasswordRoutes } from './memberSelfPasswordRoutes.js';
import { registerMemberAccessLinkRoutes } from './memberAccessLinkRoutes.js';
import { registerMemberPasswordRecoveryRoutes } from './memberPasswordRecoveryRoutes.js';

type SendAccess = (sb: SupabaseClient, input: any) => Promise<unknown>;
const sendAccess: SendAccess = async (sb, input) => (await import('./whatsappSendCore.js')).sendWhatsAppForTenant(sb, input);
export function registerMemberPasswordRoutes(app: Express, supabaseAdmin: SupabaseClient, deliver: SendAccess = sendAccess) {
  registerMemberSelfPasswordRoutes(app, supabaseAdmin);
  registerMemberAccessLinkRoutes(app, supabaseAdmin);
  registerMemberPasswordRecoveryRoutes(app, supabaseAdmin);
  // Legacy manager password writes are retired; only the member chooses a new password.
  for (const action of ['access-password', 'resend-access'] as const) app.post(`/api/children/:id/${action}`, sensitiveActionRateLimit, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    const user = await requireApiUser(supabaseAdmin, req, res);
    if (!user) return;
    try {
      const requestedTenant = String(req.body?.tenantId || '');
      const scope = await resolveTenantAccessForUserLib(supabaseAdmin, user.id, user.email);
      const delegatedTenant = await resolveDelegatedModuleTenant(supabaseAdmin, user.id, 'members', 'gerenciar', requestedTenant);
      const tenantId = delegatedTenant === user.id ? scope.tenantId : delegatedTenant;
      if (requestedTenant && requestedTenant !== tenantId) return res.status(403).json({ error: 'Acesso negado' });
      if (!tenantId || !await assertZeladorOrGlobalAdmin(supabaseAdmin, user, String(tenantId)))
        return res.status(403).json({ error: 'Acesso negado' });
      const { data: child, error } = await supabaseAdmin.from('filhos_de_santo').select('id')
        .eq('id', req.params.id).or(`tenant_id.eq.${tenantId},lider_id.eq.${tenantId}`).maybeSingle();
      if (error) throw error;
      if (!child) return res.status(404).json({ error: 'Membro não encontrado nesta casa.' });
      const resending = action === 'resend-access';
      if (!resending) return res.status(410).json({success:false,code:'MEMBER_PASSWORD_LINK_REQUIRED',
        error:'A senha é definida pelo próprio membro. Use Enviar link para definir nova senha.'});
      try {
        await deliver(supabaseAdmin, { tenantId, actorUserId: user.id, filhoId: child.id, tipo: 'dados_acesso',
          variables: {} });
        return res.json({ success: true, delivery: { sent: true } });
      } catch (deliveryError) {
        if ([400, 403, 409, 429].includes(Number((deliveryError as any)?.statusCode))) return res.status(Number((deliveryError as any).statusCode)).json({success:false,error:safeErrorMessage(deliveryError,'Não foi possível enviar o acesso. A senha atual foi mantida.')});
        return res.status(502).json({ success: false, error: 'Não foi possível enviar o acesso pelo WhatsApp. A senha atual foi mantida.' });
      }
    } catch (error) {
      return res.status(((error as any)?.code === '42501' ? 403 : Number((error as any)?.statusCode) || 500)).json({ error: safeErrorMessage(error, 'Não foi possível definir a senha de acesso.') });
    }
  });

}
