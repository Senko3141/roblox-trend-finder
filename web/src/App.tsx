import { useEffect, useMemo, useState } from 'react';
import type { EncryptedPayload } from '../../src/shared/crypto';
import type { Payload } from '../../src/shared/payload';
import { loadPayload, rememberedPassphrase, rememberPassphrase, unlock } from './data';
import { ago, historyText } from './format';
import { AboutView, BreakoutsView, FamiliesView, NichesView, type Ctx } from './views';

type Route = { view: 'niches'; key: string | null } | { view: 'breakouts' | 'families' | 'about' };

function parseHash(): Route {
  const h = decodeURIComponent(location.hash.replace(/^#\/?/, ''));
  if (h.startsWith('n/')) return { view: 'niches', key: h.slice(2) };
  if (h === 'breakouts' || h === 'families' || h === 'about') return { view: h };
  return { view: 'niches', key: null };
}

function useRoute(): Route {
  const [r, setR] = useState(parseHash);
  useEffect(() => {
    const on = () => setR(parseHash());
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return r;
}

export function App() {
  const [state, setState] = useState<
    { kind: 'loading' } | { kind: 'locked'; enc: EncryptedPayload } | { kind: 'ready'; payload: Payload } | { kind: 'missing' } | { kind: 'error'; msg: string }
  >({ kind: 'loading' });

  useEffect(() => {
    loadPayload()
      .then(async (r) => {
        if (r.kind === 'locked') {
          const saved = rememberedPassphrase();
          if (saved) {
            try {
              setState({ kind: 'ready', payload: await unlock(r.enc, saved) });
              return;
            } catch {
              rememberPassphrase(null); // passphrase was rotated
            }
          }
        }
        setState(r);
      })
      .catch((e) => setState({ kind: 'error', msg: String(e) }));
  }, []);

  if (state.kind === 'loading') return <div className="gate" aria-busy="true" />;
  if (state.kind === 'locked') return <Gate enc={state.enc} onUnlock={(payload) => setState({ kind: 'ready', payload })} />;
  if (state.kind === 'missing' || state.kind === 'error')
    return (
      <div className="gate">
        <div className="panel prose">
          <h2>No data published yet</h2>
          <p>
            The site shows what the collector publishes. After the first scheduled run finishes (check the Actions tab in the repo), reload this page.
          </p>
          {state.kind === 'error' && <p className="error">{state.msg}</p>}
        </div>
      </div>
    );
  return <Dashboard p={state.payload} />;
}

function BrickMark() {
  return (
    <svg className="brand-mark" viewBox="0 0 22 18" aria-hidden="true">
      <rect x="0" y="5" width="22" height="13" rx="2.5" fill="var(--accent)" />
      <rect x="3" y="1" width="6" height="5" rx="1.5" fill="var(--accent)" />
      <rect x="13" y="1" width="6" height="5" rx="1.5" fill="var(--accent)" />
    </svg>
  );
}

function Gate({ enc, onUnlock }: { enc: EncryptedPayload; onUnlock: (p: Payload) => void }) {
  const [pass, setPass] = useState('');
  const [remember, setRemember] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  return (
    <div className="gate">
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setErr('');
          try {
            const payload = await unlock(enc, pass);
            rememberPassphrase(remember ? pass : null);
            onUnlock(payload);
          } catch {
            setErr("That passphrase didn't unlock the data. Check it with your team and try again.");
            setBusy(false);
          }
        }}
      >
        <BrickMark />
        <h1>Roblox Trend Finder</h1>
        <p>This data is shared with the team only. Enter the team passphrase to open it.</p>
        <label htmlFor="pass">Team passphrase</label>
        <input id="pass" type="password" autoComplete="current-password" autoFocus value={pass} onChange={(e) => setPass(e.target.value)} />
        <label className="check">
          <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} /> Remember on this device
        </label>
        <button className="btn wide" type="submit" disabled={busy || !pass}>
          {busy ? 'Unlocking…' : 'Unlock'}
        </button>
        {err && (
          <p className="error" role="alert">
            {err}
          </p>
        )}
      </form>
    </div>
  );
}

function Dashboard({ p }: { p: Payload }) {
  const route = useRoute();
  const [query, setQuery] = useState('');
  const ctx: Ctx = useMemo(
    () => ({ p, niches: new Map(p.niches.map((n) => [n.key, n])), families: new Map(p.families.map((f) => [f.key, f])), query }),
    [p, query],
  );
  const ageH = (Date.now() - Date.parse(p.generatedAt)) / 3_600_000;
  const nav: [Route['view'], string, string][] = [
    ['niches', 'Niches', '#/'],
    ['breakouts', 'Breakouts', '#/breakouts'],
    ['families', 'Clone families', '#/families'],
    ['about', 'How it works', '#/about'],
  ];

  useEffect(() => {
    const n = route.view === 'niches' && route.key ? ctx.niches.get(route.key) : undefined;
    document.title = n ? `${n.label} · Roblox Trend Finder` : 'Roblox Trend Finder';
  }, [route, ctx.niches]);

  return (
    <>
      <header className="topbar">
        <div className="topbar-inner">
          <a className="brand" href="#/">
            <BrickMark />
            Roblox Trend Finder
          </a>
          <nav className="nav" aria-label="Views">
            {nav.map(([v, label, href]) => (
              <a key={v} href={href} aria-current={route.view === v ? 'page' : undefined}>
                {label}
              </a>
            ))}
          </nav>
          <div className="topbar-meta">
            <span title={new Date(p.generatedAt).toLocaleString()}>Updated {ago(p.generatedAt)}</span>
            <input className="search" type="search" placeholder="Search niches and games" aria-label="Search niches and games" value={query} onChange={(e) => setQuery(e.target.value)} />
          </div>
        </div>
      </header>
      <main className="page">
        {p.demo && (
          <div className="notice">
            <strong>Demo data.</strong>
            <span>
              Current player counts come from a real Roblox chart snapshot; the history behind them is invented and the AI text is placeholder. Don't make
              decisions from it.
            </span>
          </div>
        )}
        {!p.demo && p.historyHours < 7 * 24 && (
          <div className="notice info">
            <strong>{historyText(p.historyHours)} of history so far.</strong>
            <span>Growth and momentum firm up after about a week of collection; until then, treat scores as rough.</span>
          </div>
        )}
        {!p.demo && ageH > 3 && (
          <div className="notice">
            <strong>Data is {ago(p.generatedAt)} old.</strong>
            <span>Scheduled runs may be failing or paused. Check the Actions tab in the repo.</span>
          </div>
        )}
        {!p.aiEnabled && (
          <div className="notice info">
            <strong>AI is off.</strong>
            <span>Niches use Roblox's genres and there are no briefs. Add ANTHROPIC_API_KEY as a repository secret to turn it on.</span>
          </div>
        )}
        {p.collector.errors.length > 0 && (
          <details className="notice info">
            <summary>
              <strong>The last run reported {p.collector.errors.length} warning{p.collector.errors.length === 1 ? '' : 's'}.</strong> Data from the other sources
              is still current.
            </summary>
            <ul>
              {p.collector.errors.slice(0, 10).map((e, i) => (
                <li key={i} style={{ fontSize: 13 }}>
                  {e}
                </li>
              ))}
            </ul>
          </details>
        )}

        {route.view === 'niches' && <NichesView ctx={ctx} selected={route.key} />}
        {route.view === 'breakouts' && <BreakoutsView ctx={ctx} />}
        {route.view === 'families' && <FamiliesView ctx={ctx} />}
        {route.view === 'about' && <AboutView p={p} />}
      </main>
    </>
  );
}
