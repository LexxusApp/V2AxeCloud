import type { Express, Request, Response } from "express";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  DIRETORIO_SEO_TEMPLATE_LASTMOD,
  buildCityPrerenderPage,
  buildMinimalSeoHtmlDocument,
  buildSitemapXml,
  buildTerreiroPrerenderPage,
  buildDiretorioHeadInject,
  buildDiretorioBodyInject,
  staticSitemapRoutes,
  type DiretorioSeoTerreiro,
} from "../../lib/diretorioSeoShared.js";
import { fetchAllTerreirosRowsResilient, fetchTerreirosByCitySlug } from "../../lib/diretorioQuery.js";
import {
  isDiretorioListingIndexable,
  isDiretorioListingPublishable,
  isDiretorioPriorityIndexSlug,
} from "../../lib/diretorioQuality.js";
import { resolveDiretorioTipo } from "../../lib/diretorioTipo.js";
import { apiReadRateLimit } from "./rateLimit.js";
import {enforcePublicDirectoryAccess} from './directoryPublicAccess.js';
import {
  parseDiretorioCityRoute,
  slugifyCidadeOnly,
  parseDiretorioSlugVariants,
  slugifyTerreiroNome,
} from "./diretorioSlug.js";

const TABLE = "terreiros_diretorio";
const SELECT =
  "nome, endereco, telefone, foto_url, owner_photo_url, link_maps, cidade, estado, slug, cidade_slug, bairro, tipo, latitude, longitude, claimed_by_tenant_id, verified_at, publicacao_status";

function sitemapLastModified(rawModified: string): string | undefined {
  if (rawModified && !Number.isNaN(new Date(rawModified).getTime())) {
    const date = new Date(rawModified).toISOString().slice(0, 10);
    return date > DIRETORIO_SEO_TEMPLATE_LASTMOD ? date : DIRETORIO_SEO_TEMPLATE_LASTMOD;
  }
  return DIRETORIO_SEO_TEMPLATE_LASTMOD;
}

function mapSeoRow(row: Record<string, unknown>): DiretorioSeoTerreiro {
  const slug = String(row.slug || "").trim();
  const cidade = String(row.cidade || "").trim();
  const estado = row.estado ? String(row.estado).trim().toUpperCase() : null;
  const cidadeSlug = String(row.cidade_slug || slugifyCidadeOnly(cidade)).trim();
  return {
    slug,
    nome: String(row.nome || "Terreiro").trim(),
    endereco: row.endereco ? String(row.endereco).trim() : null,
    telefone: row.telefone ? String(row.telefone).trim() : null,
    fotoUrl:
      row.foto_url && !String(row.foto_url).includes("default-user") && slug
        ? `/api/v1/public/diretorio/foto/${encodeURIComponent(slug)}`
        : null,
    linkMaps: row.link_maps ? String(row.link_maps).trim() : null,
    cidade: cidade || null,
    estado,
    cidadeSlug,
    cidadeUrl: estado && cidadeSlug ? `/terreiros/${estado.toLowerCase()}/${cidadeSlug}` : null,
    bairro: row.bairro ? String(row.bairro).trim() : null,
    latitude: Number.isFinite(Number(row.latitude)) ? Number(row.latitude) : null,
    longitude: Number.isFinite(Number(row.longitude)) ? Number(row.longitude) : null,
    verificada: Boolean(row.verified_at || row.claimed_by_tenant_id),
  };
}

/** Replace stale prerender data while preserving the current React shell and assets. */
export function renderLiveDirectoryDocument(template:string,row:Record<string,unknown>):string{
  const page=buildTerreiroPrerenderPage(mapSeoRow(row),{indexable:isDiretorioListingIndexable(row)});
  return template
    .replace(/<!-- SEO_HEAD_INJECT -->[\s\S]*?<!-- \/SEO_HEAD_INJECT -->/,()=>`<!-- SEO_HEAD_INJECT -->\n${buildDiretorioHeadInject(page)}\n<!-- /SEO_HEAD_INJECT -->`)
    .replace(/<!-- SEO_BODY_INJECT -->[\s\S]*?<!-- \/SEO_BODY_INJECT -->/,()=>`<!-- SEO_BODY_INJECT -->\n${buildDiretorioBodyInject(page)}\n<!-- /SEO_BODY_INJECT -->`);
}

function siteOrigin(): string {
  const raw = (process.env.SITE_URL || process.env.VITE_SITE_URL || "https://axecloud.com.br").trim();
  try {
    const u = new URL(raw);
    return `${u.protocol}//${u.host}`;
  } catch {
    return "https://axecloud.com.br";
  }
}

const SITEMAP_BUDGET_MS = 12_000;
const SITEMAP_DIRETORIO_SELECT =
  "nome, endereco, telefone, foto_url, owner_photo_url, link_maps, cidade, estado, cidade_slug, slug, tipo, claimed_by_tenant_id, publicacao_status, verified_at, created_at, updated_at";

async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error("sitemap_timeout")), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function buildDiretorioSitemapRoutes(sb: SupabaseClient) {
  const data = await enforcePublicDirectoryAccess(sb,await fetchAllTerreirosRowsResilient(sb, TABLE, SITEMAP_DIRETORIO_SELECT));

  const routes = staticSitemapRoutes();

  const cityRoutes = new Map<string, string | undefined>();
  for (const row of data || []) {
    if (!isDiretorioListingPublishable(row)) continue;
    if (resolveDiretorioTipo(row.tipo, String(row.nome || '')) !== 'terreiro') continue;
    const cidade = String(row.cidade || "").trim();
    if (!cidade) continue;
    const estado = row.estado ? String(row.estado).trim().toUpperCase() : "SP";
    const cidadeSlug = String(row.cidade_slug || slugifyCidadeOnly(cidade)).trim();
    const cityPath = `/terreiros/${estado.toLowerCase()}/${cidadeSlug}`;
    const rawModified = String(row.updated_at || row.created_at || "").trim();
    const modifiedDate = sitemapLastModified(rawModified);
    const previousCityDate = cityRoutes.get(cityPath);
    if (!previousCityDate || (modifiedDate && modifiedDate > previousCityDate)) {
      cityRoutes.set(cityPath, modifiedDate);
    }

    // Mesma elegibilidade usada no HTML público e no prerender.
    const slug = String(row.slug || "").trim();
    if (slug && isDiretorioListingIndexable(row)) {
      const featured = isDiretorioPriorityIndexSlug(slug);
      routes.push({
        path: `/terreiro/${slug}`,
        changeFrequency: featured ? "weekly" : "monthly",
        priority: featured ? 0.9 : 0.65,
        lastModified: modifiedDate,
      });
    }
  }

  // Geographic directory landing pages remain accessible but are not indexed.

  return routes;
}

export function registerDiretorioSeoRoutes(app: Express, { supabaseAdmin: sb }: { supabaseAdmin: SupabaseClient }) {
  app.get("/sitemap.xml", apiReadRateLimit, async (_req: Request, res: Response) => {
    let routes = staticSitemapRoutes();
    try {
      routes = await withTimeout(buildDiretorioSitemapRoutes(sb), SITEMAP_BUDGET_MS);
    } catch (e: unknown) {
      console.error("[sitemap.xml] diretório falhou, servindo rotas estáticas", e);
    }

    const xml = buildSitemapXml(siteOrigin(), routes);
    res.status(200);
    res.setHeader("Content-Type", "application/xml; charset=utf-8");
    res.setHeader("Cache-Control", "public, max-age=3600, s-maxage=7200");
    res.send(xml);
  });

  app.get(
    "/api/v1/public/diretorio/render/terreiro/:slug",
    apiReadRateLimit,
    async (req: Request, res: Response) => {
      try {
        const variants = parseDiretorioSlugVariants(String(req.params.slug || ""));
        if (!variants.length) return res.status(400).send("Slug inválido");

        const { data, error } = await sb.from(TABLE).select(SELECT).in("slug", variants).limit(1).maybeSingle();
        if (error) throw error;
        if (!data) return res.status(404).send("Não encontrado");

        if (!isDiretorioListingPublishable(data as Record<string, unknown>)) {
          return res.status(404).send("Perfil indisponível");
        }

        if (resolveDiretorioTipo(data.tipo, String(data.nome || '')) !== 'terreiro') {
          return res.status(404).send("Perfil indisponível");
        }

        const [row]=await enforcePublicDirectoryAccess(sb,[data]);
        if(!row)return res.status(404).send("Perfil indisponível");
        const cidadeSlug = String(row.cidade_slug || slugifyCidadeOnly(String(row.cidade || ""))).trim();
        const estado = row.estado ? String(row.estado).trim().toUpperCase() : null;
        let siblingTerreiros: DiretorioSeoTerreiro[] = [];
        if (cidadeSlug && estado) {
          const { data: siblings } = await sb
            .from(TABLE)
            .select(SELECT)
            .eq("cidade_slug", cidadeSlug)
            .eq("estado", estado)
            .neq("slug", String(data.slug || variants[0]))
            .limit(24);
          if (siblings) {
            siblingTerreiros = (await enforcePublicDirectoryAccess(sb,siblings))
              .filter((r) => isDiretorioListingPublishable(r as Record<string, unknown>))
              .map((r) => mapSeoRow(r as Record<string, unknown>));
          }
        }
        const page = buildTerreiroPrerenderPage(mapSeoRow(row), {
          indexable: isDiretorioListingIndexable(row),
          siblingTerreiros,
        });
        res.setHeader("Content-Type", "text/html; charset=utf-8");
        res.setHeader("Cache-Control", "no-store");
        res.send(buildMinimalSeoHtmlDocument(page));
      } catch (e: unknown) {
        console.error("[diretorio/render/terreiro]", e);
        res.status(500).send("Erro ao renderizar página.");
      }
    },
  );

  app.get(
    "/api/v1/public/diretorio/render/:estado/:cidade",
    apiReadRateLimit,
    async (req: Request, res: Response) => {
      try {
        const parsed = parseDiretorioCityRoute(
          String(req.params.estado || ""),
          String(req.params.cidade || ""),
        );
        if (!parsed) return res.status(400).send("Cidade inválida");

        const { estado, cidadeSlug } = parsed;
        const data = await fetchTerreirosByCitySlug(sb, TABLE, SELECT, estado, cidadeSlug);

        const publishableRows = (await enforcePublicDirectoryAccess(sb,data))
          .filter((row) => isDiretorioListingPublishable(row))
          .filter((row) => resolveDiretorioTipo(row.tipo, String(row.nome || '')) === 'terreiro');
        const items = publishableRows.map((row) => mapSeoRow(row));
        if (items.length === 0) return res.status(404).send("Cidade não encontrada");

        const first = items[0];
        const cidadeLabel =
          first?.cidade ||
          cidadeSlug.replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

        const page = buildCityPrerenderPage(
          {
            cidade: cidadeLabel,
            estado: first?.estado || estado.toUpperCase(),
            cidadeSlug,
            total: items.length,
          },
          publishableRows
            .filter((row) => isDiretorioListingIndexable(row))
            .map((row) => mapSeoRow(row)),
        );

        res.setHeader("Content-Type", "text/html; charset=utf-8");
        res.setHeader("Cache-Control", "no-store");
        res.send(buildMinimalSeoHtmlDocument(page));
      } catch (e: unknown) {
        console.error("[diretorio/render/cidade]", e);
        res.status(500).send("Erro ao renderizar página.");
      }
    },
  );
}
