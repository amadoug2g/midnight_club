import { createClient } from '@supabase/supabase-js';
import { useCallback, useEffect, useRef, useState } from 'react';

// The NEXT_PUBLIC names are what Vercel's Supabase integration fills in by itself. All of these are browser-safe.
const env = import.meta.env;
const url = env.VITE_SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL;
const key = env.VITE_SUPABASE_KEY || env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
export const configured = !!url && !!key;
/** The AI features are built but switched off. Set VITE_CLUB_AI=on to show them. */
export const AI = env.VITE_CLUB_AI === 'on';
/** Face ID, fingerprint or another passkey. */
export const canPasskey = 'PublicKeyCredential' in window;
/** Remembers that this device can get back in with a passkey. */
export const hasKey = { get: () => !!localStorage.getItem('midnight-club-passkey'), set: () => localStorage.setItem('midnight-club-passkey', '1') };
export const db = createClient(url || 'http://localhost', key || 'missing');

export type Seat = 'a' | 'b';
export type Member = { user_id: string; seat: Seat; name: string };
export type Film = {
  id: string; title: string; year: number | null; genre: string; runtime: number | null; director: string | null; score: number | null;
  imdb_id: string | null; pitch: string | null; poster_url: string | null; track_id: number | null; source: 'house' | 'ours' | 'import' | 'reco'; created_at: string;
  tmdb_id: number | null; looked_up: boolean; fit: number | null; why: Partial<Record<Seat, Reason | null>> | null;
};
export type Reason = { film: string; how: 'loved' | 'want' | 'picked' | 'seen' };
export type Reaction = { film_id: string; user_id: string; seen: boolean; want: boolean; nope: boolean; rating: number | null; seen_on: string | null; imported: boolean };
export type Watch = { film_id: string; watched_at: string };
export type Round = {
  id: string; status: 'open' | 'revealed' | 'cancelled'; include_seen: boolean; locked_seats: Seat[];
  winner_film_id: string | null; is_match: boolean | null; created_at: string; revealed_at: string | null;
};
export type Pick = { round_id: string; user_id: string; film_ids: string[] };
export type Score = { film_id: string; user_id: string; score: number };

export const COLORS: Record<string, string> = {
  Thriller: '#6fb6cf', Drama: '#f2a83b', Crime: '#e8694a', Comedy: '#e68ad2', Animation: '#9aa4ff', Action: '#ff7d5c', 'Sci-Fi': '#5fd4d0',
  Fantasy: '#b99bff', Adventure: '#e6b84f', Horror: '#e0565f', Romance: '#ff93ab', Family: '#8fd06f', Documentary: '#b9c2cc',
};
export const GENRES = Object.keys(COLORS);
export const length = (m: number) => `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}`;
export const day = (d: string) => new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

/** Throws a readable error when a database call fails. */
export async function ok<T>(p: PromiseLike<{ data: T; error: { message: string } | null }>): Promise<T> {
  const { data, error } = await p;
  if (error) throw new Error(/fetch|network|load failed/i.test(error.message) ? 'No connection. Check your internet and try again.' : error.message);
  return data;
}

export const ai = <T>(action: string, body: object = {}) => server<T>('club-ai', action, body);
/** The free recommendations: no paid AI involved. */
export const reco = <T>(action: string, body: object = {}) => server<T>('club-reco', action, body);
async function server<T>(name: string, action: string, body: object): Promise<T> {
  const { data, error } = await db.functions.invoke(name, { body: { action, ...body } });
  if (error) {
    const why = await (error as { context?: Response }).context?.json?.().catch(() => null);
    throw new Error(why?.error || 'The club is not answering right now. Try again in a moment.');
  }
  return data as T;
}

type Data = { members: Member[]; films: Film[]; reactions: Reaction[]; watches: Watch[]; rounds: Round[]; picks: Pick[]; scores: Score[] };
const EMPTY: Data = { members: [], films: [], reactions: [], watches: [], rounds: [], picks: [], scores: [] };

export function useClub(userId: string) {
  const [data, setData] = useState<Data>(EMPTY);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [live, setLive] = useState(false);
  const run = useRef(0);

  const refresh = useCallback(async () => {
    const mine = ++run.current;
    try {
      const [members, films, reactions, watches, rounds, scores] = await Promise.all([
        ok(db.from('members').select('*').order('seat')), ok(db.from('films').select('*').order('created_at')),
        ok(db.from('reactions').select('*')), ok(db.from('watches').select('*').order('watched_at', { ascending: false })),
        ok(db.from('rounds').select('*').order('created_at', { ascending: false }).limit(50)), ok(db.from('quiz_scores').select('*')),
      ]);
      const last = rounds?.[0];
      const picks = last ? await ok(db.from('picks').select('round_id, user_id, film_ids').eq('round_id', last.id)) : [];
      if (mine !== run.current) return; // a newer refresh is already on its way
      setData({ members: members ?? [], films: films ?? [], reactions: reactions ?? [], watches: watches ?? [], rounds: rounds ?? [], picks: picks ?? [], scores: scores ?? [] });
      setState('ready');
    } catch { if (mine === run.current) setState((s) => (s === 'ready' ? s : 'error')); }
  }, []);

  useEffect(() => {
    let timer: number | undefined;
    const soon = () => { clearTimeout(timer); timer = window.setTimeout(refresh, 80); };
    refresh();
    const ch = db.channel('club').on('postgres_changes', { event: '*', schema: 'public' }, soon)
      .subscribe((s) => { setLive(s === 'SUBSCRIBED'); if (s === 'SUBSCRIBED') soon(); });
    // Phones freeze background tabs, so catch up whenever the app is looked at again.
    const wake = () => { if (!document.hidden) soon(); };
    document.addEventListener('visibilitychange', wake); window.addEventListener('online', wake);
    return () => { clearTimeout(timer); db.removeChannel(ch); document.removeEventListener('visibilitychange', wake); window.removeEventListener('online', wake); };
  }, [refresh, userId]);

  // Safety net: the live line can look healthy and still miss a message, so also check now and then.
  useEffect(() => {
    const t = setInterval(() => { if (!document.hidden) refresh(); }, live ? 10000 : 4000);
    return () => clearInterval(t);
  }, [live, refresh]);

  const me = data.members.find((m) => m.user_id === userId);
  const them = data.members.find((m) => m.user_id !== userId);
  const film = (id?: string | null) => data.films.find((f) => f.id === id);
  const react = (id: string, m?: Member) => data.reactions.find((r) => r.film_id === id && r.user_id === m?.user_id);
  const watched = (id: string) => data.watches.find((w) => w.film_id === id);
  const patch = async (film_id: string, change: Partial<Reaction>) => {
    // Show it at once, then save, then trust the database.
    setData((d) => {
      const old = d.reactions.find((r) => r.film_id === film_id && r.user_id === userId) ?? { film_id, user_id: userId, seen: false, want: false, nope: false, rating: null, seen_on: null, imported: false };
      return { ...d, reactions: [...d.reactions.filter((r) => r !== old), { ...old, ...change }] };
    });
    try { await ok(db.from('reactions').upsert({ film_id, user_id: userId, ...change })); } finally { await refresh(); }
  };
  return { ...data, state, live, refresh, me, them, film, react, watched, patch };
}
export type Club = ReturnType<typeof useClub>;

/** Films that can be played tonight. */
export const pool = (c: Club, includeSeen: boolean) => {
  const all = (key: 'seen' | 'nope') => new Set(c.reactions.filter((r) => r[key]).map((r) => r.film_id));
  const seen = all('seen'), nope = all('nope');
  return c.films.filter((f) => !nope.has(f.id) && (includeSeen || (!seen.has(f.id) && !c.watched(f.id)))).sort((a, b) => order(c, b) - order(c, a));
};
export const wants = (c: Club, id: string) => c.members.filter((m) => c.react(id, m)?.want);
/** Best first: what you both want, what one of you wants, then what suits you both. */
const order = (c: Club, f: Film) => wants(c, f.id).length * 2 + (f.fit ?? 0);
/** "Amadou loved Prisoners, Ami wants WALL-E" */
export const because = (c: Club, f: Film) => {
  const say = { loved: 'loved', want: 'wants to see', picked: 'picked', seen: 'has seen' };
  return c.members.flatMap((m) => { const w = f.why?.[m.seat]; return w ? [`${m.name} ${say[w.how]} ${w.film}`] : []; }).join(', and ');
};

/** Keeps suggestions fresh. The server decides if there is anything to do, so calling this often is fine. */
let working: Promise<void> | null = null;
export function suggest(refresh: () => Promise<void>, force = false, tell: (s: string) => void = () => {}) {
  return (working ??= (async () => {
    try {
      for (let i = 0, left = 1; left && i < 60; i++) { left = (await reco<{ left: number }>('match')).left; if (left) tell(`Finding posters, ${left} to go`); }
      tell('Choosing films for you two');
      const { learning } = await reco<{ learning: number }>('refresh', { force });
      await refresh();
      if (!learning) return;
      let read = 0;
      // The model may be cut short on the free plan. What it has read is kept, so carry on next time.
      for (let i = 0, left = learning, slips = 0; left && i < 40 && slips < 3; i++)
        try { left = (await reco<{ left: number }>('learn')).left; read++; tell(`Reading the stories, ${left} to go`); } catch { slips++; }
      if (read) { await reco('refresh', { force: true }); await refresh(); }
    } finally { working = null; tell(''); }
  })());
}

/* ------------------------------------------------------ Notion CSV import */
export function parseCSV(text: string): Record<string, string>[] {
  const rows: string[][] = [[]]; let cell = '', q = false;
  const s = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"') q = true;
    else if (c === ',') { rows.at(-1)!.push(cell); cell = ''; }
    else if (c === '\n') { rows.at(-1)!.push(cell); cell = ''; rows.push([]); }
    else if (c !== '\r') cell += c;
  }
  rows.at(-1)!.push(cell);
  const [head, ...body] = rows;
  return body.filter((r) => r.length > 1).map((r) => Object.fromEntries(head.map((h, i) => [h.trim(), (r[i] ?? '').trim()])));
}
const GENRE_WORDS: Record<string, string> = { 'Science-Fiction': 'Sci-Fi', 'Science Fiction': 'Sci-Fi', War: 'Drama', History: 'Drama', Biography: 'Drama', Mystery: 'Thriller', Western: 'Adventure', Animated: 'Animation' };
export type ImportRow = { title: string; year: number | null; genre: string; runtime: number | null; director: string | null; seen: boolean; rating: number | null; seen_on: string | null };
export function readTracker(text: string): ImportRow[] {
  const out = new Map<string, ImportRow>();
  for (const r of parseCSV(text)) {
    const title = (r.Name ?? r.Title ?? '').replace(/\u00a0/g, ' ').trim().slice(0, 120);
    if (!title) continue;
    const words = (r.Genre ?? '').split(',').map((g) => GENRE_WORDS[g.trim()] ?? g.trim()).filter((g) => GENRES.includes(g));
    const len = /(\d+)\s*h\s*(\d*)/.exec(r.Duration ?? ''), date = /(\d{2})\/(\d{2})\/(\d{4})/.exec(r['Watched On'] ?? '');
    const rating = Math.min(5, (r.Rating ?? '').match(/⭐/gu)?.length ?? 0) || null, year = Number(r.Released) || null;
    out.set(`${title.toLowerCase()}|${year}`, {
      title, year, rating, genre: /anim/i.test(r.Format ?? '') ? 'Animation' : words[0] ?? 'Drama',
      runtime: len ? (Number(len[1]) * 60 + Number(len[2] || 0)) || null : null,
      director: (r.Director ?? '').replace(/\s*\(https?:[^)]*\)/g, '').slice(0, 120) || null,
      seen: r.Status ? r.Status === 'Watched' || !!rating : true, seen_on: date ? `${date[3]}-${date[2]}-${date[1]}` : null,
    });
  }
  return [...out.values()];
}
export async function importTracker(c: Club, rows: ImportRow[]) {
  const films: object[] = [], reactions = new Map<string, object>();
  for (const { seen, rating, seen_on, ...f } of rows) {
    const known = c.films.find((x) => x.title.toLowerCase() === f.title.toLowerCase() && (!x.year || !f.year || x.year === f.year));
    const id = known?.id ?? 'f_' + crypto.randomUUID().replace(/-/g, '');
    if (!known) films.push({ id, ...f, source: 'import' });
    const mine = c.react(id, c.me);
    if (seen && !mine?.seen && !mine?.rating) reactions.set(id, { film_id: id, seen: true, rating, seen_on, imported: true });
  }
  for (let i = 0; i < films.length; i += 100) await ok(db.from('films').insert(films.slice(i, i + 100)));
  const list = [...reactions.values()];
  for (let i = 0; i < list.length; i += 100) await ok(db.from('reactions').upsert(list.slice(i, i + 100)));
  await c.refresh();
  return { films: films.length, reactions: list.length };
}
