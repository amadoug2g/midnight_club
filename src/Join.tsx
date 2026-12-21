import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { canPasskey, db } from './lib';

type Taken = { seat: string; name: string };
async function door<T>(body: object): Promise<T> {
  const { data, error } = await db.functions.invoke('club-join', { body });
  if (error) throw new Error((await (error as { context?: Response }).context?.json?.().catch(() => null))?.error || 'Could not reach the club. Check your connection and try again.');
  return data as T;
}

/** First visit through the private invite link: choose a seat, then make it yours. */
export function Join({ code, sign, leave }: { code: string; sign: ReactNode; leave: () => void }) {
  const [taken, setTaken] = useState<Taken[] | null>(null), [seat, setSeat] = useState<string | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const look = () => door<{ taken: Taken[] }>({ code, action: 'look' }).then((r) => setTaken(r.taken));
  useEffect(() => { look().catch((e) => setError(e.message)); }, [code]);

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault(); setBusy(true); setError('');
    const f = Object.fromEntries(new FormData(e.currentTarget));
    try {
      const login = await door<{ email: string; password: string }>({ code, action: 'join', seat, ...f });
      const { error } = await db.auth.signInWithPassword(login);
      leave();
      if (error) throw error;
    } catch (x) {
      setError((x as Error).message);
      if (/just taken/.test((x as Error).message)) { setSeat(null); look().catch(() => {}); }
    }
    setBusy(false);
  };

  return <div className="door">{sign}
    {error && <p className="error" role="alert">{error}</p>}
    {!taken && !error && <p className="soft" role="status">Finding your seats…</p>}
    {taken && !seat && <><h2>Which seat is yours?</h2><div className="seats">{['a', 'b'].map((s, i) => {
      const who = taken.find((t) => t.seat === s);
      return <button key={s} className={`seat ${s}`} disabled={!!who} onClick={() => { setSeat(s); setError(''); }}>
        <i className={`av ${s}`}>{who ? who.name[0] : i + 1}</i><b>{who ? who.name : 'This is me'}</b><span>{who ? 'Taken' : 'Free seat'}</span></button>;
    })}</div></>}
    {seat && <form onSubmit={submit}>
      <label>Your name<input name="name" autoComplete="given-name" maxLength={20} required autoFocus /></label>
      {canPasskey ? <p className="soft tiny">No email, no password. You will use Face ID or your fingerprint.</p> : <>
        <label>Email<input name="email" type="email" autoComplete="username" required /></label>
        <label>Choose a password<input name="password" type="password" autoComplete="new-password" minLength={10} required /></label></>}
      <button className="btn main" disabled={busy}>{busy ? 'Taking your seat…' : 'Take my seat'}</button>
      <button type="button" className="btn" onClick={() => setSeat(null)}>Back</button>
    </form>}
    <button className="btn small" onClick={leave}>I already have a login</button>
  </div>;
}
