import { readFileSync as readDirectoryPage } from 'node:fs';
import {enforcePublicDirectoryAccess} from './directoryPublicAccess.js';
import {renderLiveDirectoryDocument} from './diretorioSeo.js';
import {buildDiretorioWhatsappHref} from '../../lib/diretorioWhatsapp.js';
import { resolve as resolveDirectoryPage } from 'node:path';
import type { Express, Request, Response } from "express";
import type { SupabaseClient } from "@supabase/supabase-js";
import { apiReadRateLimit, publicFormRateLimit } from "./rateLimit.js";
import {
  parseDiretorioCityRoute,
  slugifyCidadeOnly,
  parseDiretorioSlugVariants,
  slugifyTerreiroNome,
} from "./diretorioSlug.js";
import {
  groupItemsByBairro,
  resolveTerreiroBairro,
  shouldGroupCityByBairro,
  slugifyBairro,
} from "../../lib/diretorioBairro.js";
import {
  fetchAllTerreirosRows as fetchRawDirectoryRows,
  fetchTerreirosByCitySlug as fetchRawDirectoryCity,
  fetchTerreirosByEstado as fetchRawDirectoryState,
} from "../../lib/diretorioQuery.js";
import {
  fetchBestGooglePhoto,
  isAllowedGooglePhotoUrl,
  isPublicDirectoryPhotoUrl,
} from "./diretorioPhotoUrl.js";
import { isPlausibleDiretorioCoordinate } from "../../lib/diretorioCoordinates.js";
import { resolveDiretorioTipo } from "../../lib/diretorioTipo.js";
import { isDiretorioListingIndexable, isDiretorioListingPublishable } from "../../lib/diretorioQuality.js";
// Contact availability must never be retained by an application/CDN catalogue cache.
async function cachedJson<T>(_key:string,_ttl:number,load:()=>Promise<T>):Promise<T>{return load();}
async function fetchAllTerreirosRows(sb:SupabaseClient,table:string,select:string){
  const rows=await fetchRawDirectoryRows(sb,table,select,(q,{from,to})=>q.eq('publicacao_status','publicado').not('claimed_by_tenant_id','is',null).range(from,to));
  return enforcePublicDirectoryAccess(sb,rows);
}
async function fetchTerreirosByCitySlug(sb:SupabaseClient,table:string,select:string,estado:string,cidade:string){return enforcePublicDirectoryAccess(sb,await fetchRawDirectoryCity(sb,table,select,estado,cidade));}
async function fetchTerreirosByEstado(sb:SupabaseClient,table:string,select:string,estado:string){return enforcePublicDirectoryAccess(sb,await fetchRawDirectoryState(sb,table,select,estado));}
import { normalizeGiraSchedule } from "../../lib/giraSchedule.js";
import { resolveDiretorioPublicWhatsapp, resolveDiretorioWhatsapp } from "../../lib/diretorioWhatsapp.js";

type Deps = { supabaseAdmin: SupabaseClient };

const TABLE = "terreiros_diretorio";
const SELECT =
  "id, nome, endereco, telefone, whatsapp_atendimento, foto_url, owner_photo_url, cover_photo_url, gallery_photo_urls, link_maps, instagram_url, descricao_publica, orientacoes_visita, tradicao, publicacao_status, cidade, estado, slug, cidade_slug, bairro, bairro_slug, tipo, latitude, longitude, coordinate_source, claimed_by_tenant_id, verified_at, gira_horarios, created_at";
const DIR_CACHE_TTL_SEC = Math.max(60, Number(process.env.DIR_CACHE_TTL_SEC || 600) || 600);

type DirectoryTrafficMetadata = {
  slug: string;
  visitor_id: string | null;
  referrer: string | null;
  source: string | null;
  medium: string | null;
  channel: "google_organic" | "google_ads" | "other";
  google: boolean;
  landing_path: string | null;
};

function cleanTrackingValue(value: unknown, max = 500): string | null {
  const text = String(value || "").trim();
  return text ? text.slice(0, max) : null;
}

function isGoogleReferrer(referrer: string | null): boolean {
  if (!referrer) return false;
  try {
    const hostname = new URL(referrer).hostname.toLowerCase().replace(/^www\./, "");
    return hostname === "google.com" || hostname.startsWith("google.") || hostname.endsWith(".google.com");
  } catch {
    return false;
  }
}

function directoryTrafficMetadata(body: unknown, slug: string): DirectoryTrafficMetadata {
  const input = body && typeof body === "object" ? body as Record<string, unknown> : {};
  const referrer = cleanTrackingValue(input.referrer);
  const source = cleanTrackingValue(input.source, 80)?.toLowerCase() || null;
  const medium = cleanTrackingValue(input.medium, 80)?.toLowerCase() || null;
  const visitorRaw = cleanTrackingValue(input.visitorId, 80);
  const visitorId = visitorRaw && /^[0-9a-f-]{36}$/i.test(visitorRaw) ? visitorRaw : null;
  const google = isGoogleReferrer(referrer) || source === "google" || source === "google_ads";
  const paid = google && (source === "google_ads" || /^(?:cpc|ppc|paid|paid_search)$/.test(medium || ""));
  return {
    slug,
    visitor_id: visitorId,
    referrer,
    source,
    medium,
    channel: paid ? "google_ads" : google ? "google_organic" : "other",
    google,
    landing_path: cleanTrackingValue(input.landingPath),
  };
}

const ESTADO_NOMES: Record<string, string> = {
  AC: "Acre",
  AL: "Alagoas",
  AP: "Amapá",
  AM: "Amazonas",
  BA: "Bahia",
  CE: "Ceará",
  DF: "Distrito Federal",
  ES: "Espírito Santo",
  GO: "Goiás",
  MA: "Maranhão",
  MT: "Mato Grosso",
  MS: "Mato Grosso do Sul",
  MG: "Minas Gerais",
  PA: "Pará",
  PB: "Paraíba",
  PR: "Paraná",
  PE: "Pernambuco",
  PI: "Piauí",
  RJ: "Rio de Janeiro",
  RN: "Rio Grande do Norte",
  RS: "Rio Grande do Sul",
  RO: "Rondônia",
  RR: "Roraima",
  SC: "Santa Catarina",
  SP: "São Paulo",
  SE: "Sergipe",
  TO: "Tocantins",
};

function nomeEstado(uf: string): string {
  const key = String(uf || "").trim().toUpperCase();
  return ESTADO_NOMES[key] || key;
}

function validCoordinate(value: unknown, max: number): number | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && Math.abs(parsed) <= max ? parsed : null;
}

export function resolveDiretorioCardPhotoUrl(row: Record<string, unknown>, slug: string): string | null {
  const ownerPhoto = String(row.owner_photo_url || "").trim();
  if (ownerPhoto) {
    if (isPublicDirectoryPhotoUrl(ownerPhoto)) return ownerPhoto;
    if (isAllowedGooglePhotoUrl(ownerPhoto) && slug) return `${diretorioFotoProxyPath(slug)}?v=3`;
  }

  const sourcePhoto = String(row.foto_url || "").trim();
  if (!sourcePhoto || sourcePhoto.includes("default-user")) return null;
  if (isPublicDirectoryPhotoUrl(sourcePhoto)) return sourcePhoto;
  if (isAllowedGooglePhotoUrl(sourcePhoto) && slug) return `${diretorioFotoProxyPath(slug)}?v=3`;
  return null;
}

function mapRow(row: Record<string, unknown>) {
  if (!row.claimed_by_tenant_id) row = {...row, foto_url:null, owner_photo_url:null, cover_photo_url:null, gallery_photo_urls:[]};
  const slug = String(row.slug || "").trim();
  const cidade = String(row.cidade || "").trim();
  const estado = row.estado ? String(row.estado).trim().toUpperCase() : null;
  const cidadeSlug = String(row.cidade_slug || slugifyCidadeOnly(cidade)).trim();
  const bairroRaw = row.bairro ? String(row.bairro).trim() : null;
  const bairro =
    bairroRaw ||
    resolveTerreiroBairro({ endereco: row.endereco ? String(row.endereco) : null, cidade }) ||
    null;
  const bairroSlug = bairro ? String(row.bairro_slug || slugifyBairro(bairro)).trim() : null;
  const nome = String(row.nome || "Terreiro").trim();
  const latitude = validCoordinate(row.latitude, 90);
  const longitude = validCoordinate(row.longitude, 180);
  const hasCoords =
    latitude !== null &&
    longitude !== null &&
    isPlausibleDiretorioCoordinate(latitude, longitude);
  const whatsapp = resolveDiretorioPublicWhatsapp(row);
  const galleryPhotoUrls = Array.isArray(row.gallery_photo_urls)
    ? row.gallery_photo_urls
        .map((value) => String(value || "").trim())
        .filter((value) => value.startsWith("https://"))
        .slice(0, 8)
    : [];
  return {
    slug,
    nome,
    endereco: row.endereco ? String(row.endereco).trim() : null,
    telefone: row.telefone ? String(row.telefone).trim() : null,
    whatsapp,
    hasWhatsapp: Boolean(whatsapp),
    whatsappDisponivel: row.whatsappDisponivel !== false,
    fotoUrl: resolveDiretorioCardPhotoUrl(row, slug),
    coverPhotoUrl: row.cover_photo_url ? String(row.cover_photo_url).trim() : null,
    galleryPhotoUrls,
    linkMaps: row.link_maps ? String(row.link_maps).trim() : null,
    instagramUrl: row.instagram_url ? String(row.instagram_url).trim() : null,
    descricao: row.descricao_publica ? String(row.descricao_publica).trim() : null,
    orientacoesVisita: row.orientacoes_visita ? String(row.orientacoes_visita).trim() : null,
    tradicao: row.tradicao ? String(row.tradicao).trim() : null,
    publicacaoStatus: row.publicacao_status ? String(row.publicacao_status).trim() : null,
    horariosGira: normalizeGiraSchedule(row.gira_horarios),
    cidade: cidade || null,
    estado,
    cidadeSlug,
    bairro,
    bairroSlug,
    tipo: resolveDiretorioTipo(row.tipo, nome),
    latitude: hasCoords ? latitude : null,
    longitude: hasCoords ? longitude : null,
    coordinateSource: hasCoords ? String(row.coordinate_source || "google_maps_url") : null,
    verificada: Boolean(row.verified_at || row.claimed_by_tenant_id),
    gerenciada: Boolean(row.claimed_by_tenant_id),
    criadaEm: row.created_at ? String(row.created_at) : null,
    indexable: isDiretorioListingIndexable(row),
    perfilUrl: slug ? `/terreiro/${slug}` : null,
    cidadeUrl: estado && cidadeSlug ? `/terreiros/${estado.toLowerCase()}/${cidadeSlug}` : null,
  };
}

function diretorioFotoProxyPath(slug: string): string {
  return `/api/v1/public/diretorio/foto/${encodeURIComponent(slug)}`;
}

export function registerDiretorioPublicRoutes(app: Express, { supabaseAdmin: sb }: Deps) {
  // Check live ownership before serving a prerender; old static files must never resurrect an unlinked listing.
  app.get('/terreiro/:slug', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control','no-store');
    const slug = String(req.params.slug || '');
    if (!/^[a-z0-9-]+$/.test(slug)) return res.status(404).end();
    try {
      const {data,error} = await sb.from(TABLE).select(SELECT).eq('slug',slug).maybeSingle();
      if (error) return res.status(503).send('Não foi possível conferir este perfil. Tente novamente.');
      const [liveRow]=data?await enforcePublicDirectoryAccess(sb,[data]):[];
      if (!liveRow) {
        res.setHeader('X-Robots-Tag','noindex, noimageindex');
        return res.status(410).send('Este perfil não está disponível no diretório AxéCloud.');
      }
      const template=readDirectoryPage(resolveDirectoryPage('landing-dist','__react_shell.html'),'utf8');
      res.type('html');return res.send(renderLiveDirectoryDocument(template,liveRow));
    } catch { return res.status(503).send('Não foi possível conferir este perfil. Tente novamente.'); }
  });

  app.post(
    "/api/v1/public/diretorio/terreiro/:slug/reivindicar",
    publicFormRateLimit,
    async (req: Request, res: Response) => {
      try {
        const variants = parseDiretorioSlugVariants(String(req.params.slug || ""));
        const body = req.body && typeof req.body === "object" ? req.body : {};
        if (String(body.website || "").trim()) {
          return res.status(200).json({ success: true });
        }

        const requesterName = String(body.name || "").trim().slice(0, 120);
        const requesterRole = String(body.role || "").trim().slice(0, 120);
        const requesterEmail = String(body.email || "").trim().toLowerCase().slice(0, 180);
        const requesterPhone = String(body.phone || "").replace(/\D/g, "").slice(0, 15);
        const evidence = String(body.evidence || "").trim().slice(0, 1000);
        const message = String(body.message || "").trim().slice(0, 1500) || null;
        const conversion = body.conversion && typeof body.conversion === "object" ? body.conversion : {};

        if (!variants.length) return res.status(400).json({ error: "Perfil inválido." });
        if (requesterName.length < 3) return res.status(400).json({ error: "Informe seu nome completo." });
        if (requesterRole.length < 2) return res.status(400).json({ error: "Informe sua função na casa." });
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(requesterEmail)) {
          return res.status(400).json({ error: "Informe um e-mail válido." });
        }
        if (requesterPhone.length < 10) return res.status(400).json({ error: "Informe um WhatsApp com DDD." });
        if (evidence.length < 8) {
          return res.status(400).json({ error: "Informe um link ou uma evidência do seu vínculo com a casa." });
        }
        if (body.acceptedTerms !== true) {
          return res.status(400).json({ error: "Confirme que as informações enviadas são verdadeiras." });
        }

        const { data: terreiro, error: terreiroError } = await sb
          .from(TABLE)
          .select("id, nome, slug, verified_at")
          .in("slug", variants)
          .limit(1)
          .maybeSingle();
        if (terreiroError) throw terreiroError;
        if (!terreiro) return res.status(404).json({ error: "Terreiro não encontrado no diretório." });
        if (terreiro.verified_at) {
          return res.status(409).json({ error: "Este perfil já foi verificado. Fale com o suporte em caso de alteração de responsável." });
        }

        const { data: pending, error: pendingError } = await sb
          .from("terreiro_claim_requests")
          .select("id, requester_email, requester_phone")
          .eq("terreiro_id", terreiro.id)
          .eq("status", "pending")
          .limit(50);
        if (pendingError) throw pendingError;
        const duplicate = (pending || []).find((item) =>
          String(item.requester_email || "").toLowerCase() === requesterEmail ||
          String(item.requester_phone || "").replace(/\D/g, "") === requesterPhone,
        );
        if (duplicate) {
          return res.status(409).json({
            error: "Já existe uma solicitação em análise com este e-mail ou WhatsApp.",
            requestId: duplicate.id,
          });
        }

        const { data: claim, error: claimError } = await sb
          .from("terreiro_claim_requests")
          .insert({
            terreiro_id: terreiro.id,
            requester_name: requesterName,
            requester_role: requesterRole,
            requester_email: requesterEmail,
            requester_phone: requesterPhone,
            evidence,
            message,
          })
          .select("id, status, created_at")
          .single();
        if (claimError) throw claimError;

        try {
          const { insertConversionEvent } = await import("./publicConversionTracking.js");
          await insertConversionEvent(
            sb,
            req,
            {
              ...conversion,
              eventName: "claim_completed",
              ctaId: "directory-profile-claim",
              metadata: { slug: String(terreiro.slug || variants[0]), claimId: claim.id },
            },
            { allowCompleted: true },
          );
        } catch (metricError) {
          console.warn("[public/diretorio/reivindicar] conversion metric failed:", metricError);
        }

        return res.status(201).json({
          success: true,
          requestId: claim.id,
          status: claim.status,
          message: "Solicitação enviada. Nossa equipe fará a verificação dos dados.",
        });
      } catch (e: unknown) {
        console.error("[public/diretorio/reivindicar]", e);
        const errorText = String((e as { message?: string })?.message || "");
        if (/terreiro_claim_requests|schema cache|does not exist/i.test(errorText)) {
          return res.status(503).json({ error: "O serviço de reivindicação está sendo configurado. Tente novamente em instantes." });
        }
        return res.status(500).json({ error: "Não foi possível enviar a solicitação. Tente novamente." });
      }
    },
  );

  app.post(
    "/api/v1/public/diretorio/reivindicacao/acompanhar",
    publicFormRateLimit,
    async (req: Request, res: Response) => {
      try {
        const body = req.body && typeof req.body === "object" ? req.body : {};
        const variants = parseDiretorioSlugVariants(String(body.slug || ""));
        const requesterEmail = String(body.email || "").trim().toLowerCase().slice(0, 180);
        if (!variants.length) return res.status(400).json({ error: "Perfil inválido." });
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(requesterEmail)) {
          return res.status(400).json({ error: "Informe o mesmo e-mail usado na solicitação." });
        }

        const { data: terreiro, error: terreiroError } = await sb
          .from(TABLE)
          .select("id, nome, slug, claimed_by_tenant_id, verified_at")
          .in("slug", variants)
          .limit(1)
          .maybeSingle();
        if (terreiroError) throw terreiroError;
        if (!terreiro) return res.status(404).json({ error: "Perfil não encontrado." });

        const { data: claim, error: claimError } = await sb
          .from("terreiro_claim_requests")
          .select("id, status, requester_email, claimed_tenant_id, created_at, reviewed_at, updated_at")
          .eq("terreiro_id", terreiro.id)
          .eq("requester_email", requesterEmail)
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle();
        if (claimError) throw claimError;
        if (!claim) {
          return res.status(404).json({ error: "Não encontramos uma solicitação para este perfil com esse e-mail." });
        }

        const linked = Boolean(claim.claimed_tenant_id || terreiro.claimed_by_tenant_id);
        return res.json({
          requestId: claim.id,
          protocol: String(claim.id).slice(0, 8).toUpperCase(),
          status: linked ? "linked" : claim.status,
          createdAt: claim.created_at,
          reviewedAt: claim.reviewed_at,
          updatedAt: claim.updated_at,
          terreiro: { nome: terreiro.nome, slug: terreiro.slug },
          nextAction:
            claim.status === "approved" && !linked
              ? { label: "Criar acesso e conectar a casa", href: `/register?claim=${encodeURIComponent(claim.id)}` }
              : linked
                ? { label: "Entrar no AxéCloud", href: "/entrar" }
                : null,
        });
      } catch (e: unknown) {
        console.error("[public/diretorio/reivindicacao/acompanhar]", e);
        return res.status(500).json({ error: "Não foi possível consultar a solicitação agora." });
      }
    },
  );

  app.get(
    "/api/v1/public/diretorio/reivindicacao/:claimId/cadastro",
    apiReadRateLimit,
    async (req: Request, res: Response) => {
      try {
        const claimId = String(req.params.claimId || "").trim();
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(claimId)) {
          return res.status(400).json({ error: "Protocolo inválido." });
        }

        const { data: claim, error: claimError } = await sb
          .from("terreiro_claim_requests")
          .select("id, status, requester_name, requester_role, requester_email, requester_phone, claimed_tenant_id, terreiro_id")
          .eq("id", claimId)
          .maybeSingle();
        if (claimError) throw claimError;
        if (!claim) return res.status(404).json({ error: "Solicitação não encontrada." });
        if (claim.status === "rejected") {
          return res.status(409).json({ error: "Esta solicitação foi recusada e não pode ser usada no cadastro." });
        }
        if (claim.status !== "approved" && claim.status !== "pending") {
          return res.status(409).json({ error: "Esta solicitação não está disponível para cadastro." });
        }
        if (claim.claimed_tenant_id) {
          return res.status(409).json({ error: "Esta casa já foi conectada a uma conta." });
        }

        const { data: terreiro, error: terreiroError } = await sb
          .from(TABLE)
          .select("id, nome, slug, endereco, cidade, estado, bairro, foto_url, owner_photo_url, cover_photo_url, publicacao_status, claimed_by_tenant_id")
          .eq("id", claim.terreiro_id)
          .maybeSingle();
        if (terreiroError) throw terreiroError;
        if (!terreiro) return res.status(404).json({ error: "Perfil do terreiro não encontrado." });
        if (terreiro.claimed_by_tenant_id) {
          return res.status(409).json({ error: "Esta casa já foi conectada a uma conta." });
        }

        return res.json({
          claimId: claim.id,
          protocol: String(claim.id).slice(0, 8).toUpperCase(),
          status: claim.status,
          canRegister: claim.status === "approved",
          nomeTerreiro: String(terreiro.nome || "").trim(),
          nomeZelador: String(claim.requester_name || "").trim(),
          requesterRole: String(claim.requester_role || "").trim() || null,
          email: String(claim.requester_email || "").trim().toLowerCase(),
          whatsapp: String(claim.requester_phone || "").trim(),
          endereco: terreiro.endereco ? String(terreiro.endereco).trim() : "",
          cidade: terreiro.cidade ? String(terreiro.cidade).trim() : "",
          estado: terreiro.estado ? String(terreiro.estado).trim().toUpperCase() : "",
          bairro: terreiro.bairro ? String(terreiro.bairro).trim() : "",
          photoUrl: terreiro.owner_photo_url
            ? String(terreiro.owner_photo_url).trim()
            : terreiro.foto_url
              ? "/api/v1/public/diretorio/terreiro/" + encodeURIComponent(String(terreiro.slug || "")) + "/foto"
              : null,
          coverPhotoUrl: terreiro.cover_photo_url ? String(terreiro.cover_photo_url).trim() : null,
          publicacaoStatus: String(terreiro.publicacao_status || ""),
          terreiro: { nome: terreiro.nome, slug: terreiro.slug },
        });
      } catch (e: unknown) {
        console.error("[public/diretorio/reivindicacao/cadastro]", e);
        return res.status(500).json({ error: "Não foi possível carregar os dados da solicitação." });
      }
    },
  );

  app.get("/api/v1/public/diretorio/cidades", apiReadRateLimit, async (_req: Request, res: Response) => {
    try {
      const payload = await cachedJson<{ cidades: unknown[] }>(
        "cidades",
        DIR_CACHE_TTL_SEC,
        async () => {
          const data = await fetchAllTerreirosRows(
            sb,
            TABLE,
            "nome, endereco, link_maps, slug, cidade, estado, cidade_slug, tipo, claimed_by_tenant_id, publicacao_status",
          );

          const map = new Map<
            string,
            { cidade: string; estado: string | null; cidadeSlug: string; count: number }
          >();

          for (const row of data || []) {
            if (!isDiretorioListingPublishable(row)) continue;
            if (resolveDiretorioTipo(row.tipo, String(row.nome || "")) !== "terreiro") continue;
            const cidade = String(row.cidade || "").trim();
            if (!cidade) continue;
            const estado = row.estado ? String(row.estado).trim().toUpperCase() : null;
            const cidadeSlug = String(row.cidade_slug || slugifyCidadeOnly(cidade)).trim();
            const uf = estado?.toLowerCase() || "br";
            const key = `${uf}:${cidadeSlug}`;
            const cur = map.get(key);
            if (cur) cur.count += 1;
            else map.set(key, { cidade, estado, cidadeSlug, count: 1 });
          }

          const cidades = [...map.values()].sort(
            (a, b) => b.count - a.count || a.cidade.localeCompare(b.cidade, "pt-BR"),
          );
          return { cidades };
        },
      );

      res.setHeader("Cache-Control", "no-store");
      res.setHeader("X-Dir-Cache", "enabled");
      res.json(payload);
    } catch (e: unknown) {
      console.error("[public/diretorio/cidades]", e);
      res.status(500).json({ error: "Erro ao listar cidades do diretório." });
    }
  });

  app.get("/api/v1/public/diretorio/export", apiReadRateLimit, async (_req: Request, res: Response) => {
    try {
      const payload = await cachedJson<{ generatedAt: string; items: ReturnType<typeof mapRow>[] }>(
        "export:public",
        DIR_CACHE_TTL_SEC,
        async () => {
          const data = await fetchAllTerreirosRows(sb, TABLE, SELECT);
          const items = (data || [])
            .filter((row) => isDiretorioListingPublishable(row))
            .map((row) => mapRow(row))
            .filter((row) => row.tipo === "terreiro");
          return { generatedAt: new Date().toISOString(), items };
        },
      );

      res.setHeader("Cache-Control", "no-store");
      res.setHeader("X-Dir-Cache", "enabled");
      res.json(payload);
    } catch (e: unknown) {
      console.error("[public/diretorio/export]", e);
      res.status(500).json({ error: "Erro ao exportar o diretorio publico." });
    }
  });

  app.get("/api/v1/public/diretorio/mapa", apiReadRateLimit, async (_req: Request, res: Response) => {
    try {
      const data = await fetchAllTerreirosRows(
        sb,
        TABLE,
        "nome, endereco, link_maps, instagram_url, slug, cidade, estado, tipo, latitude, longitude, claimed_by_tenant_id, verified_at, publicacao_status",
      );
      const rows = (data || [])
        .filter((row) => isDiretorioListingPublishable(row))
        .map((row) => mapRow(row))
        .filter((row) => row.tipo === "terreiro" && row.latitude !== null && row.longitude !== null);
      const cities = [...new Set(rows.map((row) => String(row.cidade || "")))];
      const ufs = [...new Set(rows.map((row) => String(row.estado || "")))];
      res.setHeader("Cache-Control", "no-store");
      res.json({
        v: 2,
        t: { listed: rows.length, exact: rows.length },
        cities,
        ufs,
        s: rows.map((row) => row.slug),
        n: rows.map((row) => row.nome),
        c: rows.map((row) => cities.indexOf(String(row.cidade || ""))),
        e: rows.map((row) => ufs.indexOf(String(row.estado || ""))),
        a: rows.map((row) => Math.round(Number(row.latitude) * 100000)),
        o: rows.map((row) => Math.round(Number(row.longitude) * 100000)),
        r: rows.map((row) => (row.verificada ? 1 : 0)),
        m: rows.map((row) => (row.gerenciada ? 1 : 0)),
        i: rows.map((row) => row.instagramUrl || ""),
      });
    } catch (error: unknown) {
      console.error("[public/diretorio/mapa]", error);
      res.status(500).json({ error: "Erro ao carregar pontos do mapa." });
    }
  });

  /** Proxy de foto (Google bloqueia hotlink direto no browser). */
  app.get("/api/v1/public/diretorio/foto/:slug", apiReadRateLimit, async (req: Request, res: Response) => {
    try {
      const variants = parseDiretorioSlugVariants(String(req.params.slug || ""));
      if (!variants.length) return res.status(400).end();

      const { data, error } = await sb
        .from(TABLE)
        .select("foto_url, owner_photo_url, claimed_by_tenant_id, slug")
        .in("slug", variants)
        .limit(1)
        .maybeSingle();
      if (error) throw error;

      if (!data?.claimed_by_tenant_id) return res.status(404).end();
      if(!(await enforcePublicDirectoryAccess(sb,[data])).length)return res.status(404).end();
      const ownerPhotoUrl = data?.owner_photo_url ? String(data.owner_photo_url).trim() : "";
      if (isPublicDirectoryPhotoUrl(ownerPhotoUrl)) {
        res.setHeader("Cache-Control", "public, max-age=3600, s-maxage=86400");
        return res.redirect(307, ownerPhotoUrl);
      }

      const rawUrl = data?.foto_url ? String(data.foto_url).trim() : "";
      if (isPublicDirectoryPhotoUrl(rawUrl)) {
        res.setHeader("Cache-Control", "public, max-age=3600, s-maxage=86400");
        return res.redirect(307, rawUrl);
      }

      // Foto é opcional. Uma origem ausente/expirada não deve transformar a
      // página pública em uma sequência de erros 404; o cliente usa o 204 para
      // ativar o placeholder visual já existente. Cache curto: o photo-sweep
      // pode substituir a origem temporária por uma cópia permanente depois.
      if (!rawUrl || !isAllowedGooglePhotoUrl(rawUrl)) {
        res.setHeader("Cache-Control", "public, max-age=300, s-maxage=1800");
        return res.status(204).end();
      }

      const photo = await fetchBestGooglePhoto(rawUrl);
      if (!photo) {
        console.warn("[public/diretorio/foto] sem imagem útil", variants[0]);
        // URLs do Maps expiram. Não mantenha o 204 por um dia inteiro porque
        // o varredor pode recuperar e persistir uma foto nova a qualquer momento.
        res.setHeader("Cache-Control", "public, max-age=300, s-maxage=1800");
        return res.status(204).end();
      }

      res.setHeader("Content-Type", photo.contentType);
      res.setHeader("Cache-Control", "public, max-age=86400, s-maxage=604800");
      // nosemgrep: javascript.express.security.audit.xss.direct-response-write.direct-response-write -- buffer passed strict image magic-byte validation; SVG is rejected
      res.send(photo.buf);
    } catch (e: unknown) {
      console.error("[public/diretorio/foto]", e);
      res.status(500).end();
    }
  });

  /** Terreiro individual — registrar antes de /:estado/:cidade (evita "terreiro" ser lido como UF "te"). */
  app.get(
    "/api/v1/public/diretorio/terreiro/:slug",
    apiReadRateLimit,
    async (req: Request, res: Response) => {
      try {
        const variants = parseDiretorioSlugVariants(String(req.params.slug || ""));
        if (!variants.length) {
          return res.status(400).json({ error: "Slug inválido." });
        }

        const { data, error } = await sb.from(TABLE).select(SELECT).in("slug", variants).limit(1).maybeSingle();
        if (error) throw error;
        if (!data) return res.status(404).json({ error: "Terreiro não encontrado no diretório." });

        const [liveRow]=await enforcePublicDirectoryAccess(sb,[data]);
        if(!liveRow)return res.status(404).json({error:'Terreiro não encontrado.'});
        const publicItem = mapRow(liveRow);
        if (!isDiretorioListingPublishable(data as Record<string, unknown>) || publicItem.tipo !== 'terreiro') {
          return res.status(404).json({ error: "Este perfil ainda não possui dados públicos confiáveis." });
        }

        let tradicao: string | null = publicItem.tradicao;
        const ownerId = String((data as Record<string, unknown>).claimed_by_tenant_id || "").trim();
        if (ownerId) {
          const { data: ownerProfile, error: ownerProfileError } = await sb
            .from("perfil_lider")
            .select("tradicao, descricao_publica, whatsapp, whatsapp_publico")
            .eq("id", ownerId)
            .is("deleted_at", null)
            .maybeSingle();
          if (ownerProfileError) {
            console.warn("[public/diretorio/terreiro] perfil vinculado:", ownerProfileError.message);
          } else if (ownerProfile) {
            if (!tradicao && ownerProfile.tradicao) {
              tradicao = String(ownerProfile.tradicao);
            }
            if (!publicItem.descricao && ownerProfile.descricao_publica) {
              publicItem.descricao = String(ownerProfile.descricao_publica).trim();
            }
            const leaderWa = ownerProfile.whatsapp_publico || ownerProfile.whatsapp;
            if (publicItem.whatsappDisponivel && leaderWa && !publicItem.whatsapp) {
              const normalized = resolveDiretorioWhatsapp(leaderWa, null);
              if (normalized) {
                publicItem.whatsapp = normalized;
                publicItem.hasWhatsapp = true;
              }
            }
            if (publicItem.whatsappDisponivel && leaderWa && !publicItem.telefone) {
              publicItem.telefone = String(leaderWa);
            }
          }
        }

        res.setHeader("Cache-Control", "no-store");
        res.json({ ...publicItem, tradicao });
      } catch (e: unknown) {
        console.error("[public/diretorio/terreiro]", e);
        res.status(500).json({ error: "Erro ao carregar terreiro." });
      }
    },
  );

  // Revalidate at the moment of contact, including buttons on already-open pages.
  app.get('/api/v1/public/diretorio/terreiro/:slug/contato',publicFormRateLimit,async(req,res)=>{
    res.setHeader('Cache-Control','no-store');
    try{
      const slug=String(req.params.slug||'');
      const [row]=await enforcePublicDirectoryAccess(sb,[{slug}]);
      if(!row||!row.hasWhatsapp)return res.status(404).send('WhatsApp indisponível para esta casa.');
      const link=buildDiretorioWhatsappHref({nome:String(row.nome||'a casa'),whatsapp:row.whatsapp});
      if(!link)return res.status(404).send('WhatsApp indisponível para esta casa.');
      return res.redirect(302,link);
    }catch{return res.status(503).send('Não foi possível conferir o contato agora.');}
  });

  /** Registra interesse explícito no contato da casa sem expor o número no log. */
  app.post(
    "/api/v1/public/diretorio/terreiro/:slug/whatsapp-click",
    publicFormRateLimit,
    async (req: Request, res: Response) => {
      try {
        const variants = parseDiretorioSlugVariants(String(req.params.slug || ""));
        if (!variants.length) return res.status(400).json({ error: "Slug inválido." });

        const { data, error } = await sb.from(TABLE).select(SELECT).in("slug", variants).limit(1).maybeSingle();
        if (error) throw error;
        if (!data || !isDiretorioListingPublishable(data as Record<string, unknown>)) {
          return res.status(404).json({ error: "Terreiro não encontrado." });
        }

        const [liveRow]=await enforcePublicDirectoryAccess(sb,[data]);
        if(!liveRow)return res.status(404).json({error:'Terreiro não encontrado.'});
        const publicItem = mapRow(liveRow);
        if (publicItem.tipo !== "terreiro" || !publicItem.gerenciada || !publicItem.hasWhatsapp) {
          return res.status(404).json({ error: "WhatsApp não disponível para este terreiro." });
        }

        const traffic = directoryTrafficMetadata(req.body, publicItem.slug);
        if (traffic.visitor_id) {
          const dedupeSince = new Date(Date.now() - 30 * 60 * 1000).toISOString();
          const { data: existing, error: existingError } = await sb
            .from("access_logs")
            .select("id")
            .eq("event_type", "directory.whatsapp_click")
            .eq("target_type", "directory_terreiro")
            .eq("target_id", String(data.id))
            .gte("created_at", dedupeSince)
            .contains("metadata", { visitor_id: traffic.visitor_id })
            .limit(1);
          if (existingError) throw existingError;
          if ((existing || []).length > 0) return res.status(204).end();
        }

        const { error: logError } = await sb.from("access_logs").insert({
          event_type: "directory.whatsapp_click",
          target_type: "directory_terreiro",
          target_id: String(data.id),
          description: `Clique no WhatsApp: ${publicItem.nome}`.slice(0, 500),
          metadata: { ...traffic, action: "whatsapp" },
        });
        if (logError) throw logError;
        res.status(204).end();
      } catch (e: unknown) {
        console.error("[public/diretorio/whatsapp-click]", e);
        res.status(500).json({ error: "Erro ao registrar contato." });
      }
    },
  );

  app.post(
    "/api/v1/public/diretorio/reivindicacao/:claimId/progresso",
    publicFormRateLimit,
    async (req: Request, res: Response) => {
      try {
        const claimId = String(req.params.claimId || "").trim();
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(claimId)) {
          return res.status(400).json({ error: "Protocolo inválido." });
        }
        const requestedEvent = String(req.body?.event || "").trim();
        const eventType = requestedEvent === "opened"
          ? "activation_opened"
          : requestedEvent === "started"
            ? "activation_started"
            : null;
        if (!eventType) return res.status(400).json({ error: "Etapa inválida." });

        const { data: claim, error } = await sb
          .from("terreiro_claim_requests")
          .select("id, status, claimed_tenant_id")
          .eq("id", claimId)
          .maybeSingle();
        if (error) throw error;
        if (!claim) return res.status(404).json({ error: "Reivindicação não encontrada." });
        if (String(claim.status) !== "approved" || claim.claimed_tenant_id) {
          return res.status(409).json({ error: "Esta ativação não está disponível." });
        }

        const { recordClaimActivationEvent } = await import("./directoryClaimActivation.js");
        await recordClaimActivationEvent(sb, claimId, eventType, {
          metadata: { userAgent: String(req.headers["user-agent"] || "").slice(0, 300) },
        });
        return res.status(204).end();
      } catch (error) {
        console.warn("[public/diretorio/reivindicacao/progresso]", error);
        return res.status(204).end();
      }
    },
  );
  /** Conta somente a ação explícita nos botões que levam ao perfil público. */
  app.post(
    "/api/v1/public/diretorio/terreiro/:slug/profile-click",
    publicFormRateLimit,
    async (req: Request, res: Response) => {
      try {
        const variants = parseDiretorioSlugVariants(String(req.params.slug || ""));
        if (!variants.length) return res.status(400).json({ error: "Slug inválido." });

        const { data, error } = await sb.from(TABLE).select(SELECT).in("slug", variants).limit(1).maybeSingle();
        if (error) throw error;
        if (!data || !isDiretorioListingPublishable(data as Record<string, unknown>)) {
          return res.status(404).json({ error: "Terreiro não encontrado." });
        }

        const [liveRow]=await enforcePublicDirectoryAccess(sb,[data]);
        if(!liveRow)return res.status(404).json({error:'Terreiro não encontrado.'});
        const publicItem = mapRow(liveRow);
        if (publicItem.tipo !== "terreiro") return res.status(404).json({ error: "Terreiro não encontrado." });

        const traffic = directoryTrafficMetadata(req.body, publicItem.slug);
        const { error: logError } = await sb.from("access_logs").insert({
          event_type: "directory.profile_click",
          target_type: "directory_terreiro",
          target_id: String(data.id),
          description: `Clique em Ver perfil: ${publicItem.nome}`.slice(0, 500),
          metadata: traffic,
        });
        if (logError) throw logError;
        res.status(204).end();
      } catch (e: unknown) {
        console.error("[public/diretorio/profile-click]", e);
        res.status(500).json({ error: "Erro ao registrar visita." });
      }
    },
  );

  /** Registra quem chegou diretamente a um perfil por uma busca do Google. */
  app.post(
    "/api/v1/public/diretorio/terreiro/:slug/google-view",
    publicFormRateLimit,
    async (req: Request, res: Response) => {
      try {
        const variants = parseDiretorioSlugVariants(String(req.params.slug || ""));
        if (!variants.length) return res.status(400).json({ error: "Slug inválido." });

        const traffic = directoryTrafficMetadata(req.body, variants[0]);
        if (!traffic.google) return res.status(204).end();

        const { data, error } = await sb.from(TABLE).select(SELECT).in("slug", variants).limit(1).maybeSingle();
        if (error) throw error;
        if (!data || !isDiretorioListingPublishable(data as Record<string, unknown>)) {
          return res.status(404).json({ error: "Terreiro não encontrado." });
        }
        const [liveRow]=await enforcePublicDirectoryAccess(sb,[data]);
        if(!liveRow)return res.status(404).json({error:'Terreiro não encontrado.'});
        const publicItem = mapRow(liveRow);
        if (publicItem.tipo !== "terreiro") return res.status(404).json({ error: "Terreiro não encontrado." });

        if (traffic.visitor_id) {
          const dayStart = new Date();
          dayStart.setUTCHours(0, 0, 0, 0);
          const { data: existing, error: existingError } = await sb
            .from("access_logs")
            .select("id")
            .eq("event_type", "directory.profile_google_view")
            .eq("target_type", "directory_terreiro")
            .eq("target_id", String(data.id))
            .gte("created_at", dayStart.toISOString())
            .contains("metadata", { visitor_id: traffic.visitor_id })
            .limit(1);
          if (existingError) throw existingError;
          if ((existing || []).length > 0) return res.status(204).end();
        }

        const { error: logError } = await sb.from("access_logs").insert({
          event_type: "directory.profile_google_view",
          target_type: "directory_terreiro",
          target_id: String(data.id),
          description: `Visita do Google ao perfil: ${publicItem.nome}`.slice(0, 500),
          metadata: traffic,
        });
        if (logError) throw logError;
        res.status(204).end();
      } catch (e: unknown) {
        console.error("[public/diretorio/google-view]", e);
        res.status(500).json({ error: "Erro ao registrar origem da visita." });
      }
    },
  );

  app.get(
    "/api/v1/public/diretorio/uf/:estado",
    apiReadRateLimit,
    async (req: Request, res: Response) => {
      try {
        const estado = String(req.params.estado || "")
          .trim()
          .toUpperCase();
        if (!/^[A-Z]{2}$/.test(estado)) {
          return res.status(400).json({ error: "Estado inválido." });
        }

        const payload = await cachedJson<{
          estado: string;
          nomeEstado: string;
          total: number;
          totalTerreiros: number;
          items: ReturnType<typeof mapRow>[];
        }>(`uf:${estado}`, DIR_CACHE_TTL_SEC, async () => {
          const data = await fetchTerreirosByEstado(sb, TABLE, SELECT, estado);
          const terreiros = data
            .filter((row) => isDiretorioListingPublishable(row))
            .map((row) => mapRow(row))
            .filter((item) => item.tipo === "terreiro");
          if (terreiros.length === 0) {
            const err = new Error("empty-uf") as Error & { status: number };
            err.status = 404;
            throw err;
          }
          return {
            estado,
            nomeEstado: nomeEstado(estado),
            total: terreiros.length,
            totalTerreiros: terreiros.length,
            items: terreiros,
          };
        });

        const requestedLimit = Number(req.query.limit);
        const limit =
          Number.isFinite(requestedLimit) && requestedLimit > 0
            ? Math.min(Math.floor(requestedLimit), 500)
            : null;
        const responseItems = limit ? payload.items.slice(0, limit) : payload.items;

        res.setHeader("Cache-Control", "no-store");
        res.setHeader("X-Dir-Cache", "enabled");
        res.json({ ...payload, items: responseItems });
      } catch (e: unknown) {
        if (e && typeof e === "object" && "status" in e && (e as { status: number }).status === 404) {
          return res.status(404).json({ error: "Nenhum terreiro público encontrado neste estado." });
        }
        console.error("[public/diretorio/uf]", e);
        res.status(500).json({ error: "Erro ao carregar terreiros do estado." });
      }
    },
  );

  app.get(
    "/api/v1/public/diretorio/:estado/:cidade",
    apiReadRateLimit,
    async (req: Request, res: Response) => {
      try {
        const parsed = parseDiretorioCityRoute(
          String(req.params.estado || ""),
          String(req.params.cidade || ""),
        );
        if (!parsed) return res.status(400).json({ error: "Rota de cidade inválida." });

        const { estado, cidadeSlug } = parsed;
        const cacheKey = `cidade:${estado.toLowerCase()}:${cidadeSlug}`;

        const payload = await cachedJson<{
          estado: string;
          cidade: string;
          cidadeSlug: string;
          total: number;
          totalTerreiros: number;
          totalLojas: number;
          items: ReturnType<typeof mapRow>[];
          bairros?: ReturnType<typeof groupItemsByBairro>;
        }>(cacheKey, DIR_CACHE_TTL_SEC, async () => {
          const data = await fetchTerreirosByCitySlug(sb, TABLE, SELECT, estado, cidadeSlug);
          const items = data
            .filter((row) => isDiretorioListingPublishable(row))
            .map((row) => mapRow(row));
          const terreiros = items.filter((item) => item.tipo === "terreiro");
          if (terreiros.length === 0) {
            const err = new Error("empty-city") as Error & { status: number };
            err.status = 404;
            throw err;
          }
          const first = terreiros[0];
          const cidadeLabel =
            first?.cidade ||
            cidadeSlug.replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
          const bairros = shouldGroupCityByBairro(cidadeSlug, terreiros)
            ? groupItemsByBairro(terreiros)
            : undefined;
          return {
            estado: first?.estado || estado.toUpperCase(),
            cidade: cidadeLabel,
            cidadeSlug,
            total: terreiros.length,
            totalTerreiros: terreiros.length,
            totalLojas: 0,
            items: terreiros,
            bairros,
          };
        });

        const requestedLimit = Number(req.query.limit);
        const limit = Number.isFinite(requestedLimit) && requestedLimit > 0
          ? Math.min(Math.floor(requestedLimit), 200)
          : null;
        const responseItems = limit ? payload.items.slice(0, limit) : payload.items;

        res.setHeader("Cache-Control", "no-store");
        res.setHeader("X-Dir-Cache", "enabled");
        res.json({
          ...payload,
          items: responseItems,
          bairros: limit ? undefined : payload.bairros,
        });
      } catch (e: unknown) {
        if (e && typeof e === "object" && "status" in e && (e as { status: number }).status === 404) {
          return res.status(404).json({ error: "Nenhum terreiro público encontrado nesta cidade." });
        }
        console.error("[public/diretorio/cidade]", e);
        res.status(500).json({ error: "Erro ao carregar terreiros da cidade." });
      }
    },
  );
}
