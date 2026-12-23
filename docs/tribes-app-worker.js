// tribes-app: serves the Tribes Radio app at https://tribesradio.com/app/
// by proxying the GitHub Pages build at https://savonld09.github.io/Tribes-Radio/.
// Route: tribesradio.com/app*   (zone: tribesradio.com)
// Deploys stay the same: push to main -> GitHub Pages -> live at /app/ right away.

const ORIGIN = 'https://savonld09.github.io';
const ORIGIN_BASE = '/Tribes-Radio';
const PUBLIC_BASE = '/app';

export default {
  async fetch(request) {
    const url = new URL(request.url);

    // Only handle /app and /app/... (a route of /app* would also match /apples).
    if (url.pathname !== PUBLIC_BASE && !url.pathname.startsWith(PUBLIC_BASE + '/')) {
      return fetch(request);
    }

    // /app -> /app/ so relative paths (manifest, sw.js, icons) resolve correctly.
    if (url.pathname === PUBLIC_BASE) {
      url.pathname = PUBLIC_BASE + '/';
      return Response.redirect(url.toString(), 301);
    }

    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response('Method not allowed', { status: 405, headers: { Allow: 'GET, HEAD' } });
    }

    const upstream = new URL(ORIGIN + ORIGIN_BASE + url.pathname.slice(PUBLIC_BASE.length) + url.search);
    // LCP fix (Dec 17): Cloudflare does not cache HTML by default, so every visit to /app/ waited
    // on a round trip to GitHub Pages (~580 ms). cacheEverything keeps index.html at the edge too.
    // 5 minutes max staleness after a deploy; app.css/app.js/config.js carry ?v= so a cached
    // index.html always loads the matching versions. sw.js is never edge-cached.
    const isSW = url.pathname === PUBLIC_BASE + '/sw.js';
    const init = {
      method: request.method,
      headers: { 'Accept': request.headers.get('Accept') || '*/*' },
      redirect: 'manual',
      cf: isSW ? undefined
        : { cacheEverything: true, cacheTtlByStatus: { '200-299': 300, '404': 30, '500-599': 0 } },
    };
    let res = await fetch(upstream.toString(), init);

    // If GitHub sends us to another host (e.g. a custom domain), follow it here.
    const hop = res.headers.get('Location');
    if (hop && new URL(hop, upstream).origin !== ORIGIN) {
      res = await fetch(upstream.toString(), { ...init, redirect: 'follow' });
    }

    const headers = new Headers(res.headers);

    // Rewrite GitHub Pages redirects (e.g. folder -> folder/) back onto /app.
    const loc = headers.get('Location');
    if (loc) {
      const l = new URL(loc, upstream);
      if (l.origin === ORIGIN && l.pathname.startsWith(ORIGIN_BASE)) {
        headers.set('Location', PUBLIC_BASE + l.pathname.slice(ORIGIN_BASE.length) + l.search);
      }
    }

    // The service worker file must never be stale, or app updates get stuck.
    if (isSW) headers.set('Cache-Control', 'no-cache');

    // Same for the page itself (Dec 22): the zone's Browser Cache TTL adds max-age=14400, so browsers kept an
    // old index.html for 4 hours after a deploy. no-cache = keep a copy but re-check it with the edge each visit.
    // The edge still caches it for 5 minutes, so the LCP fix above is unaffected.
    if ((headers.get('Content-Type') || '').includes('text/html')) headers.set('Cache-Control', 'no-cache');

    headers.set('X-Content-Type-Options', 'nosniff');
    headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
    headers.delete('Access-Control-Allow-Origin');

    return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
  },
};
