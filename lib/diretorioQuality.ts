/** Regras compartilhadas de qualidade para páginas públicas do diretório. */

export type DiretorioQualityInput = {
  nome?: unknown;
  slug?: unknown;
  cidade?: unknown;
  estado?: unknown;
  endereco?: unknown;
  telefone?: unknown;
  foto_url?: unknown;
  fotoUrl?: unknown;
  owner_photo_url?: unknown;
  link_maps?: unknown;
  linkMaps?: unknown;
  tipo?: unknown;
  verified_at?: unknown;
  verificada?: unknown;
  gerenciada?: unknown;
  latitude?: unknown;
  longitude?: unknown;
  claimed_by_tenant_id?: unknown;
  publicacao_status?: unknown;
  publicacaoStatus?: unknown;
};

const DIRETORIO_REMOVED_SLUGS = new Set([
  "ile-axe-omo-oxum",
  "templo-escola-de-umbanda-arco-iris-de-aruanda",
  "centro-espirita-lar-de-nana",
  "associacao-araxa",
  "templo-de-umbanda-pai-jobim-da-guine",
  "templo-cigano-pai-everton-de-oxala-quimbanda-nacao-umbanda-cruz-alta-rs",
  "centro-de-umbanda-sagrada-cabloca-jurema",
  "tenda-estrelas-guias-terreiro-de-umbanda",
]);
const DIRETORIO_REMOVED_PHONE_DIGITS = new Set([
  "556696366731",
  "5561991027638",
  "5521975347715",
  "5516993915147",
]);
const DIRETORIO_REMOVED_MAP_TOKENS = [
  "11qg34f83g",
  "0x9379b9f0f7d91423:0xd478f41fcc5d40d7",
  "11wnfjp23s",
  "0x94fdbd9e2a8e20ff:0x3dea4ca0156b4b04",
  "0x94bafdf550130073:0x61938e25db6549d9",
  "11zfs84h58",
];
const ASSOCIACAO_ARAXA_COORDINATES = { latitude: -16.4811664, longitude: -54.574702 };

/** Casas que devem entrar no índice mesmo sem o nome “de axé” no título. */
export const DIRETORIO_PRIORITY_INDEX_SLUGS = new Set([
  "e-u-j-a-espaco-universalista-dr-jose-de-arimateia",
]);

export function isDiretorioPriorityIndexSlug(slug: unknown): boolean {
  return DIRETORIO_PRIORITY_INDEX_SLUGS.has(String(slug || "").trim());
}

export function prioritizeDiretorioSlugs<T extends { slug?: string | null }>(items: T[]): T[] {
  return [...items].sort((a, b) => {
    const pa = isDiretorioPriorityIndexSlug(a.slug) ? 0 : 1;
    const pb = isDiretorioPriorityIndexSlug(b.slug) ? 0 : 1;
    return pa - pb;
  });
}

const AXE_CONTEXT_RE =
  /\b(umbanda|candomble|quimbanda|terreiro|tenda|jurema|afro|orixa|caboclo|exu|vodun|nago|axe|ase|ile|abassa|barracao|egbe|kwe|hunkpame|nzo|pai|mae|ogum|oxossi|oxum|xango|iemanja|iansa|oya|oxala|omolu|obaluae|nan[ãa]|pombagira|preto\s+velho|vovo|boiadeiro|ze\s+pelintra|sete\s+flechas|marias)\b/i;

const CLEARLY_OUT_OF_SCOPE_RE =
  /\b(racionalismo\s+cristao|allan?\s+kardec|kardecista|paroquia|catolic|evangelic|adventista|igreja\s+sant[ao]|igreja\s+universal|testemunhas?\s+de\s+jeova|ministerio\s+extrema|projeto\s+refugio|mesquita|mosque|islam|muculman|budista|sinagoga|templarios?|maconaria|igreja\b|capela\b|catedral\b)\b/i;
const COMMERCIAL_SERVICE_RE =
  /\b(especialista\s+em\s+uniao\s+de\s+casais|consulta\s+com|jogo\s+de\s+buzios\s*[-–—]|amarracao\s+amorosa|trabalhos?\s+amorosos?|cartomante|tarolog[oa]|vidente)\b/i;
const INVALID_PLACE_NAME_RE =
  /^(proximo\s+a)\b|^(casa|centro|sitio|templo|terreiro)$|\b(prefeitura|camara\s+municipal|secretaria\s+municipal|escola\s+de\s+atabaque)\b|\bterreiro\s+cultural\b|\bterreiro\s+de\s+ideias\b|\bconfraria\s+do\s+impossivel\b|^centro\s+espirita\s+de\s+valenca\b/i;
const CLEARLY_COMMERCIAL_PLACE_RE =
  /\b(casa\s+(da|das|de)\s+velas|loja\b|artigos?\s+religiosos?|bazar|distribuidora|tabacaria|adega|restaurante|buffet|museu|museumbanda|cia\.?\s+cultural|pompeia|axogun|merlin)\b/i;

function normalize(value: unknown): string {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

/** Pedidos permanentes de retirada do diretório público. */
export function isDiretorioRemovalBlocked(row: DiretorioQualityInput): boolean {
  const slug = String(row.slug || '').trim().toLowerCase();
  if (DIRETORIO_REMOVED_SLUGS.has(slug)) return true;
  // Pedido de retirada: protege também contra republicação com outro slug.
  if (normalize(row.nome) === 'centro espirita lar de nana' &&
      normalize(row.cidade) === 'belo horizonte' && normalize(row.estado) === 'mg') return true;
  if (normalize(row.nome).includes('pai everton de oxala') &&
      normalize(row.cidade) === 'cruz alta' && normalize(row.estado) === 'rs') return true;

  const phone = String(row.telefone || '').replace(/\D/g, '');
  if (phone && DIRETORIO_REMOVED_PHONE_DIGITS.has(phone)) return true;

  const mapsUrl = String(row.link_maps || row.linkMaps || '').toLowerCase();
  if (DIRETORIO_REMOVED_MAP_TOKENS.some((token) => mapsUrl.includes(token))) return true;

  const latitude = Number(row.latitude);
  const longitude = Number(row.longitude);
  return Number.isFinite(latitude) && Number.isFinite(longitude) &&
    Math.abs(latitude - ASSOCIACAO_ARAXA_COORDINATES.latitude) < 0.00015 &&
    Math.abs(longitude - ASSOCIACAO_ARAXA_COORDINATES.longitude) < 0.00015;
}

export function hasAxeContextInName(value: unknown): boolean {
  return AXE_CONTEXT_RE.test(normalize(value));
}

export function isValidDiretorioName(value: unknown): boolean {
  const nome = String(value || '').trim();
  const meaningful = nome.replace(/[^\p{L}\p{N}]/gu, '');
  return meaningful.length >= 3;
}

export function isClearlyOutsideDiretorioScope(value: unknown): boolean {
  const nome = normalize(value);
  if (
    COMMERCIAL_SERVICE_RE.test(nome) ||
    CLEARLY_COMMERCIAL_PLACE_RE.test(nome) ||
    INVALID_PLACE_NAME_RE.test(nome)
  ) {
    return true;
  }
  // Religiões/locais fora do axé: bloqueia mesmo se houver palavra "casa" etc.
  if (CLEARLY_OUT_OF_SCOPE_RE.test(nome) && !AXE_CONTEXT_RE.test(nome)) {
    return true;
  }
  // Mesquita/islam/igreja genérica: sempre fora, mesmo com nome composto
  if (/\b(mesquita|mosque|islam|muculman)\b/i.test(nome)) {
    return true;
  }
  return false;
}

/**
 * Evita publicar/indexar registros quebrados ou claramente fora do foco.
 * Registros incompletos, mas plausíveis, continuam visíveis para poderem ser reivindicados.
 */
export function isDiretorioListingPublishable(row: DiretorioQualityInput): boolean {
  if (!String(row.claimed_by_tenant_id || '').trim() && row.gerenciada !== true) return false;
  if (isDiretorioRemovalBlocked(row)) return false;
  const publicationStatus = String(row.publicacao_status || row.publicacaoStatus || '').trim().toLowerCase();
  if (publicationStatus && publicationStatus !== 'publicado') return false;
  const slug = String(row.slug || '').trim();
  const cidade = String(row.cidade || '').trim();
  const estado = String(row.estado || '').trim();
  const endereco = String(row.endereco || '').trim();
  const linkMaps = String(row.link_maps || row.linkMaps || '').trim();
  // An explicitly published, owner-managed profile can disclose only its city.
  const ownerPublished = publicationStatus === 'publicado' && Boolean(String(row.claimed_by_tenant_id || '').trim());

  return Boolean(
    slug &&
      cidade &&
      estado &&
      normalize(row.nome) !== normalize(cidade) &&
      (endereco || linkMaps || ownerPublished) &&
      isValidDiretorioName(row.nome) &&
      !isClearlyOutsideDiretorioScope(row.nome),
  );
}

/**
 * Casas identificáveis com localização útil podem participar da busca.
 * Foto e telefone são opcionais e não devem causar noindex isoladamente.
 * Pedidos de retirada, locais fora do escopo e registros genéricos continuam
 * excluídos; a regra é compartilhada pelo HTML, API e sitemap.
 */
export function isDiretorioListingIndexable(row: DiretorioQualityInput): boolean {
  // Only profiles linked to a real platform account participate in search indexing.
  return (Boolean(String(row.claimed_by_tenant_id || '').trim()) || row.gerenciada === true) && isDiretorioListingPublishable(row);
}
