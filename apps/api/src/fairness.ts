import { isIP } from 'node:net';

/** Highest proxy hop count accepted from BRAIN_TRUST_PROXY_HOPS. Real deployments use one or two. */
export const maxTrustProxyHops = 8;

/**
 * Bounded, process-local fixed-window budgets. Callers choose the key; peer keys must come from
 * `peerKey(clientAddress(...))` so caller-supplied forwarding headers are only read when an
 * operator has opted in with a trusted hop count.
 *
 * Every entry belongs to the current minute and the whole map is dropped when the minute rolls
 * over, so there are never stale entries left to evict inside a window. When the map is full,
 * unseen keys share one overflow allowance instead of all being rejected: a flood of fresh source
 * addresses can then only exhaust that shared allowance, not every new client's first request.
 * Keys already admitted this minute keep their own allowance.
 */
export function minuteBudget(now: () => number = Date.now, maxKeys = 20_000) {
  const counts = new Map<string, number>();
  let overflow = 0;
  let minute = -1;
  return (key: string, limit: number) => {
    const current = Math.floor(now() / 60_000);
    if (current !== minute) {
      counts.clear();
      overflow = 0;
      minute = current;
    }
    const count = counts.get(key);
    if (count === undefined && counts.size >= maxKeys) {
      if (overflow >= limit) return false;
      overflow++;
      return true;
    }
    if ((count ?? 0) >= limit) return false;
    counts.set(key, (count ?? 0) + 1);
    return true;
  };
}

function ipv6Hextets(address: string): number[] | undefined {
  let text = address;
  const dotted = text.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (dotted) {
    // Embedded IPv4 (for example ::ffff:192.0.2.1) occupies the final two hextets.
    const octets = dotted[1].split('.').map(Number);
    text = text.slice(0, -dotted[1].length) +
      ((octets[0] << 8) | octets[1]).toString(16) + ':' + ((octets[2] << 8) | octets[3]).toString(16);
  }
  const [head, tail] = text.split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const missing = 8 - left.length - right.length;
  if (tail === undefined ? missing !== 0 : missing < 0) return;
  const parts = [...left, ...Array<string>(tail === undefined ? 0 : missing).fill('0'), ...right];
  return parts.map(part => parseInt(part, 16));
}

/**
 * Budget key for a client address. IPv4 stays per address. IPv6 is grouped by /64 because one
 * subscriber or device normally controls a whole /64 and can rotate through it freely, which would
 * otherwise mint a fresh budget per request. IPv4-mapped IPv6 is folded back to IPv4 so dual-stack
 * listeners do not give one client two budgets.
 */
export function peerKey(address: string | undefined) {
  if (!address) return 'unknown';
  const bare = address.split('%')[0];
  if (isIP(bare) === 4) return bare;
  if (isIP(bare) !== 6) return 'unknown';
  const hextets = ipv6Hextets(bare.toLowerCase());
  if (!hextets) return 'unknown';
  if (hextets.slice(0, 5).every(part => part === 0) && hextets[5] === 0xffff)
    return [hextets[6] >> 8, hextets[6] & 255, hextets[7] >> 8, hextets[7] & 255].join('.');
  return `${hextets.slice(0, 4).map(part => part.toString(16)).join(':')}::/64`;
}

/**
 * The client address for Socket.IO requests, matching Fastify's `trustProxy: <hops>` semantics
 * (proxy-addr): walk from the socket peer through X-Forwarded-For right to left, trusting exactly
 * `hops` intermediaries. With no configured hops the header is ignored entirely, because any
 * client can send it.
 */
export function clientAddress(remoteAddress: string | undefined, forwarded: string | string[] | undefined, hops?: number) {
  if (!hops) return remoteAddress;
  const header = Array.isArray(forwarded) ? forwarded.join(',') : forwarded ?? '';
  const chain = [remoteAddress, ...header.split(',').map(entry => entry.trim()).filter(Boolean).reverse()];
  return chain[Math.min(hops, chain.length - 1)];
}

/**
 * True for loopback, private, carrier-grade NAT, link-local and unique-local peers. Such a peer is
 * almost always a load balancer, reverse proxy or local tooling that carries many users, so a
 * per-address connection cap on it would become a service-wide cap.
 */
export function isIntermediaryAddress(address: string | undefined) {
  const key = peerKey(address);
  if (key === 'unknown') return true;
  if (!key.endsWith('/64')) {
    const [a, b] = key.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b < 128) ||
      (a === 169 && b === 254) || (a === 172 && b >= 16 && b < 32) || (a === 192 && b === 168);
  }
  const hextets = ipv6Hextets(address!.split('%')[0].toLowerCase())!;
  const loopbackOrUnspecified = hextets.slice(0, 7).every(part => part === 0) && hextets[7] <= 1;
  return loopbackOrUnspecified || (hextets[0] & 0xfe00) === 0xfc00 || (hextets[0] & 0xffc0) === 0xfe80;
}
