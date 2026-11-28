// Polite HTTP client for Roblox's web APIs: limited concurrency, spacing between requests,
// exponential backoff with jitter on 429/5xx (Roblox sends no Retry-After), and run-level stats.

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly url: string,
    readonly body: string,
  ) {
    super(`HTTP ${status} for ${url}: ${body.slice(0, 200)}`);
  }
}

export interface HttpStats {
  requests: number;
  retries: number;
  failures: number;
  rateLimited: number;
}

export interface HttpOptions {
  concurrency: number;
  minDelayMs: number;
  maxRetries: number;
  /** Rewrites `*.roblox.com` to `*.<domain>`, e.g. "roproxy.com" if Roblox ever blocks the runner's IPs. */
  domain?: string;
  userAgent?: string;
}

export class RobloxHttp {
  readonly stats: HttpStats = { requests: 0, retries: 0, failures: 0, rateLimited: 0 };
  private active = 0;
  private waiters: (() => void)[] = [];
  private lastStart = 0;

  constructor(private readonly opts: HttpOptions) {}

  private rewrite(url: string) {
    const d = this.opts.domain;
    if (!d || d === 'roblox.com') return url;
    return url.replace(/^https:\/\/([a-z0-9-]+)\.roblox\.com\//, `https://$1.${d}/`);
  }

  private async acquire() {
    if (this.active >= this.opts.concurrency) await new Promise<void>((r) => this.waiters.push(r));
    this.active++;
    const wait = this.lastStart + this.opts.minDelayMs - Date.now();
    this.lastStart = Math.max(Date.now(), this.lastStart + this.opts.minDelayMs);
    if (wait > 0) await sleep(wait);
  }

  private release() {
    this.active--;
    this.waiters.shift()?.();
  }

  async getJson<T>(url: string): Promise<T> {
    const target = this.rewrite(url);
    let attempt = 0;
    for (;;) {
      await this.acquire();
      let status = 0;
      let body = '';
      try {
        this.stats.requests++;
        const res = await fetch(target, {
          headers: {
            accept: 'application/json',
            'user-agent': this.opts.userAgent ?? 'roblox-trend-finder (+https://github.com/Senko3141/roblox-trend-finder)',
          },
          signal: AbortSignal.timeout(20_000),
        });
        status = res.status;
        body = await res.text();
        if (res.ok) return JSON.parse(body) as T;
      } catch (err) {
        body = String(err);
      } finally {
        this.release();
      }

      const retryable = status === 0 || status === 429 || status >= 500;
      if (status === 429) this.stats.rateLimited++;
      if (!retryable || attempt >= this.opts.maxRetries) {
        this.stats.failures++;
        throw new HttpError(status, url, body);
      }
      attempt++;
      this.stats.retries++;
      const base = status === 429 ? 2000 : 800;
      await sleep(base * 2 ** (attempt - 1) * (0.75 + Math.random() * 0.5));
    }
  }
}

/** Run `fn` over items with the client's own concurrency limit doing the throttling. */
export async function mapLimit<T, R>(items: T[], fn: (item: T) => Promise<R>, parallel = 6): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(parallel, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  });
  await Promise.all(workers);
  return out;
}
