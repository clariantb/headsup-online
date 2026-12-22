import type { IncomingMessage } from 'node:http';

/** Fixed-window counter per key (an IP address). Memory only, like everything else here. */
export class RateLimiter {
  private hits = new Map<string, { count: number; resetAt: number }>();

  constructor(
    private limit: number,
    private windowMs: number,
  ) {
    // Forget old windows so the map doesn't grow forever.
    setInterval(() => {
      const now = Date.now();
      for (const [key, h] of this.hits) if (h.resetAt <= now) this.hits.delete(key);
    }, windowMs).unref();
  }

  /** Counts one hit. Returns false once the key is over its limit for this window. */
  hit(key: string): boolean {
    const now = Date.now();
    let h = this.hits.get(key);
    if (!h || h.resetAt <= now) {
      h = { count: 0, resetAt: now + this.windowMs };
      this.hits.set(key, h);
    }
    h.count++;
    return h.count <= this.limit;
  }

  /** True when the key is already over its limit, without counting a hit. */
  over(key: string): boolean {
    const h = this.hits.get(key);
    return !!h && h.resetAt > Date.now() && h.count >= this.limit;
  }
}

// Creating rooms. Phone networks put many people behind one address, so this leaves room for them.
export const createLimiter = new RateLimiter(30, 10 * 60_000);
// Looking up a code that doesn't exist (HTTP check or WebSocket join). This is what
// guessing room codes looks like, so once an IP hits it, all its lookups stop for a while.
export const missLimiter = new RateLimiter(30, 10 * 60_000);
// Join messages of any kind (reconnects included).
export const joinLimiter = new RateLimiter(40, 60_000);

/**
 * The caller's public IP, or null when it can't be known. Behind Caddy every request comes from
 * the Docker network, so the real address is in X-Forwarded-For; Caddy overwrites that header for
 * untrusted clients, so its last entry is the one Caddy saw. The header is only believed from a
 * private address.
 *
 * If what's left is still a private address, every visitor looks the same. That happens when
 * Docker's userland proxy (not NAT) carries traffic to Caddy, which then sees the bridge gateway
 * for everyone. Rate limiting by that address would throttle the whole site as one client, so
 * callers skip limits on null.
 */
export function clientIp(req: IncomingMessage): string | null {
  let ip = (req.socket.remoteAddress ?? '').replace(/^::ffff:/, '');
  const forwarded = req.headers['x-forwarded-for'];
  if (forwarded && isPrivate(ip)) {
    const last = String(forwarded).split(',').at(-1)?.trim().replace(/^::ffff:/, '');
    if (last) ip = last;
  }
  return ip && !isPrivate(ip) ? network(ip) : null;
}

/** One home or phone gets a whole /64 of IPv6 addresses, so those are counted as one visitor. */
function network(ip: string) {
  if (!ip.includes(':')) return ip;
  const [head, tail] = ip.split('::');
  const groups = head ? head.split(':') : [];
  if (tail !== undefined) {
    const rest = tail ? tail.split(':') : [];
    while (groups.length + rest.length < 8) groups.push('0');
    groups.push(...rest);
  }
  return groups.slice(0, 4).map((g) => parseInt(g, 16).toString(16)).join(':') + '::/64';
}

/** How many connections each visitor has open right now. */
export class ConnectionCounter {
  private open = new Map<string, number>();

  constructor(private limit: number) {}

  /** Takes a slot. Returns false, taking none, when the visitor has too many open. */
  add(ip: string | null): boolean {
    if (ip === null) return true;
    const n = this.open.get(ip) ?? 0;
    if (n >= this.limit) return false;
    this.open.set(ip, n + 1);
    return true;
  }

  remove(ip: string | null) {
    if (ip === null) return;
    const n = (this.open.get(ip) ?? 1) - 1;
    if (n > 0) this.open.set(ip, n);
    else this.open.delete(ip);
  }
}

/** Token bucket for one connection: short bursts are fine, a steady flood is not. */
export class MessageBudget {
  private tokens = 40;
  private last = Date.now();
  dropped = 0;

  spend(bytes: number): boolean {
    const now = Date.now();
    this.tokens = Math.min(40, this.tokens + ((now - this.last) / 1000) * 10);
    this.last = now;
    const cost = bytes > 20_000 ? 8 : 1; // cards with pictures are far more work
    if (this.tokens < cost) {
      this.dropped++;
      return false;
    }
    this.tokens -= cost;
    return true;
  }
}

/** RateLimiter.hit for a caller whose IP may be unknown: unknown callers are never limited. */
export const allow = (limiter: RateLimiter, ip: string | null) => ip === null || limiter.hit(ip);
export const blocked = (limiter: RateLimiter, ip: string | null) => ip !== null && limiter.over(ip);

function isPrivate(ip: string) {
  return (
    ip === '::1' ||
    /^127\./.test(ip) ||
    /^10\./.test(ip) ||
    /^192\.168\./.test(ip) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(ip) ||
    /^f[cd][0-9a-f]{2}:/i.test(ip)
  );
}
