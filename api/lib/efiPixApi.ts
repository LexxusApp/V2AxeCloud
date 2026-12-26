import fs from "fs";
import https from "https";
import os from "os";
import path from "path";
import { execFileSync } from "child_process";
import axios, { type AxiosInstance } from "axios";
import { resolveEfiEnv, type EfiEnv } from "./efiPay.js";
import {assertDirectEfiWebhookUrl} from './efiWebhookTarget.js';

export type EfiPixEnv = EfiEnv & {
  baseUrl: string;
  pixKey: string;
  certPfx: Buffer;
  certCacheKey: string;
  certPassphrase: string;
};

let cachedPixToken: { token: string; expiresAt: number } | null = null;
const httpsAgentByCert = new Map<string, https.Agent>();
const pemMaterialsByCert = new Map<string, { cert: string; key: string }>();

function stripEnvQuotes(value: string): string {
  const t = value.trim();
  if (t.length >= 2 && ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'")))) {
    return t.slice(1, -1).trim();
  }
  return t;
}

/** Remove prefixo data-URI, "base64:" e espaços/quebras comuns em secrets. */
function normalizeBase64CertInput(raw: string): string {
  let trimmed = stripEnvQuotes(raw);
  const comma = trimmed.indexOf(",");
  if (comma > 0 && /^data:[^;]+;base64,/i.test(trimmed.slice(0, comma + 1))) {
    trimmed = trimmed.slice(comma + 1);
  }
  trimmed = trimmed.replace(/\s/g, "");
  if (trimmed.toLowerCase().startsWith("base64:")) {
    trimmed = trimmed.slice(7);
  }
  return trimmed;
}

function decodeP12FromBase64(raw: string): Buffer | null {
  const trimmed = stripEnvQuotes(raw);
  if (trimmed.includes("-----BEGIN")) return null;

  const normalized = normalizeBase64CertInput(raw);
  if (!normalized || normalized.length < 64) return null;
  try {
    const buf = Buffer.from(normalized, "base64");
    // .p12 válido costuma ter pelo menos alguns KB; evita aceitar texto/path decodificado por engano.
    if (buf.length < 256) return null;
    return buf;
  } catch {
    return null;
  }
}

const EFI_PIX_CERT_BASE64_ENV_KEYS = [
  "EFI_PIX_CERT_BASE64",
  "EFI_CERTIFICATE_BASE64",
  "EFI_PIX_CERT",
  "EFI_CERTIFICATE",
  "EFI_PIX_CERT_PATH",
  "EFI_CERTIFICATE_PATH",
] as const;

function resolveCertPfxFromEnv(): { pfx: Buffer; cacheKey: string } | null {
  for (const key of EFI_PIX_CERT_BASE64_ENV_KEYS) {
    const raw = String(process.env[key] || "").trim();
    if (!raw) continue;

    const asPath = path.isAbsolute(raw) ? raw : path.resolve(process.cwd(), raw);
    if (
      raw.length < 4096 &&
      (raw.endsWith(".p12") || raw.endsWith(".pfx")) &&
      fs.existsSync(asPath)
    ) {
      continue;
    }

    const pfx = decodeP12FromBase64(raw);
    if (pfx) return { pfx, cacheKey: `env:${key}` };
  }
  return null;
}

function resolveCertPathFromDisk(): string | null {
  for (const key of ["EFI_PIX_CERT_PATH", "EFI_CERTIFICATE_PATH"] as const) {
    const raw = stripEnvQuotes(String(process.env[key] || ""));
    if (!raw) continue;
    const resolved = path.isAbsolute(raw) ? raw : path.resolve(process.cwd(), raw);
    if (fs.existsSync(resolved)) return resolved;
  }
  return null;
}

function resolvePixCertPfx(): { pfx: Buffer; cacheKey: string } | null {
  // Aceita .p12 montado em disco para desenvolvimento; em produção use o secret Base64.
  const certPath = resolveCertPathFromDisk();
  if (certPath) {
    return { pfx: fs.readFileSync(certPath), cacheKey: `file:${certPath}` };
  }

  return resolveCertPfxFromEnv();
}

export type EfiPixSetupDiagnostics = {
  hasClientCredentials: boolean;
  hasPixKey: boolean;
  certEnvKeysPresent: string[];
  certResolved: boolean;
  certSource: string | null;
  issues: string[];
};

/** Diagnóstico seguro (sem expor segredos) — use quando pixAvailable for false. */
export function getEfiPixSetupDiagnostics(): EfiPixSetupDiagnostics {
  const hasClientCredentials = !!resolveEfiEnv();
  const hasPixKey = !!String(process.env.EFI_PIX_KEY || process.env.EFI_PIX_CHAVE || "").trim();
  const certEnvKeysPresent = EFI_PIX_CERT_BASE64_ENV_KEYS.filter((k) =>
    !!String(process.env[k] || "").trim()
  );
  const cert = resolvePixCertPfx();
  const issues: string[] = [];

  if (!hasClientCredentials) {
    issues.push("Defina EFI_CLIENT_ID e EFI_CLIENT_SECRET (Cobranças Efí).");
  }
  if (!hasPixKey) {
    issues.push("Defina EFI_PIX_KEY com a chave Pix da conta.");
  }
  if (!certEnvKeysPresent.length) {
    issues.push(
      "Defina EFI_PIX_CERT_BASE64 nos secrets do Worker com o arquivo .p12 inteiro em Base64."
    );
  } else if (!cert) {
    const key = certEnvKeysPresent[0]!;
    const sample = stripEnvQuotes(String(process.env[key] || ""));
    if (sample.includes("-----BEGIN")) {
      issues.push(
        `${key}: formato PEM detectado. A API Pix exige certificado .p12 (PKCS#12), não .pem/.crt.`
      );
    } else if (/\.p12|\.pfx|[\\/]/.test(sample) && sample.length < 400) {
      issues.push(
        `${key}: caminho de arquivo informado, mas o .p12 não foi encontrado neste computador. No ambiente publicado, configure o certificado Base64 nos secrets do Worker.`
      );
    } else if (sample.length < 200) {
      issues.push(
        `${key}: valor muito curto — cole o Base64 completo do .p12 (não o caminho do arquivo).`
      );
    } else {
      issues.push(
        `${key}: não foi possível decodificar o .p12. Gere o Base64 a partir do arquivo binário .p12.`
      );
    }
  }

  return {
    hasClientCredentials,
    hasPixKey,
    certEnvKeysPresent,
    certResolved: !!cert,
    certSource: cert?.cacheKey ?? null,
    issues,
  };
}

export function resolveEfiPixEnv(): EfiPixEnv | null {
  const cob = resolveEfiEnv();
  if (!cob) return null;

  const pixKey = String(process.env.EFI_PIX_KEY || process.env.EFI_PIX_CHAVE || "").trim();
  const cert = resolvePixCertPfx();
  if (!pixKey || !cert) return null;

  const baseUrl =
    String(process.env.EFI_PIX_API_BASE_URL || "").trim() ||
    (cob.sandbox ? "https://pix-h.api.efipay.com.br" : "https://pix.api.efipay.com.br");

  return {
    ...cob,
    baseUrl: baseUrl.replace(/\/$/, ""),
    pixKey,
    certPfx: cert.pfx,
    certCacheKey: cert.cacheKey,
    certPassphrase: String(process.env.EFI_PIX_CERT_PASSPHRASE || process.env.EFI_CERT_PASSPHRASE || ""),
  };
}

function getHttpsAgent(env: EfiPixEnv): https.Agent {
  const cacheKey = `${env.certCacheKey}:${env.certPassphrase}:pem-tls12`;
  const existing = httpsAgentByCert.get(cacheKey);
  if (existing) return existing;

  // .p12 Efí antigo (3DES) falha no OpenSSL 3 do Node — converte via openssl CLI para PEM.
  const materials = pfxToPemMaterials(env.certPfx, env.certPassphrase, cacheKey);

  const agent = new https.Agent({
    cert: materials.cert,
    key: materials.key,
    rejectUnauthorized: true,
    minVersion: "TLSv1.2",
    keepAlive: false,
  });
  httpsAgentByCert.set(cacheKey, agent);
  return agent;
}

/** Extrai cert+key PEM do PKCS#12 (suporta 3DES legado via OpenSSL do sistema). */
function pfxToPemMaterials(
  pfx: Buffer,
  passphrase: string,
  cacheKey: string
): { cert: string; key: string } {
  const cached = pemMaterialsByCert.get(cacheKey);
  if (cached) return cached;

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "efi-pix-"));
  const pfxPath = path.join(dir, "cert.p12");
  try {
    fs.writeFileSync(pfxPath, pfx);
    const pem = execFileSync(
      "openssl",
      ["pkcs12", "-in", pfxPath, "-passin", `pass:${passphrase}`, "-nodes"],
      { encoding: "utf8", maxBuffer: 4_000_000 }
    );

    const keyMatch = pem.match(
      /-----BEGIN (?:ENCRYPTED )?PRIVATE KEY-----[\s\S]+?-----END (?:ENCRYPTED )?PRIVATE KEY-----/
    );
    const certMatches = [
      ...pem.matchAll(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g),
    ];
    if (!keyMatch?.[0] || certMatches.length === 0) {
      throw new Error("EFI Pix: openssl não extraiu certificado/chave do .p12");
    }

    const materials = {
      key: keyMatch[0],
      cert: certMatches.map((m) => m[0]).join("\n"),
    };
    pemMaterialsByCert.set(cacheKey, materials);
    return materials;
  } catch (err: unknown) {
    const msg = String((err as { message?: string })?.message || err);
    if (/ENOENT|openssl/i.test(msg) && !/extraiu/i.test(msg)) {
      throw new Error(
        "EFI Pix: openssl ausente no container. Recompile a imagem com o pacote openssl."
      );
    }
    throw err;
  } finally {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }
}

function pixClient(env: EfiPixEnv): AxiosInstance {
  return axios.create({
    baseURL: env.baseUrl,
    timeout: 25000,
    httpsAgent: getHttpsAgent(env),
    proxy: false,
    headers: { "Content-Type": "application/json" },
  });
}

export async function efiPixGetAccessToken(env: EfiPixEnv): Promise<string> {
  const now = Date.now();
  if (cachedPixToken && cachedPixToken.expiresAt > now + 60_000) {
    return cachedPixToken.token;
  }

  const basic = Buffer.from(`${env.clientId}:${env.clientSecret}`).toString("base64");
  const client = pixClient(env);
  try {
    const { data } = await client.post(
      "/oauth/token",
      { grant_type: "client_credentials" },
      { headers: { Authorization: `Basic ${basic}` } }
    );

    const token = String(data?.access_token || "");
    if (!token) throw new Error("EFI Pix: access_token ausente na autorização");

    const expiresIn = Number(data?.expires_in || 3600);
    cachedPixToken = { token, expiresAt: now + expiresIn * 1000 };
    return token;
  } catch (err) {
    cachedPixToken = null;
    throw err;
  }
}

export type EfiPixChargeInput = {
  tenantId: string;
  amountCents: number;
  payerName: string;
  payerCpf?: string;
  description?: string;
  expirationSeconds?: number;
};

export type EfiPixChargeResult = {
  txid: string;
  copyPaste: string;
  status: string;
  location?: string;
  raw: unknown;
};

export async function efiPixCreateImmediateCharge(
  env: EfiPixEnv,
  input: EfiPixChargeInput
): Promise<EfiPixChargeResult> {
  const token = await efiPixGetAccessToken(env);
  const client = pixClient(env);

  const valorOriginal = (input.amountCents / 100).toFixed(2);
  const body: Record<string, unknown> = {
    calendario: { expiracao: input.expirationSeconds ?? 86400 },
    valor: { original: valorOriginal },
    chave: env.pixKey,
    solicitacaoPagador: input.description || "Assinatura AxéCloud Premium",
    infoAdicionais: [
      { nome: "tenant_id", valor: input.tenantId.slice(0, 50) },
    ],
  };

  const cpf = String(input.payerCpf || "").replace(/\D/g, "");
  if (cpf.length === 11) {
    body.devedor = { cpf, nome: input.payerName.slice(0, 200) };
  }

  const { data } = await client.post("/v2/cob", body, {
    headers: { Authorization: `Bearer ${token}` },
  });

  const txid = String(data?.txid || "");
  const copyPaste = String(data?.pixCopiaECola || "");
  if (!txid || !copyPaste) {
    throw new Error("EFI Pix: resposta de cobrança incompleta (txid ou pixCopiaECola ausente)");
  }

  return {
    txid,
    copyPaste,
    status: String(data?.status || "ATIVA"),
    location: data?.location ? String(data.location) : undefined,
    raw: data,
  };
}
export async function efiPixGetCob(env: EfiPixEnv, txid: string): Promise<{
  status: string;
  paid: boolean;
  copyPaste?: string;
  createdAt?: string;
  expirationSeconds?: number;
  raw: unknown;
}> {
  const token = await efiPixGetAccessToken(env);
  const client = pixClient(env);
  const { data } = await client.get(`/v2/cob/${encodeURIComponent(txid)}`, {
    headers: { Authorization: `Bearer ${token}` },
  });

  const status = String(data?.status || "").toUpperCase();
  const paid = status === "CONCLUIDA";
  const copyPaste = String(data?.pixCopiaECola || "").trim() || undefined;
  const createdAt = String(data?.calendario?.criacao || "").trim() || undefined;
  const expirationSeconds = Number(data?.calendario?.expiracao);

  return {
    status,
    paid,
    copyPaste,
    createdAt,
    expirationSeconds: Number.isFinite(expirationSeconds) && expirationSeconds > 0
      ? expirationSeconds
      : undefined,
    raw: data,
  };
}

/** Keep the callback on the active VPS API; no credential is returned to clients. */
export async function efiPixGetWebhook(env:EfiPixEnv):Promise<{webhookUrl:string}> {
 const token=await efiPixGetAccessToken(env);
 const {data}=await pixClient(env).get(`/v2/webhook/${encodeURIComponent(env.pixKey)}`,{headers:{Authorization:`Bearer ${token}`}});
 return {webhookUrl:String(data?.webhookUrl||'')};
}
export async function efiPixConfigureWebhook(env:EfiPixEnv,webhookUrl:string):Promise<void> {
 assertDirectEfiWebhookUrl(webhookUrl);
 const token=await efiPixGetAccessToken(env);
 await pixClient(env).put(`/v2/webhook/${encodeURIComponent(env.pixKey)}`,{webhookUrl},{headers:{Authorization:`Bearer ${token}`,'x-skip-mtls-checking':'false'}});
}
