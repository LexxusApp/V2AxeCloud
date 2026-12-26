import type {Express} from 'express';
import type {SupabaseClient} from '@supabase/supabase-js';
import {requireApiUser} from './routeAuthHelpers.js';
import {manualMemberEnrollmentEnabled,validateManualMemberInput} from '../../lib/memberManualEnrollment.js';
import {sensitiveActionRateLimit} from './rateLimit.js';

type Deliver = (sb: SupabaseClient, input: any) => Promise<unknown>;
const defaultDeliver: Deliver = async (sb,input) => (await import('./whatsappSendCore.js')).sendWhatsAppForTenant(sb,input);
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function enrollManualMember(sb: SupabaseClient, userId: string, body: any, deliver: Deliver = defaultDeliver) {
  const tenantId = String(body?.tenantId || '');
  if (!manualMemberEnrollmentEnabled(tenantId,userId)) throw Object.assign(Error('Cadastro manual não disponível para este acesso.'),{statusCode:403});
  if (!uuid.test(String(body?.requestId || ''))) throw Object.assign(Error('Identificador do cadastro inválido.'),{statusCode:400});
  const input = validateManualMemberInput(body.childData);
  const saved = await sb.rpc('member_manual_enroll', {p_actor:userId,p_tenant:tenantId,p_request:body.requestId,p_input:input});
  if (saved.error) {
    const code = saved.error.code;
    throw Object.assign(Error(code==='23505' ? 'Já existe um membro com este WhatsApp ou e-mail nesta casa.' : code==='42501' ? 'Cadastro manual não disponível para este acesso.' : code==='22023' ? 'Confira os dados ou abra um novo cadastro.' : 'Não foi possível confirmar o cadastro. Confira a corrente antes de repetir.'),{statusCode:code==='23505'?409:code==='42501'?403:code==='22023'?400:503});
  }
  const record = saved.data;
  if (!record?.memberId) throw Object.assign(Error('O servidor não confirmou o cadastro.'),{statusCode:503});
  let status = record.deliveryStatus;
  // The transaction grants exactly one initial send attempt. Retries reuse the member.
  if (record.created) {
    try {
      await deliver(sb,{tenantId,actorUserId:userId,filhoId:record.memberId,tipo:'dados_acesso',
        metaTemplateName:'conta_membro_cadastro_axc',variables:{}});
      status = 'sent';
    } catch { status = 'failed'; }
    const tracking = await sb.from('member_manual_enrollments').update({delivery_status:status,updated_at:new Date().toISOString()})
      .eq('request_id',body.requestId).eq('tenant_id',tenantId);
    if (tracking.error) status = 'unknown';
  }
  return {success:true,data:{id:record.memberId},delivery:{sent:status==='sent',status},
    message:status==='sent' ? 'Membro cadastrado. Envio do login e do link para definir a senha aceito pelo WhatsApp.' : 'Membro cadastrado. O envio do acesso não foi confirmado. Abra o perfil e use Enviar link para definir nova senha.'};
}

/** Old clients receive a clear destination; creating a member now requires verified self-registration. */
export function registerMemberEnrollmentRoutes(app: Express, sb: SupabaseClient, deliver: Deliver = defaultDeliver) {
  app.post('/api/children', async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    const user = await requireApiUser(sb, req, res);
    if (!user) return;
    if (manualMemberEnrollmentEnabled(String(req.body?.tenantId || ''),user.id)) {
      // Keep the retired route response for other houses and old clients.
      return sensitiveActionRateLimit(req,res,async () => {
        try { return res.json(await enrollManualMember(sb,user.id,req.body,deliver)); }
        catch(error) { return res.status(Number((error as any)?.statusCode)||503).json({error:(error as Error).message}); }
      });
    }
    return res.status(410).json({code:'MEMBER_SELF_REGISTRATION_REQUIRED',
      error:'O cadastro de novos membros é feito pelo link de autocadastro. Use Convidar membro para compartilhar o convite da casa.'});
  });
}
