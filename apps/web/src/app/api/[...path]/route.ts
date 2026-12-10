import { isIP } from 'node:net';

const requestHeaders = ['accept', 'authorization', 'content-type', 'cookie', 'idempotency-key', 'origin'];
const responseHeaders = ['content-type', 'retry-after', 'x-brain-session'];

export const dynamic = 'force-dynamic';

/**
 * Opt-in client address forwarding. BRAIN_CLIENT_IP_HEADER names a header that the hosting edge
 * overwrites on every request (for example `true-client-ip` behind Render's Cloudflare edge), so a
 * browser cannot choose its value. Unset, nothing is forwarded and the API keys its per-address
 * budgets to this proxy. Client-supplied X-Forwarded-For is never copied: it is not in the
 * allow-list above, and when this is enabled the API receives a single entry built here.
 */
function clientAddress(request: Request) {
  const name = process.env.BRAIN_CLIENT_IP_HEADER?.trim();
  const value = name ? request.headers.get(name) : null;
  if (!value) return;
  // For a list-valued header the trusted edge appends its observation last; earlier entries can
  // come from the client.
  const address = value.split(',').at(-1)!.trim();
  return isIP(address) ? address : undefined;
}

async function proxy(request: Request, context: { params: Promise<{ path: string[] }> }) {
  const { path } = await context.params;
  if (path.some(part => part === '.' || part === '..' || /[/\\]/.test(part)))
    return Response.json({ error: 'Invalid request.' }, { status: 400 });
  try {
    const url = new URL('/api/' + path.map(encodeURIComponent).join('/'), process.env.API_URL ?? 'http://127.0.0.1:4000');
    url.search = new URL(request.url).search;
    const headers = new Headers();
    for (const name of requestHeaders) {
      const value = request.headers.get(name);
      if (value !== null) headers.set(name, value);
    }
    const address = clientAddress(request);
    if (address) headers.set('x-forwarded-for', address);
    let body: string | undefined;
    if (request.body) {
      const reader = request.body.getReader();
      const chunks: Uint8Array[] = [];
      let bytes = 0;
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > 8192) {
          void reader.cancel().catch(() => {});
          return Response.json({ error: 'Request is too large.' }, { status: 413 });
        }
        chunks.push(value);
      }
      if (bytes > 0) body = Buffer.concat(chunks).toString('utf8');
    }
    const upstream = await fetch(url, {
      method: request.method, headers, body, redirect: 'error', cache: 'no-store',
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(12_000)]),
    });
    const outgoing = new Headers({ 'Cache-Control': 'no-store' });
    for (const name of responseHeaders) {
      const value = upstream.headers.get(name);
      if (value !== null) outgoing.set(name, value);
    }
    for (const cookie of upstream.headers.getSetCookie()) outgoing.append('Set-Cookie', cookie);
    // Read inside the error boundary so stream failures cannot log the upstream URL.
    return new Response(upstream.body ? await upstream.arrayBuffer() : null, {
      status: upstream.status, headers: outgoing,
    });
  } catch {
    console.warn('Gameplay API unavailable');
    return Response.json({ error: 'The game service is temporarily unavailable.' }, { status: 503 });
  }
}

export { proxy as GET, proxy as POST, proxy as PATCH, proxy as DELETE, proxy as HEAD };
