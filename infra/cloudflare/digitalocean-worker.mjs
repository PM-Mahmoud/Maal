// Cloudflare Worker that passes visitors to the app on DigitalOcean.
//
// Our DNS can't point straight at DigitalOcean: its certificate only covers
// *.ondigitalocean.app, so Cloudflare's Full (strict) check answers 526. This
// calls the app by its own name instead. The "Origin headers" Transform Rule
// runs first, so X-Maal-Origin-Secret and X-Maal-Host are already on the
// request. Deploying and routes: docs/migration-digitalocean.md.
const ORIGIN = 'maal-3yw39.ondigitalocean.app';

export default {
  async fetch(request) {
    const url = new URL(request.url);
    url.protocol = 'https:';
    url.hostname = ORIGIN;
    url.port = '';
    const upstream = new Request(url, request);
    // DigitalOcean's own Cloudflare replaces CF-Connecting-IP, so the visitor's
    // address travels here (VISITOR_IP_HEADER). Always overwritten: a visitor
    // can't send their own.
    upstream.headers.set('X-Maal-Client-IP', request.headers.get('CF-Connecting-IP') || '');
    // Same for the Cloudflare Access token that opens /admin: it travels under our
    // own name too, and only the one Access put on this request.
    const accessToken = request.headers.get('Cf-Access-Jwt-Assertion');
    if (accessToken) upstream.headers.set('X-Maal-Access-Jwt', accessToken);
    else upstream.headers.delete('X-Maal-Access-Jwt');
    // Redirects go back to the visitor, not followed here.
    return fetch(upstream, { redirect: 'manual' });
  },
};
