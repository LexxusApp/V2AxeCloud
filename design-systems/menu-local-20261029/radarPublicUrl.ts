/** Only share a real profile path supplied by the directory service. */
export function radarPublicLink(path?: string | null): string | null {
  if (!path?.trim()) return null;
  try {
    const url = new URL(path.trim(), 'https://axecloud.com.br');
    if (url.origin !== 'https://axecloud.com.br' || url.username || url.password ||
        url.search || url.hash || !/^\/terreiro\/[a-z0-9-]+\/?$/i.test(url.pathname)) return null;
    return url.href;
  } catch { return null; }
}
