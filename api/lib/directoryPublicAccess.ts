import type {SupabaseClient} from '@supabase/supabase-js';
import {isDiretorioListingPublishable} from '../../lib/diretorioQuality.js';
import {resolveDiretorioWhatsapp,isDiretorioWhatsappOpen} from '../../lib/diretorioWhatsapp.js';
import {isSubscriptionAccessActive} from './subscriptionAccess.js';

type Row=Record<string,any>;
const LIVE_SELECT='id,nome,slug,cidade,estado,endereco,link_maps,tipo,claimed_by_tenant_id,publicacao_status,telefone,whatsapp_atendimento';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Check live ownership and access after catalogue caches, without changing publication. */
export async function enforcePublicDirectoryAccess(sb:SupabaseClient,rows:Row[],now=new Date()):Promise<Row[]>{
  if(!rows.length)return [];
  const slugs=[...new Set(rows.filter(r=>!Object.hasOwn(r,'claimed_by_tenant_id')||r.claimed_by_tenant_id)
    .map(r=>String(r.slug||'')).filter(Boolean))];
  if(!slugs.length)return [];
  const current=await sb.from('terreiros_diretorio').select(LIVE_SELECT).in('slug',slugs);
  if(current.error)throw Error('Não foi possível conferir os perfis públicos.');
  const listings=(current.data||[]).filter(r=>uuid.test(String(r.claimed_by_tenant_id||''))&&isDiretorioListingPublishable(r));
  const ids=[...new Set(listings.map(r=>r.claimed_by_tenant_id))];
  if(!ids.length)return [];
  const [profiles,subscriptions]=await Promise.all([
    sb.from('perfil_lider').select('id,tenant_id,is_blocked,deleted_at,whatsapp_publico').in('id',ids),
    sb.from('subscriptions').select('id,status,expires_at').in('id',ids),
  ]);
  if(profiles.error||subscriptions.error)throw Error('Não foi possível conferir o acesso das casas.');
  const owners=new Map((profiles.data||[]).filter(p=>!p.deleted_at&&(!p.tenant_id||p.tenant_id===p.id)).map(p=>[p.id,p]));
  const subs=new Map((subscriptions.data||[]).map(s=>[s.id,s]));
  const live=new Map(listings.map(r=>[r.slug,r]));
  return rows.flatMap(row=>{
    const listing=live.get(String(row.slug||''));
    const owner=listing&&owners.get(listing.claimed_by_tenant_id);
    if(!listing||!owner)return [];
    const available=!owner.is_blocked&&isSubscriptionAccessActive(subs.get(owner.id),now)&&isDiretorioWhatsappOpen(now);
    const phone=available?(resolveDiretorioWhatsapp(listing.whatsapp_atendimento,null)
      ||resolveDiretorioWhatsapp(owner.whatsapp_publico,null)
      ||resolveDiretorioWhatsapp(null,listing.telefone)):null;
    return [{...row,nome:listing.nome,telefone:phone,whatsapp:phone,whatsapp_atendimento:phone,
      hasWhatsapp:Boolean(phone),whatsappDisponivel:available,gerenciada:true}];
  });
}
