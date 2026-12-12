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

// Creating rooms: plenty for friends, not enough to fill memory.
export const createLimiter = new RateLimiter(10, 10 * 60_000);
// Looking up a code that doesn't exist (HTTP check or WebSocket join). This is what
// guessing room codes looks like, so once an IP hits it, all its lookups stop for a while.
export const missLimiter = new RateLimiter(30, 10 * 60_000);
// Join messages of any kind (reconnects included).
export const joinLimiter = new RateLimiter(40, 60_000);

/**
 * The caller's IP. Behind Caddy every request comes from the Docker network, so the real
 * address is in X-Forwarded-For; Caddy overwrites that header for untrusted clients, so its
 * last entry is the one Caddy saw. The header is only believed from a private address.
 */
export function clientIp(req: IncomingMessage): string {
  const remote = (req.socket.remoteAddress ?? '').replace(/^::ffff:/, '');
  const forwarded = req.headers['x-forwarded-for'];
  if (forwarded && isPrivate(remote)) {
    const last = String(forwarded).split(',').at(-1)?.trim();
    if (last) return last.replace(/^::ffff:/, '');
  }
  return remote;
}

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
