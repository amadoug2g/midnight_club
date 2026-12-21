import type { Session } from '@supabase/supabase-js';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { flushSync } from 'react-dom';
import { AI, canPasskey, COLORS, configured, db, hasKey, ok, suggest, useClub } from './lib';
import { loadTracks, mood, toggleSound, useSound } from './sound';
import { Diary } from './Diary';
import { Deck, FilmSheet, QuickMenu, Shelf } from './Films';
import { Join } from './Join';
import { Tonight } from './Tonight';
import { Usher } from './Usher';

export default function App() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [code, setCode] = useState(() => /^#join=([\w-]+)$/.exec(location.hash)?.[1] ?? null);
  useEffect(() => {
    if (!configured) return;
    db.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = db.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);
  if (!configured) return <Notice title="Almost open">The club is not connected to its database yet. Set VITE_SUPABASE_URL and VITE_SUPABASE_KEY, then deploy again.</Notice>;
  if (session === undefined) return <Loading />;
  if (!session && code) return <Join code={code} sign={<Sign />} leave={() => { history.replaceState(null, '', '/'); setCode(null); }} />;
  if (!session) return <Login />;
  return <Club key={session.user.id} userId={session.user.id} />;
}

const Loading = () => <div className="door"><p className="soft" role="status">Rewinding the tapes…</p></div>;
const Notice = ({ title, children }: { title: string; children: React.ReactNode }) => <div className="door"><Sign /><h2>{title}</h2><p className="soft">{children}</p></div>;
const Sign = () => <h1 className="sign"><small>The</small>Midnight Club</h1>;

/** Null when the person simply closed the Face ID prompt. */
const passkeyProblem = (e: { name?: string; message: string; code?: string }) =>
  /abort|cancel|not allowed|timed out/i.test(`${e.name} ${e.code} ${e.message}`) ? null
    : 'That did not work on this device. Try again, or use the device you joined with.';

/** Right after taking a seat: Face ID is how this person gets back in, so ask before anything else. */
function LockSeat({ done }: { done: () => void }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const add = async () => {
    setBusy(true); setError('');
    const { error } = await db.auth.registerPasskey();
    setBusy(false);
    if (error) setError(passkeyProblem(error) ? 'That did not work on this device. Try once more.' : 'Face ID was not turned on. Tap the button to try again.');
    else { hasKey.set(); done(); }
  };
  return <div className="door"><Sign /><h2>Lock your seat</h2>
    <p className="soft">Turn on Face ID or your fingerprint. It is your key to the club: nothing to type or remember, and you stay signed in.</p>
    {error && <p className="error" role="alert">{error}</p>}
    <button className="btn main huge" disabled={busy} onClick={add}>Turn on Face ID</button>
    <button className="btn small" onClick={done}>Later</button></div>;
}

function Login() {
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault(); setBusy(true); setError('');
    const f = new FormData(e.currentTarget);
    const { error } = await db.auth.signInWithPassword({ email: String(f.get('email')).trim(), password: String(f.get('password')) });
    if (error) setError(/invalid/i.test(error.message) ? 'That email and password do not match. Try again.' : 'Could not reach the club. Check your connection and try again.');
    setBusy(false);
  };
  const passkey = async () => {
    setBusy(true); setError('');
    const { error } = await db.auth.signInWithPasskey();
    if (error) setError(passkeyProblem(error) ?? ''); else hasKey.set();
    setBusy(false);
  };
  const form = <form onSubmit={submit}>
    <label>Email<input name="email" type="email" autoComplete="username" required /></label>
    <label>Password<input name="password" type="password" autoComplete="current-password" required /></label>
    <button className={canPasskey ? 'btn' : 'btn main'} disabled={busy}>{busy ? 'Checking the list…' : 'Come in'}</button>
  </form>;
  return (
    <div className="door">
      <Sign />
      <p className="soft">Members only. There are two of them.</p>
      {canPasskey && <button className="btn main huge" disabled={busy} onClick={passkey}>Use Face ID or fingerprint</button>}
      {error && <p className="error" role="alert">{error}</p>}
      {canPasskey ? <details><summary>Use an email and password</summary>{form}</details> : form}
      <p className="soft tiny">First time? Open your private invite link.</p>
    </div>
  );
}

const TABS = [['tonight', 'Tonight'], ['shelf', 'Shelf'], ['usher', 'Usher'], ['diary', 'Diary']] as const;
type Tab = (typeof TABS)[number][0];

function Club({ userId }: { userId: string }) {
  const club = useClub(userId);
  const [tab, setTab] = useState<Tab>('tonight');
  const [open, setOpen] = useState<string | null>(null);
  const [genre, setGenre] = useState<string | null>(null); // the genre currently setting the mood
  const [toast, setToast] = useState('');
  const [later, setLater] = useState(false);
  const [menu, setMenu] = useState<string | null>(null), [deck, setDeck] = useState(false), [news, setNews] = useState('');
  const sound = useSound();
  const film = club.film(open), quick = club.film(menu);
  const { refresh } = club, seated = club.state === 'ready' && club.members.length === 2;
  // Suggestions are a bonus: if they fail, the shelf still works.
  const stock = useCallback(async (force = false) => { try { await suggest(refresh, force, setNews); } catch (e) { if (force) setToast((e as Error).message); } }, [refresh]);
  useEffect(() => { if (seated) stock(); }, [seated, stock]);

  const trackKey = club.films.map((f) => f.track_id).filter(Boolean).join();
  useEffect(() => { loadTracks(trackKey ? trackKey.split(',').map(Number) : []); }, [trackKey]);
  const feel = film?.genre ?? genre;
  useEffect(() => {
    mood(feel, film?.track_id);
    document.documentElement.style.setProperty('--glow', COLORS[feel ?? ''] ?? '#f2a83b');
  }, [feel, film?.track_id]);
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(''), 4000); return () => clearTimeout(t); }, [toast]);

  if (club.state === 'loading') return <Loading />;
  if (club.state === 'error') return <Notice title="Lost the signal"><button className="btn main" onClick={club.refresh}>Try again</button></Notice>;
  if (!club.me) return <Notice title="No seat found"><span>This account is not one of the two members. Finish the "seat both members" step in the setup guide.</span><br /><br /><button className="btn" onClick={() => db.auth.signOut()}>Sign out</button></Notice>;

  if (canPasskey && !hasKey.get() && !later) return <LockSeat done={() => setLater(true)} />;

  const go = (t: Tab) => {
    const move = () => { setTab(t); setGenre(null); scrollTo(0, 0); };
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!calm && document.startViewTransition) document.startViewTransition(() => flushSync(move)).ready.catch(() => {}); else move();
  };
  const act = async (job: () => Promise<unknown>) => { try { await job(); return true; } catch (e) { setToast((e as Error).message); return false; } };
  const watched = (id: string) => act(async () => { await ok(db.rpc('watched_together', { p_film: id })); await club.refresh(); setToast('Added to your diary. +100 XP'); });
  const view = { club, open: setOpen, act, watched, setGenre, say: setToast, menu: setMenu, stock, news, deck: () => setDeck(true) };

  return (
    <>
      <header>
        <button className="logo" onClick={() => go('tonight')}>The Midnight Club</button>
        <button className="btn small" aria-pressed={sound.on} onClick={toggleSound}>{sound.on ? 'Mute' : 'Sound off'}</button>
      </header>
      {sound.on && <p className="playing">{sound.now
        ? <>Playing <a href={sound.now.trackViewUrl} target="_blank" rel="noopener noreferrer">{sound.now.trackName}, {sound.now.artistName}</a> (Apple Music preview)</>
        : 'Looking for a soundtrack…'}</p>}
      <main key={tab}>
        {tab === 'tonight' && <Tonight {...view} toUsher={() => go('usher')} />}
        {tab === 'shelf' && <Shelf {...view} />}
        {tab === 'usher' && <Usher {...view} />}
        {tab === 'diary' && <Diary {...view} />}
      </main>
      <nav aria-label="Main">{TABS.filter(([id]) => AI || id !== 'usher').map(([id, label]) => <button key={id} aria-current={tab === id ? 'page' : undefined} onClick={() => go(id)}>{label}</button>)}</nav>
      {film && <FilmSheet key={film.id} film={film} {...view} close={() => setOpen(null)} />}
      {quick && <QuickMenu key={quick.id} film={quick} {...view} close={() => setMenu(null)} />}
      {deck && <Deck {...view} close={() => { setDeck(false); club.refresh(); stock(); }} />}
      <div className="toast" role="status" data-show={!!toast}>{toast}</div>
    </>
  );
}
export type View = {
  club: ReturnType<typeof useClub>; open: (id: string | null) => void; act: (job: () => Promise<unknown>) => Promise<boolean>;
  watched: (id: string) => Promise<boolean>; setGenre: (g: string | null) => void; say: (s: string) => void;
  /** Opens the three dots menu of a film. */ menu: (id: string) => void; stock: (force?: boolean) => Promise<void>; news: string; deck: () => void;
};
