import type { Session } from '@supabase/supabase-js';
import { useEffect, useState, type FormEvent } from 'react';
import { flushSync } from 'react-dom';
import { COLORS, configured, db, ok, useClub } from './lib';
import { loadTracks, mood, toggleSound, useSound } from './sound';
import { Diary } from './Diary';
import { FilmSheet, Shelf } from './Films';
import { Tonight } from './Tonight';
import { Usher } from './Usher';

export default function App() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  useEffect(() => {
    if (!configured) return;
    db.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = db.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);
  if (!configured) return <Notice title="Almost open">The club is not connected to its database yet. Set VITE_SUPABASE_URL and VITE_SUPABASE_KEY, then deploy again.</Notice>;
  if (session === undefined) return <Loading />;
  if (!session) return <Login />;
  return <Club key={session.user.id} userId={session.user.id} />;
}

const Loading = () => <div className="door"><p className="soft" role="status">Rewinding the tapes…</p></div>;
const Notice = ({ title, children }: { title: string; children: React.ReactNode }) => <div className="door"><Sign /><h2>{title}</h2><p className="soft">{children}</p></div>;
const Sign = () => <h1 className="sign"><small>The</small>Midnight Club</h1>;

const KEYED = 'midnight-club-passkey'; // this device has a passkey, or its owner said no thanks
const canPasskey = 'PublicKeyCredential' in window;

/** Null when the person simply closed the Face ID prompt. */
const passkeyProblem = (e: { name?: string; message: string; code?: string }) =>
  /abort|cancel|not allowed|timed out/i.test(`${e.name} ${e.code} ${e.message}`) ? null
    : 'That did not work on this device. Use your password, then set up Face ID again.';

function PasskeyOffer({ say }: { say: (s: string) => void }) {
  const [show, setShow] = useState(canPasskey && !localStorage.getItem(KEYED)), [busy, setBusy] = useState(false);
  if (!show) return null;
  const done = () => { localStorage.setItem(KEYED, '1'); setShow(false); };
  const add = async () => {
    setBusy(true);
    const { error } = await db.auth.registerPasskey();
    setBusy(false);
    if (!error) { done(); say('Done. Next time, just use Face ID or your fingerprint.'); }
    else { const why = passkeyProblem(error); if (why) say('Could not set that up here. Your password still works.'); }
  };
  return <aside className="offer"><p><b>Skip the password next time?</b> Sign in with Face ID or your fingerprint.</p>
    <div className="row"><button className="btn small main" disabled={busy} onClick={add}>Set it up</button><button className="btn small" onClick={done}>No thanks</button></div></aside>;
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
    if (error) setError(passkeyProblem(error) ?? ''); else localStorage.setItem(KEYED, '1');
    setBusy(false);
  };
  return (
    <div className="door">
      <Sign />
      <p className="soft">Members only. There are two of them.</p>
      {canPasskey && <button className="btn main huge" disabled={busy} onClick={passkey}>Use Face ID or fingerprint</button>}
      {canPasskey && <p className="soft">First time on this device? Use your password once.</p>}
      <form onSubmit={submit}>
        <label>Email<input name="email" type="email" autoComplete="username" required /></label>
        <label>Password<input name="password" type="password" autoComplete="current-password" required /></label>
        {error && <p className="error" role="alert">{error}</p>}
        <button className={canPasskey ? 'btn' : 'btn main'} disabled={busy}>{busy ? 'Checking the list…' : 'Come in'}</button>
      </form>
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
  const sound = useSound();
  const film = club.film(open);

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

  const go = (t: Tab) => {
    const move = () => { setTab(t); setGenre(null); scrollTo(0, 0); };
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!calm && document.startViewTransition) document.startViewTransition(() => flushSync(move)).ready.catch(() => {}); else move();
  };
  const act = async (job: () => Promise<unknown>) => { try { await job(); return true; } catch (e) { setToast((e as Error).message); return false; } };
  const watched = (id: string) => act(async () => { await ok(db.rpc('watched_together', { p_film: id })); await club.refresh(); setToast('Added to your diary. +100 XP'); });
  const view = { club, open: setOpen, act, watched, setGenre, say: setToast };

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
        {tab === 'tonight' && <PasskeyOffer say={setToast} />}
        {tab === 'tonight' && <Tonight {...view} toUsher={() => go('usher')} />}
        {tab === 'shelf' && <Shelf {...view} />}
        {tab === 'usher' && <Usher {...view} />}
        {tab === 'diary' && <Diary {...view} />}
      </main>
      <nav aria-label="Main">{TABS.map(([id, label]) => <button key={id} aria-current={tab === id ? 'page' : undefined} onClick={() => go(id)}>{label}</button>)}</nav>
      {film && <FilmSheet key={film.id} film={film} {...view} close={() => setOpen(null)} />}
      <div className="toast" role="status" data-show={!!toast}>{toast}</div>
    </>
  );
}
export type View = {
  club: ReturnType<typeof useClub>; open: (id: string | null) => void; act: (job: () => Promise<unknown>) => Promise<boolean>;
  watched: (id: string) => Promise<boolean>; setGenre: (g: string | null) => void; say: (s: string) => void;
};
