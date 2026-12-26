// Reoffer the existing update notice to this account without reloading its tab.
// A newly served dashboard acknowledges the campaign, avoiding update loops.
const TARGET = 'fcd5c7de-fda6-4fd9-bfb1-eb4cd48d818c';
const CAMPAIGN = 'oxossi-20261117';
const DEADLINE = Date.parse('2026-11-25T00:00:00Z');
const ACK = '__Host-axecloud-update-ack';
const AUTH = '__Host-axecloud-pilot';
const cookie = (request, name) => (request.headers.get('cookie') || '').split(';')
  .map(part => part.trim()).find(part => part.startsWith(name + '='))?.slice(name.length + 1) || '';

export function withAccountUpdate(worker, validCookie) {
  return { async fetch(request, env, context) {
    const response = await worker.fetch(request, env, context);
    const url = new URL(request.url);
    const dashboard = /^\/dashboard\/?$/.test(url.pathname) && !url.searchParams.has('classic');
    const version = url.pathname === '/api/pilot/version'
      || /^\/assets\/(pilot-20261101|member-pilot-20261102)\/pilot-version\.json$/.test(url.pathname);
    if (request.method !== 'GET' || !response.ok || (!dashboard && !version)
      || Date.now() >= DEADLINE || cookie(request, ACK) === CAMPAIGN) return response;
    try {
      const auth = cookie(request, AUTH);
      const data = JSON.parse(atob(auth.split('.')[0].replaceAll('-', '+').replaceAll('_', '/')));
      if (data.tenant !== TARGET || !await validCookie(auth, env.PILOT_COOKIE_SECRET, Date.now(),
        env.INTERFACE_ROLLOUT_MODE === 'managers' ? 'managers' : 'pilot')) return response;
    } catch { return response; }
    const headers = new Headers(response.headers);
    headers.set('Cache-Control', 'private, no-store, no-cache, must-revalidate');
    headers.append('Vary', 'Cookie');
    headers.delete('ETag');
    if (version) {
      let payload;
      try { payload = await response.clone().json(); } catch { return response; }
      if (typeof payload.buildId !== 'string' || !payload.buildId || payload.buildId === 'current') return response;
      // Older clients remember dismissals by build ID. A distinct revision makes
      // their existing notice eligible again; only the user's click navigates.
      payload.buildId += '-' + CAMPAIGN;
      headers.delete('Content-Length');
      return new Response(JSON.stringify(payload), {status: response.status, headers});
    }
    if (!response.headers.get('content-type')?.includes('text/html')
      || !response.headers.get('X-AxeCloud-Interface')?.startsWith('pilot-')) return response;
    headers.append('Set-Cookie', `${ACK}=${CAMPAIGN}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=604800`);
    return new Response(response.body, {status: response.status, headers});
  }};
}
