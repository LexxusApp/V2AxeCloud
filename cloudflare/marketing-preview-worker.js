const missingAssetPattern = /\.(?:png|jpe?g|gif|webp|ico|svg|woff2?|css|js|json|xml|txt|webmanifest|pdf|mp4|webm)$/i;
const linkHeader = '</.well-known/api-catalog>; rel="api-catalog", </sitemap.xml>; rel="sitemap", </openapi.json>; rel="service-desc", </llms.txt>; rel="describedby", </auth.md>; rel="help"';
const contentSecurityPolicy = "default-src 'self'; script-src 'self' 'unsafe-inline' https://sdk.pagseguro.uol.com.br https://*.efi.com.br https://*.gerencianet.com.br https://tokenizer.sejaefi.com.br https://static.cloudflareinsights.com https://www.googletagmanager.com https://www.googleadservices.com https://www.google.com https://googleads.g.doubleclick.net; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob: https:; media-src 'self' blob: https:; connect-src 'self' https://*.supabase.co wss://*.supabase.co https://*.efi.com.br https://*.gerencianet.com.br https://tokenizer.sejaefi.com.br https://cloudflareinsights.com https://*.r2.cloudflarestorage.com https://*.r2.dev https://*.backblazeb2.com https://s3.us-east-005.backblazeb2.com https://*.s3.us-east-005.backblazeb2.com https://www.google-analytics.com https://analytics.google.com https://www.googletagmanager.com https://www.google.com https://www.googleadservices.com https://*.doubleclick.net https://*.googleadservices.com https://pagead2.googlesyndication.com https://www.google.com.br; frame-src 'self' blob: https://vlaojhfwhqmwudqsumpi.supabase.co https://*.efi.com.br https://*.gerencianet.com.br https://tokenizer.sejaefi.com.br https://www.googletagmanager.com https://*.doubleclick.net; object-src 'none'; base-uri 'self'; frame-ancestors 'self'; form-action 'self' https://*.efi.com.br https://*.gerencianet.com.br; upgrade-insecure-requests";

function redirect(location, status) {
  return new Response(null, { status, headers: { Location: location, 'Cache-Control': 'no-store' } });
}

function finish(response, preview, path, fallback = false) {
  const headers = new Headers(response.headers);
  headers.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains; preload');
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('X-Frame-Options', 'SAMEORIGIN');
  headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  headers.set('Permissions-Policy', 'camera=(), microphone=(self), geolocation=(self)');
  headers.set('Content-Security-Policy', contentSecurityPolicy);
  if (response.status === 200 && (headers.get('Content-Type') || '').includes('text/html')) {
    const directoryDetail = !fallback && (/^\/terreiro\/[^/]+\/?$/.test(path) || /^\/terreiros\/[A-Za-z]{2}\/[^/]+\/?$/.test(path));
    headers.set('Cache-Control', directoryDetail
      ? 'public, max-age=300, stale-while-revalidate=86400, stale-if-error=604800'
      : 'no-store, no-cache, must-revalidate');
    headers.set('Vary', 'Accept');
    headers.set('Link', linkHeader);
  }
  if (preview) headers.set('X-Robots-Tag', 'noindex, nofollow, noarchive');
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    const preview = env.PREVIEW_MODE === 'true';
    const respond = (response, fallback = false) => finish(response, preview, path, fallback);

    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return respond(new Response('Method Not Allowed', { status: 405 }));
    }

    if (path === '/sitemap.xm') return respond(redirect('/sitemap.xml', 301));
    if (/^\/sitemap-diretorio-\d+\.xml$/.test(path)) {
      return respond(new Response('Sitemap antigo removido. Use /sitemap.xml.', {
        status: 410,
        headers: {
          'Cache-Control': 'public, max-age=86400, s-maxage=86400',
          'Link': '</sitemap.xml>; rel="sitemap"',
        },
      }));
    }
    if (/^\/recursos\/(?:%3c|<)a/i.test(path)) return respond(redirect('/recursos', 301));
    if (path === '/terreiro') return respond(redirect('/terreiros', 302));
    if (/^\/(?:terreiro|terreiros)\/(?:.*\/)?(?:associacao-araxa|templo-de-umbanda-pai-jobim-da-guine|centro-espirita-lar-de-nana|templo-cigano-pai-everton-de-oxala-quimbanda-nacao-umbanda-cruz-alta-rs)(?:\/.*|\.md)?$/.test(path)) {
      return respond(new Response('Perfil removido por solicitação do responsável.', {
        status: 410,
        headers: { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' },
      }));
    }
    if (path === '/conteudo' && url.searchParams.get('aba') === 'glossario') {
      return respond(redirect('/conteudo/glossario', 301));
    }
    const legacyCity = path.match(/^\/terreiros\/cidade\/([^/]+)\/?$/);
    if (legacyCity) {
      const catalogUrl = new URL('/diretorio-cidades.json', url);
      const catalog = await env.ASSETS.fetch(new Request(catalogUrl));
      if (catalog.ok) {
        const data = await catalog.json();
        const cities = (data.cidades || []).filter((city) => city.cidadeSlug === decodeURIComponent(legacyCity[1]));
        if (cities.length === 1 && cities[0].estado) {
          return respond(redirect(`/terreiros/${String(cities[0].estado).toLowerCase()}/${encodeURIComponent(cities[0].cidadeSlug)}`, 301));
        }
      }
      return respond(redirect(`/terreiros?cidade=${encodeURIComponent(legacyCity[1])}`, 301));
    }
    const legacyState = path.match(/^\/terreiros\/([a-z]{2})\/?$/i);
    if (legacyState) return respond(redirect(`/terreiros?uf=${legacyState[1].toLowerCase()}`, 301));
    const legacyProfile = path.match(/^\/terreiros\/([^/.]+)\/?$/);
    if (legacyProfile) return respond(redirect(`/terreiro/${legacyProfile[1]}`, 301));
    if (path.startsWith('/api/')) return respond(new Response('Not Found', { status: 404 }));

    const asset = async (pathname) => {
      const target = new URL(url);
      target.pathname = pathname;
      target.search = '';
      return env.ASSETS.fetch(new Request(target, request));
    };

    if (/\btext\/markdown\b/i.test(request.headers.get('Accept') || '')) {
      const normalized = path.replace(/\/$/, '') || '/';
      const markdownPath = normalized === '/' ? '/index.md' : `${normalized}/index.md`;
      const markdown = await asset(markdownPath);
      const selected = markdown.status === 404 ? await asset('/index.md') : markdown;
      if (selected.status === 404) return respond(new Response('Not Acceptable', { status: 406 }));
      const headers = new Headers(selected.headers);
      headers.set('Content-Type', 'text/markdown; charset=utf-8');
      headers.set('Vary', 'Accept');
      headers.set('Cache-Control', 'public, max-age=300');
      headers.set('Content-Signal', 'search=yes, ai-input=yes, ai-train=no');
      headers.set('Link', linkHeader);
      return respond(new Response(selected.body, { status: selected.status, headers }));
    }

    const direct = await env.ASSETS.fetch(request);
    if (direct.status !== 404) return respond(direct);
    if (path.startsWith('/m-assets/') && /\.(?:js|css)$/i.test(path)) {
      // Um módulo substituto sem os exports esperados falha no linking, antes
      // de executar qualquer recuperação. Preserve o 404 para o import rejeitar.
      const headers = new Headers(direct.headers);
      headers.set('Cache-Control', 'no-store, no-cache, must-revalidate');
      return respond(new Response(direct.body, { status: 404, headers }));
    }
    if (missingAssetPattern.test(path) || path.startsWith('/m-assets/') || path.startsWith('/screenshots/')) {
      return respond(direct);
    }

    const profile = path.match(/^\/terreiro\/([^/]+)\/?$/);
    const city = path.match(/^\/terreiros\/([a-z]{2})\/([^/]+)\/?$/i);
    if (profile || city) {
      // Newly published houses may not be in the last static build yet.
      // The same lookup/status is used for visitors and crawlers.
      try {
        const renderPath = profile
          ? `/api/v1/public/diretorio/render/terreiro/${encodeURIComponent(decodeURIComponent(profile[1]))}`
          : `/api/v1/public/diretorio/render/${city[1].toLowerCase()}/${encodeURIComponent(decodeURIComponent(city[2]))}`;
        const renderUrl = new URL(renderPath, url);
        const rendered = await fetch(new Request(renderUrl, {method:'GET',headers:{Accept:'text/html'},signal:AbortSignal.timeout(15000)}));
        if (rendered.status === 400) return respond(new Response('Página não encontrada.', { status: 404 }));
        if (rendered.ok) {
          const shell = await asset('/__react_shell');
          if (shell.ok) {
            const seo = await rendered.text();
            const head = seo.match(/<head[^>]*>([\s\S]*?)<\/head>/i)?.[1] || '';
            const article = seo.match(/<article id="axecloud-seo-static"[\s\S]*?<\/article>/i)?.[0] || '';
            let html = await shell.text();
            if (head && article && html.includes('SEO_HEAD_INJECT') && html.includes('SEO_BODY_INJECT')) {
              html = html.replace(/<!-- SEO_HEAD_INJECT -->[\s\S]*?<!-- \/SEO_HEAD_INJECT -->/, () => `<!-- SEO_HEAD_INJECT -->${head}<!-- /SEO_HEAD_INJECT -->`)
                .replace(/<!-- SEO_BODY_INJECT -->[\s\S]*?<!-- \/SEO_BODY_INJECT -->/, () => `<!-- SEO_BODY_INJECT -->${article}<!-- /SEO_BODY_INJECT -->`);
              const headers = new Headers(rendered.headers);
              headers.delete('Content-Length');
              headers.set('Content-Type', 'text/html; charset=utf-8');
              return respond(new Response(html, {status: rendered.status, headers}));
            }
            return respond(new Response(seo, {status: rendered.status, headers: rendered.headers}));
          }
        }
        return respond(rendered);
      } catch {
        return respond(new Response('Perfil temporariamente indisponível.', { status: 503 }));
      }
    }

    if (/^\/(?:anuncios|conteudo|recursos|por-que-axecloud)(?:\/|$)/.test(path)) {
      return respond(new Response('Página não encontrada.', { status: 404 }));
    }

    const fallback = /^\/senhas\/[^/]+\/?$/.test(path)
      ? '/senhas'
      : /^\/evento\/[^/]+\/?$/.test(path)
        ? '/evento'
        : '/__react_shell';
    return respond(await asset(fallback), true);
  },
};
