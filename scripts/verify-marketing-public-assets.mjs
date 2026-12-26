import { pathToFileURL } from 'node:url';

export const MARKETING_PATHS = [
  '/privacidade', '/termos', '/recursos',
  '/recursos/financeiro-pix-mensalidades', '/recursos/calendario-giras',
  '/recursos/portal-filho-de-santo', '/recursos/whatsapp-oficial', '/recursos/app-pwa-terreiro',
  '/financeiro-para-terreiros', '/mensalidades-para-terreiros',
  '/gestao-de-filhos-de-santo', '/sistema-de-gestao-para-terreiros',
  '/conteudo', '/conteudo/gestao-de-terreiros', '/por-que-axecloud', '/eventos', '/terreiros',
];

// Check the public hostname: a valid VPS build alone cannot detect stale Worker HTML.
export async function verifyMarketingPublicAssets(origin = 'https://axecloud.com.br', paths = MARKETING_PATHS) {
  const base = new URL(origin);
  const assets = new Map();
  const pages = [];
  const request = async (url) => {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(25000),
      headers: { 'User-Agent': 'AxeCloud-Marketing-Asset-Check/1.0' },
    });
    if (!response.ok) throw new Error(`${response.status} ${url}`);
    return response;
  };
  for (const pathname of paths) {
    const pageUrl = new URL(pathname, base);
    const response = await request(pageUrl);
    if (!response.headers.get('content-type')?.includes('text/html')) {
      throw new Error(`HTML esperado: ${pageUrl}`);
    }
    const html = await response.text();
    const references = new Set();
    for (const match of html.matchAll(/<(?:script|link)\b[^>]*>/gi)) {
      const ref = match[0].match(/\b(?:src|href)\s*=\s*["']([^"']+)["']/i)?.[1];
      if (!ref) continue;
      const url = new URL(ref.replaceAll('&amp;', '&'), response.url);
      if (url.origin !== base.origin || !/\.(?:js|mjs|css)$/i.test(url.pathname)) continue;
      references.add(url.href);
      if (!assets.has(url.href)) {
        const asset = await request(url);
        const type = asset.headers.get('content-type') || '';
        const css = url.pathname.endsWith('.css');
        // A SPA fallback may return 200 with HTML for an absent bundle.
        if (css ? !/^text\/css\b/i.test(type) : !/^(?:text|application)\/(?:javascript|ecmascript)\b/i.test(type)) {
          throw new Error(`Tipo incorreto (${type}) para ${url}`);
        }
        await asset.arrayBuffer();
        assets.set(url.href, { url: url.href, status: asset.status, type });
      }
    }
    if (!references.size) throw new Error(`Nenhum JS/CSS encontrado: ${pageUrl}`);
    pages.push({ path: pathname, status: response.status, assets: [...references] });
  }
  return { passed: true, checkedAt: new Date().toISOString(), pages, assets: [...assets.values()] };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const report = await verifyMarketingPublicAssets(process.argv[2]);
    console.log(JSON.stringify(report, null, 2));
  } catch (error) {
    console.error(`[marketing:assets] ${error.message}`);
    process.exitCode = 1;
  }
}
