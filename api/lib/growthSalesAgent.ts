import type { SupabaseClient } from "@supabase/supabase-js";




function optedOut(text: string): boolean {
  const value = String(text || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  return /\b(sair|pare|parar|remover|nao quero|nao envie|sem interesse|cancelar mensagens)\b/.test(value);
}

export function nextStage(text: string): string {
  const value = String(text || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  if (/cadastro|testar|teste|quero conhecer|demonstracao|demonstração/.test(value)) return "interessado";
  if (/preco|preço|valor|plano|mensalidade/.test(value)) return "avaliando";
  return "conversa";
}

const STAGE_RANK: Record<string, number> = {
  novo: 0,
  conversa: 1,
  interessado: 2,
  avaliando: 3,
};

export function mergeSalesStage(current: string | null | undefined, inferred: string): string {
  const currentStage = String(current || "novo");
  return (STAGE_RANK[currentStage] ?? 0) >= (STAGE_RANK[inferred] ?? 0) ? currentStage : inferred;
}

export function statusForSalesStage(currentStatus: string | null | undefined, stage: string): string {
  if (currentStatus === "qualificado" || (STAGE_RANK[stage] ?? 0) >= STAGE_RANK.interessado) {
    return "qualificado";
  }
  return "respondeu";
}

export async function handleGrowthInboundAutoReply(
  sb: SupabaseClient,
  input: { phone: string; inboundBody: string; inboundAt: string },
): Promise<{ handled: boolean; replied: boolean; reason?: string }> {
  // DESATIVADO: Robô de auto-resposta desligado permanentemente por solicitação do admin.
  return { handled: false, replied: false, reason: "disabled" };
}


