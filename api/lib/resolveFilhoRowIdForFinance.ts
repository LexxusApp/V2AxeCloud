/** Resolve somente o vínculo persistido do membro autenticado. O login oficial
 * vincula a conta antes de emitir a sessão; e-mail não é prova de vínculo. */
type Sb = { from: (t: string) => any };
export async function resolveFilhoRowIdForFinance(
  supabaseAdmin: Sb,
  opts: { queryUserId?: string; queryUserEmail?: string; jwtUserId?: string; jwtEmail?: string }
): Promise<string | null> {
  const uid=String(opts.jwtUserId || '').trim();
  if (!uid) return null;
  const { data, error }=await supabaseAdmin.from('filhos_de_santo')
    .select('id,user_id').eq('user_id',uid).maybeSingle();
  if(error)throw error;
  return data?.user_id===uid && data?.id ? String(data.id) : null;
}
