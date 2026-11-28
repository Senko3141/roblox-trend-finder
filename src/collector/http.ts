// Polite HTTP client for Roblox's web APIs.
//
// Roblox rate-limits per IP and per host, sends no Retry-After header, and the limits are
// undocumented (games.roblox.com/v1/games starts answering 429 after ~20 quick requests). So:
//   - each host gets its own pacing (gap between request starts) and a 2-request concurrency cap
//   - a 429 pauses the whole host and doubles its gap; successes slowly shrink the gap again
//   - a deadline makes requests fail fast instead of waiting, so a run always finishes and saves
//   - progress and the first few failures are logged, so a slow run explains itself

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly url: string,
    readonly body: string,
  ) {
    super(`HTTP ${status || 'network error'} for ${shortUrl(url)}: ${body.slice(0, 160)}`);
  }
}

/** Thrown when a request would start (or retry) after the current deadline. */
export class DeadlineError extends Error {
  constructor(url: string) {
    super(`skipped (time budget used up): ${shortUrl(url)}`);
  }
}

export function shortUrl(url: string) {
  try {
    const u = new URL(url);
    return `${u.host}${u.pathname}`;
  } catch {
    return url.slice(0, 80);
  }
}

interface HostState {
  gapMs: number;
  nextAt: number; // earliest time the next request may start
  active: number;
  waiters: (() => void)[];
  requests: number;
  r429: number;
  timeouts: number;
}

export interface HttpStats {
  requests: number;
  retries: number;
  failures: number;
  rateLimited: number;
  timeouts: number;
}

export interface HttpOptions {
  /** Starting gap between request starts on one host. Adapts up on 429s, down on success. */
  minGapMs: number;
  maxGapMs: number;
  perHostConcurrency: number;
  maxRetries: number;
  timeoutMs: number;
  /** Rewrites `*.roblox.com` to `*.<domain>`, e.g. "roproxy.com" if Roblox ever blocks the runner's IPs. */
  domain?: string;
  userAgent?: string;
  log?: (msg: string) => void;
}

export class RobloxHttp {
  readonly stats: HttpStats = { requests: 0, retries: 0, failures: 0, rateLimited: 0, timeouts: 0 };
  /** Non-fatal problems worth surfacing in the run report (first few of each kind). */
  readonly notes: string[] = [];
  private hosts = new Map<string, HostState>();
  private deadline = Infinity;
  private logged = 0;

  constructor(private readonly opts: HttpOptions) {}

  setDeadline(ms: number) {
    this.deadline = ms;
  }

  getDeadline() {
    return this.deadline;
  }

  pastDeadline() {
    return Date.now() >= this.deadline;
  }

  note(msg: string) {
    if (this.notes.length < 12 && !this.notes.includes(msg)) this.notes.push(msg);
  }

  hostSummary(): string {
    return [...this.hosts.entries()]
      .map(([h, s]) => `${h.replace(/\.roblox\.com$/, '')}: ${s.requests} req, ${s.r429}×429, ${s.timeouts} timeouts, gap ${Math.round(s.gapMs)}ms`)
      .join(' | ');
  }

  private rewrite(url: string) {
    const d = this.opts.domain;
    if (!d || d === 'roblox.com') return url;
    return url.replace(/^https:\/\/([a-z0-9-]+)\.roblox\.com\//, `https://$1.${d}/`);
  }

  private host(name: string): HostState {
    let h = this.hosts.get(name);
    if (!h) this.hosts.set(name, (h = { gapMs: this.opts.minGapMs, nextAt: 0, active: 0, waiters: [], requests: 0, r429: 0, timeouts: 0 }));
    return h;
  }

  private async acquire(h: HostState, url: string) {
    while (h.active >= this.opts.perHostConcurrency) await new Promise<void>((r) => h.waiters.push(r));
    h.active++;
    const start = Math.max(Date.now(), h.nextAt);
    h.nextAt = start + h.gapMs;
    if (start >= this.deadline) {
      this.release(h);
      throw new DeadlineError(url);
    }
    const wait = start - Date.now();
    if (wait > 0) await sleep(wait);
  }

  private release(h: HostState) {
    h.active--;
    h.waiters.shift()?.();
  }

  private warn(msg: string) {
    if (this.logged++ < 8) this.opts.log?.(`[http] ${msg}`);
    else if (this.logged === 9) this.opts.log?.('[http] (further request warnings suppressed; see the summary at the end)');
  }

  async getJson<T>(url: string, opts: { retries?: number } = {}): Promise<T> {
    const maxRetries = opts.retries ?? this.opts.maxRetries;
    const target = this.rewrite(url);
    const h = this.host(new URL(target).host);
    for (let attempt = 0; ; attempt++) {
      await this.acquire(h, url);
      let status = 0;
      let body = '';
      try {
        this.stats.requests++;
        h.requests++;
        const res = await fetch(target, {
          headers: {
            accept: 'application/json',
            'user-agent': this.opts.userAgent ?? 'roblox-trend-finder (+https://github.com/Senko3141/roblox-trend-finder)',
          },
          signal: AbortSignal.timeout(this.opts.timeoutMs),
        });
        status = res.status;
        body = await res.text();
        if (res.ok) {
          h.gapMs = Math.max(this.opts.minGapMs, h.gapMs * 0.93); // probe back toward full speed
          return JSON.parse(body) as T;
        }
      } catch (err) {
        body = String(err);
        if (/timeout|aborted/i.test(body)) {
          this.stats.timeouts++;
          h.timeouts++;
        }
      } finally {
        this.release(h);
      }

      const retryable = status === 0 || status === 429 || status >= 500;
      if (status === 429) {
        // Back the whole host off, not just this request.
        this.stats.rateLimited++;
        h.r429++;
        h.gapMs = Math.min(this.opts.maxGapMs, Math.max(h.gapMs * 2, 2000));
        h.nextAt = Math.max(h.nextAt, Date.now() + Math.min(20_000, 6000 * (attempt + 1)));
      }
      this.warn(`${status || 'network error'} on ${shortUrl(url)} (attempt ${attempt + 1})${status ? '' : `: ${body.slice(0, 100)}`}`);
      if (!retryable || attempt >= maxRetries) {
        this.stats.failures++;
        throw new HttpError(status, url, body);
      }
      this.stats.retries++;
      const wait = status === 429 ? 0 : 800 * 2 ** attempt * (0.75 + Math.random() * 0.5); // 429 waits via the host pause
      if (Date.now() + wait >= this.deadline) throw new DeadlineError(url);
      if (wait) await sleep(wait);
    }
  }
}

/** Run `fn` over items with at most `parallel` in flight. The client's per-host pacing does the throttling. */
export async function mapLimit<T, R>(items: T[], fn: (item: T) => Promise<R>, parallel = 4): Promise<R[]> {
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
