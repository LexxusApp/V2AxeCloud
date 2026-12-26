import type {Express, Request as ExpressRequest} from 'express';
import {readFile, stat} from 'node:fs/promises';
import {readFileSync, writeFileSync} from 'node:fs';
import {randomBytes} from 'node:crypto';
import path from 'node:path';
import {Readable} from 'node:stream';
import {TransformStream} from 'node:stream/web';
import {pipeline} from 'node:stream/promises';
import interfaceHandler from '../../cloudflare/pilot-interface-worker.js';

const ORIGIN = 'https://axecloud.com.br';
const MANAGER = '/assets/pilot-20261101/';
const MEMBER = '/assets/member-pilot-20261102/';
const MAX_BODY = 25 * 1024 * 1024; // 20 MB PDF plus multipart fields.
const mime: Record<string, string> = {
  '.html':'text/html; charset=utf-8', '.js':'application/javascript; charset=utf-8',
  '.mjs':'application/javascript; charset=utf-8', '.css':'text/css; charset=utf-8',
  '.json':'application/json; charset=utf-8', '.svg':'image/svg+xml', '.png':'image/png',
  '.webp':'image/webp', '.jpg':'image/jpeg', '.woff2':'font/woff2', '.pdf':'application/pdf',
  '.webmanifest':'application/manifest+json', '.ico':'image/x-icon',
};

export function interfacePath(value: string) {
  return /^\/(dashboard|entrar|financeiro|mensalidades)\/?$/.test(value)
    || value === '/api/pilot' || value.startsWith('/api/pilot/')
    || value.startsWith(MANAGER) || value.startsWith(MEMBER);
}

// Reject encoded separators/traversal before touching the filesystem, including
// the literal backslash that URL normalization treats differently across OSes.
export function interfaceAssetPath(root: string, pathname: string) {
  let decoded: string;
  try { decoded = decodeURIComponent(pathname); } catch { return null; }
  if (decoded.includes('\\') || decoded.includes('\0') || decoded.split('/').some(p => p === '..' || p.startsWith('.'))) return null;
  const file = path.resolve(root, '.' + decoded);
  return file.startsWith(path.resolve(root) + path.sep) ? file : null;
}

function persistentSecret(root: string) {
  if (process.env.PILOT_COOKIE_SECRET) return process.env.PILOT_COOKIE_SECRET;
  const file = path.join(root, '.interface-cookie-secret');
  try { writeFileSync(file, randomBytes(48).toString('base64url'), {flag:'wx', mode:0o600}); }
  catch (error: any) { if (error.code !== 'EEXIST') throw error; }
  const secret = readFileSync(file, 'utf8').trim();
  if (secret.length < 32) throw new Error('Segredo da interface inválido.');
  return secret;
}

export function createVpsInterfaceEnvironment({root, port, secret, moduleAccessState, injectHtml = (html: string) => html}: {
  root: string; port: number; secret: string; moduleAccessState?: (userId:string)=>Promise<string>; injectHtml?: (html: string) => string;
}) {
  const assets = path.join(root, 'artifacts/pilot-release-20261101/dist');
  const api = {async fetch(input: Request | string) {
    const incoming = new Request(input);
    const url = new URL(incoming.url);
    if (url.origin !== ORIGIN || !url.pathname.startsWith('/api/') || url.pathname.startsWith('/api/pilot/')) {
      return new Response('Invalid internal route', {status:400});
    }
    url.protocol = 'http:'; url.hostname = '127.0.0.1'; url.port = String(port);
    const headers = new Headers(incoming.headers);
    headers.delete('host'); headers.delete('connection'); headers.delete('content-length');
    return fetch(new Request(url, {method:incoming.method, headers,
      ...(incoming.body ? {body:incoming.body, duplex:'half'} as any : {}),
      signal:AbortSignal.timeout(30000), redirect:'manual'}));
  }};
  return {
    PILOT_COOKIE_SECRET: secret,
    PILOT_SECONDARY_MANAGER_EMAIL: process.env.PILOT_SECONDARY_MANAGER_EMAIL,
    moduleAccessState,
    INTERFACE_ROLLOUT_MODE:'managers', PILOT_OPERATION_ROLLOUT_MODE:'managers',
    MEMBER_INTERFACE_ROLLOUT_MODE:'members', MEMBER_OPERATION_ROLLOUT_MODE:'members',
    SUPABASE_SERVICE_ROLE_KEY:process.env.SUPABASE_SERVICE_ROLE_KEY,
    API:api,
    ASSETS:{async fetch(input: Request) {
      const file = interfaceAssetPath(assets, new URL(input.url).pathname);
      if (!file) return new Response('Forbidden', {status:403});
      try {
        if (!(await stat(file)).isFile()) return new Response('Not found', {status:404});
        let bytes: Uint8Array = await readFile(file);
        if (file.endsWith('.html')) bytes = Buffer.from(injectHtml(Buffer.from(bytes).toString('utf8')));
        return new Response(bytes as BodyInit, {headers:{'Content-Type':mime[path.extname(file)] || 'application/octet-stream'}});
      } catch (error: any) {
        if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return new Response('Not found', {status:404});
        throw error;
      }
    }},
    CURRENT_APP:{async fetch(_input: Request) {
      const html = injectHtml(await readFile(path.join(root, 'dist/index.html'), 'utf8'));
      return new Response(html, {headers:{'Content-Type':'text/html; charset=utf-8'}});
    }},
  };
}

export function interfaceRequest(req: ExpressRequest) {
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (value !== undefined && !['host','connection','content-length','transfer-encoding'].includes(key)) headers.set(key, Array.isArray(value) ? value.join(', ') : value);
  }
  let bytes = 0;
  const body = !['GET','HEAD'].includes(req.method) ? Readable.toWeb(req).pipeThrough(new TransformStream({
    transform(chunk, controller) {
      bytes += chunk.byteLength;
      if (bytes > MAX_BODY) throw Object.assign(new Error('Arquivo muito grande.'), {status:413});
      controller.enqueue(chunk);
    },
  })) : undefined;
  return new Request(new URL(req.originalUrl, ORIGIN), {method:req.method, headers,
    ...(body ? {body, duplex:'half'} as any : {}),
  });
}

// Register before JSON/urlencoded parsers: PDF/form uploads must retain their
// bytes and multipart boundary. Existing bearer/grant checks run unchanged.
export function registerVpsInterfaceRoutes(app: Express, options: {
  port: number; injectHtml: (html: string) => string; root?: string; moduleAccessState?: (userId:string)=>Promise<string>;
}) {
  if (process.env.NODE_ENV !== 'production') return;
  const root = options.root || process.cwd();
  const env = createVpsInterfaceEnvironment({...options, root, secret:persistentSecret(root)});
  app.use(async (req, res, next) => {
    // Impede alterações pelo editor antigo em abas abertas antes da atualização.
    if (!['GET','HEAD','OPTIONS'].includes(req.method) && /^\/api\/v1\/settings\/(directory-profile|directory-publicacoes|terreiro-servicos)(\/|$)/i.test(req.path)) {
      res.status(423).set('Cache-Control','no-store').json({error:'Radar em atualização.'}); return;
    }
    if (!interfacePath(req.path)) return next();
    if (Number(req.headers['content-length']) > MAX_BODY) {
      res.status(413).set('Cache-Control','no-store').json({error:'Arquivo muito grande.'}); return;
    }
    try {
      const response = await interfaceHandler.fetch(interfaceRequest(req), env);
      res.status(response.status);
      response.headers.forEach((value: string, key: string) => {if (key !== 'set-cookie') res.setHeader(key, value);});
      const cookies = response.headers.getSetCookie();
      if (cookies.length) res.setHeader('Set-Cookie', cookies);
      res.setHeader('X-AxeCloud-Runtime', 'vps-interface');
      // Prevent the proxy from injecting optional analytics into private HTML.
      if (response.headers.get('content-type')?.includes('text/html')) {
        res.setHeader('Cache-Control', 'private, no-store, no-transform');
      }
      if (req.method === 'HEAD' || !response.body) {await response.body?.cancel(); res.end(); return;}
      await pipeline(Readable.fromWeb(response.body as any), res);
    } catch (error) {
      console.error('[vps-interface]', error instanceof Error ? error.message : 'Falha na interface');
      if (!res.headersSent) res.status(503).set('Cache-Control','no-store').json({error:'Não foi possível carregar esta área. Tente novamente.'});
    }
  });
}
