function browserStorageBase(publicBase: string): URL {
  const url = new URL(publicBase);
  if (url.protocol !== 'https:' || url.username || url.password ||
      /^(localhost|127\.\d+\.\d+\.\d+|0\.0\.0\.0|\[?::1\]?)$/i.test(url.hostname)) {
    throw new Error('O endereço público das imagens não está configurado corretamente.');
  }
  return url;
}

/** Build browser URLs from public configuration, independently of the internal SDK transport. */
export function publicStorageUrl(publicBase: string, bucket: string, key: string): string {
  const url = browserStorageBase(publicBase);
  const parts = [bucket, ...key.split('/')];
  if (parts.some(part => !part || part === '.' || part === '..')) throw new Error('Caminho de imagem inválido.');
  url.pathname = '/storage/v1/object/public/' + parts.map(encodeURIComponent).join('/');
  url.search = ''; url.hash = '';
  return url.toString();
}

/** Repair legacy profile photo URLs without changing the referenced storage object. */
export function normalizeLegacyProfilePhotoUrl(rawUrl: string, publicBase: string): string {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return rawUrl;
  }

  const prefix = '/storage/v1/object/public/perfil_fotos/';
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
      !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) || !url.pathname.startsWith(prefix)) {
    return rawUrl;
  }

  const segments = url.pathname.slice(prefix.length).split('/').map(decodeURIComponent);
  if (segments.some(segment => segment.includes('/') || segment.includes('\\'))) {
    throw new Error('Caminho de imagem inválido.');
  }
  return publicStorageUrl(publicBase, 'perfil_fotos', segments.join('/'));
}

/** Preserve the storage signature and path while using the browser-facing origin. */
export function browserSignedStorageUrl(signedUrl: string, publicBase: string): string {
  const signed = new URL(signedUrl);
  const origin = browserStorageBase(publicBase).origin;
  if (!signed.pathname.startsWith('/storage/v1/object/sign/') || !signed.searchParams.has('token')) {
    throw new Error('Link assinado inválido.');
  }
  return origin + signed.pathname + signed.search;
}
