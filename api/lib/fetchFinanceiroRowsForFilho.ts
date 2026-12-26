/**
 * Lista lançamentos do filho sem usar `.or()` composto no PostgREST (evita 500 com padrões ilike + UUID).
 */
export async function fetchFinanceiroRowsForFilho(
  supabaseAdmin: { from: (t: string) => any },
  filhoId: string,
  limit: number
): Promise<Record<string, unknown>[]> {
  const lim = Number.isFinite(limit) && limit > 0 ? Math.min(500, Math.floor(limit)) : 150;
  const cap = Math.min(500, lim * 4);

  const { error: probeErr } = await supabaseAdmin.from("financeiro").select("filho_id").limit(1);
  const hasFilhoId = !probeErr;

  const byId = new Map<string, Record<string, unknown>>();

  if (hasFilhoId) {
    const { data, error } = await supabaseAdmin
      .from("financeiro")
      .select("*")
      .eq("filho_id", filhoId)
      .order("data", { ascending: false })
      .limit(cap);
    if (error) throw error;
    for (const r of data || []) {
      const id = String((r as { id?: string }).id || "");
      if (id) byId.set(id, r as Record<string, unknown>);
    }
  }

  let q2 = supabaseAdmin
    .from("financeiro")
    .select("*")
    .ilike("descricao", `% (ID:${filhoId})%`)
    .order("data", { ascending: false })
    .limit(cap);
  if (hasFilhoId) {
    q2 = q2.eq("categoria", "Mensalidade");
  }
  const { data: data2, error: err2 } = await q2;
  if (err2) throw err2;
  for (const r of data2 || []) {
    const id = String((r as { id?: string }).id || "");
    if (id) byId.set(id, r as Record<string, unknown>);
  }

  const merged = [...byId.values()];
  merged.sort((a, b) => {
    const ta = new Date(String(a?.data || 0)).getTime();
    const tb = new Date(String(b?.data || 0)).getTime();
    return tb - ta;
  });
  return merged.slice(0, lim);
}

/** A versioned page, scoped to the real member and house, including unlinked legacy dues. */
export async function fetchMemberFinancePage(sb: {from:(table:string)=>any}, childId:string, houseId:string, size:number, offset:number) {
  const uuid = /^[0-9a-f-]{36}$/i;
  if (!uuid.test(childId) || !uuid.test(houseId)) throw Error('Vínculo financeiro inválido.');
  const member = `or(filho_id.eq.${childId},and(filho_id.is.null,categoria.eq.Mensalidade,descricao.ilike."% (ID:${childId})%"))`;
  const house = `or(tenant_id.eq.${houseId},and(tenant_id.is.null,lider_id.eq.${houseId}))`;
  const {data,error} = await sb.from('financeiro').select('*').or(`and(${house},${member})`)
    .order('data',{ascending:false}).order('id',{ascending:false}).range(offset,offset+size-1);
  if (error) throw error;
  return (data || []) as Record<string,unknown>[];
}
