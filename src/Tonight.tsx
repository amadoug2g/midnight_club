import { useEffect, useState, type ReactNode } from 'react';
import type { View } from './App';
import { AI, ai, db, GENRES, length, ok, pool, type Film, type Member } from './lib';
import { Poster } from './Films';

const DONE = 'midnight-club-seen-round';
type Pass = { step: 'first' | 'pass' | 'second' | 'reveal'; seen: boolean; first: string[]; second: string[] };

export function Tonight(v: View & { toUsher: () => void }) {
  const { club, act } = v;
  const me = club.me!, them = club.them;
  const [seen, setSeen] = useState(false), [pass, setPass] = useState<Pass | null>(null), [busy, setBusy] = useState(false);
  const [done, setDone] = useState(() => localStorage.getItem(DONE));
  const round = club.rounds[0];
  const name = them?.name ?? 'your partner';
  const run = async (job: () => PromiseLike<{ data: unknown; error: { message: string } | null }>) => { setBusy(true); await act(async () => { await ok(job()); await club.refresh(); }); setBusy(false); };

  const phase = `${round?.id}${round?.status}${round?.locked_seats.includes(me.seat)}${done}`;
  useEffect(() => { scrollTo(0, 0); }, [phase]);

  if (pass) return <PassPhone {...v} pass={pass} setPass={setPass} me={me} name={name} />;

  if (round?.status === 'open') {
    const mine = round.locked_seats.includes(me.seat), theirs = !!them && round.locked_seats.includes(them.seat);
    const cancel = <button className="btn" disabled={busy} onClick={() => run(() => db.rpc('cancel_round', { p_round: round.id }))}>Cancel round</button>;
    if (mine) return <section className="center">
      <Curtain shut><h2>Locked in</h2><p>Waiting for {name}</p></Curtain>
      <p className="soft">Your picks are sealed. This screen opens by itself the moment {name} locks theirs in.</p>{cancel}</section>;
    return <Picker key={round.id} draft={round.id} menu={v.menu} title={`${me.name}, pick up to 3`} films={pool(club, round.include_seen)} busy={busy} club={club}
      note={theirs ? `${name} has locked in. Your turn.` : `${name} cannot see these until they have picked too.`}
      lock={(ids) => run(() => db.rpc('lock_picks', { p_round: round.id, p_films: ids }))} extra={cancel} />;
  }

  if (round?.status === 'revealed' && round.id !== done && Date.now() - +new Date(round.revealed_at!) < 12 * 36e5) {
    const film = club.film(round.winner_film_id);
    if (film) return <Reveal key={round.id} {...v} film={film} match={!!round.is_match} roundId={round.id}
      picks={club.members.map((m) => ({ who: m, ids: club.picks.find((p) => p.user_id === m.user_id)?.film_ids ?? [] }))}
      again={() => { localStorage.setItem(DONE, round.id); setDone(round.id); v.stock(); }} />;
  }

  const fan = club.films.filter((f) => f.source === 'house').slice(0, 10).filter((_, i) => i % 2 === 0);
  return <section className="center">
    <div className="fan" aria-hidden="true">{fan.map((f, i) => <img key={f.id} src={f.poster_url!} alt="" style={{ '--i': i - 2, '--n': Math.abs(i - 2) } as React.CSSProperties} />)}</div>
    <h2 className="big">Secret Match</h2>
    <p className="soft">You each pick up to 3 films, on your own phones. Nothing is shown until you have both locked in.</p>
    <label className="check"><input type="checkbox" checked={seen} onChange={(e) => setSeen(e.target.checked)} />Include films you have already seen</label>
    <button className="btn main huge" disabled={busy || !them} onClick={() => run(() => db.rpc('start_round', { p_include_seen: seen }))}>Start the match</button>
    {!them && <p className="soft">Your partner's seat is still empty. Finish the setup guide to add them.</p>}
    {v.news && <p className="soft tiny" role="status">{v.news}…</p>}
    <div className="row"><button className="btn" onClick={v.deck}>Seen it? Teach the club</button>
      <button className="btn" onClick={() => setPass({ step: 'first', seen, first: [], second: [] })}>One phone, pass it around</button>
      {AI && <button className="btn" onClick={v.toUsher}>Ask the usher</button>}</div>
  </section>;
}

const DRAFT = 'midnight-club-draft';
const LENGTHS: Record<string, number> = { 'Under 1h45': 105, 'Under 2h15': 135 };
function Picker({ title, note, films, club, lock, extra, busy, menu, draft }: { title: string; note: string; films: Film[]; club: View['club']; lock: (ids: string[]) => void; extra: ReactNode; busy?: boolean; menu?: View['menu']; draft?: string }) {
  // Unfinished picks stay on this phone only, so leaving the app does not lose them.
  const [chosen, setIds] = useState<string[]>(() => { try { const d = JSON.parse(localStorage.getItem(DRAFT) ?? ''); return draft && d.round === draft ? d.ids : []; } catch { return []; } });
  const [q, setQ] = useState(''), [max, setMax] = useState(40), [filter, setFilter] = useState('All');
  useEffect(() => { if (draft) localStorage.setItem(DRAFT, JSON.stringify({ round: draft, ids: chosen })); }, [draft, chosen]);
  const ids = chosen.filter((id) => films.some((f) => f.id === id));
  const list = films.filter((f) => f.title.toLowerCase().includes(q.toLowerCase().trim()) &&
    (filter === 'All' || (filter === 'For you two' ? f.source === 'reco' : filter in LENGTHS ? !!f.runtime && f.runtime <= LENGTHS[filter] : f.genre === filter)));
  const tap = (id: string) => setIds(ids.includes(id) ? ids.filter((x) => x !== id) : ids.length < 3 ? [...ids, id] : ids);
  const chips = ['All', ...(films.some((f) => f.source === 'reco') ? ['For you two'] : []), ...Object.keys(LENGTHS), ...GENRES.filter((g) => films.some((f) => f.genre === g))];
  return <section>
    <h2>{title}</h2><p className="soft" role="status">{note}</p>
    {films.length > 20 && <input type="search" placeholder="Find a film" aria-label="Find a film" value={q} onChange={(e) => setQ(e.target.value)} />}
    {films.length > 10 && <div className="chips">{chips.map((g) => <button key={g} aria-pressed={filter === g} onClick={() => { setFilter(g); setMax(40); }}>{g}</button>)}</div>}
    <div className="grid">{list.slice(0, max).map((f) => <Poster key={f.id} film={f} club={club} menu={menu} picked={ids.includes(f.id)} onClick={() => tap(f.id)} />)}</div>
    {list.length > max && <button className="btn wide" onClick={() => setMax(max + 60)}>Show more ({list.length - max})</button>}
    {!films.length ? <p>No unseen films left. Go back and include films you have seen, or add new ones.</p> : !list.length && <p className="soft">Nothing fits that filter.</p>}
    <div className="lockbar">{extra}<button className="btn main" disabled={!ids.length || busy} onClick={() => lock(ids)}>Lock in {ids.length} of 3</button></div>
  </section>;
}

const Curtain = ({ shut, children }: { shut?: boolean; children: ReactNode }) =>
  <div className={`stage ${shut ? 'shut' : 'opening'}`}><div className="scene">{children}</div><i className="drape l" /><i className="drape r" /></div>;

function Reveal({ club, open, act, watched, film, match, picks, again, roundId }: View & {
  film: Film; match: boolean; roundId?: string; picks: { who: { name: string; seat: string }; ids: string[] }[]; again: () => void;
}) {
  const [deal, setDeal] = useState<{ film_id: string; reason: string } | null>(null), [busy, setBusy] = useState(false);
  const show = club.film(deal?.film_id) ?? film;
  const end = show.runtime ? new Date(Date.now() + (show.runtime + 5) * 6e4).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : null;
  return <section className="center">
    <h2 className="big">{deal ? 'The usher rules' : match ? "It's a match!" : 'Fate decides'}</h2>
    <p className="soft">{deal?.reason ?? (match ? 'You both chose it.' : 'No film in common, so one was drawn from your picks.')}</p>
    <Curtain key={show.id}><Poster film={show} onClick={() => open(show.id)} /></Curtain>
    <div className="ticket"><div><small>Tonight</small><b>{show.title}</b><span>{[show.year, show.runtime && length(show.runtime)].filter(Boolean).join(', ')}</span></div>
      <div><small>{end ? 'Ends around' : 'Admit'}</small><b>{end ?? 'Two'}</b></div></div>
    <div className="row"><button className="btn main" disabled={!!club.watched(show.id)} onClick={() => watched(show.id)}>{club.watched(show.id) ? 'In your diary' : 'We watched it'}</button>
      <button className="btn" onClick={again}>New round</button></div>
    {AI && !match && !deal && roundId && <button className="btn" disabled={busy} onClick={async () => { setBusy(true); await act(async () => setDeal(await ai('compromise', { round_id: roundId }))); setBusy(false); }}>{busy ? 'The usher is thinking…' : 'Let the usher settle it'}</button>}
    <div className="both">{picks.map(({ who, ids }) => <div key={who.seat}><h3><i className={`av ${who.seat}`}>{who.name[0]}</i>{who.name} picked</h3>
      <div className="mini">{ids.map((id) => { const f = club.film(id); return f && <Poster key={id} film={f} onClick={() => open(id)} />; })}</div></div>)}</div>
  </section>;
}

/** Same-device mode. Everything stays in this phone's memory and is never sent anywhere. */
function PassPhone(v: View & { pass: Pass; setPass: (p: Pass | null) => void; me: Member; name: string }) {
  const { pass, setPass, me, name, club } = v;
  const [result, setResult] = useState<{ id: string; match: boolean } | null>(null);
  const films = pool(club, pass.seen), back = <button className="btn" onClick={() => setPass(null)}>Stop</button>;
  if (pass.step === 'first') return <Picker key="1" club={club} title={`${me.name}, pick up to 3`} note="No peeking. Pass the phone when you are done." films={films} extra={back} lock={(first) => { setPass({ ...pass, first, step: 'pass' }); scrollTo(0, 0); }} />;
  if (pass.step === 'pass') return <section className="center"><Curtain shut><h2>Pass the phone to {name}</h2><p>{me.name}'s picks are hidden</p></Curtain><button className="btn main huge" onClick={() => setPass({ ...pass, step: 'second' })}>I am {name}, ready</button>{back}</section>;
  if (pass.step === 'second') return <Picker key="2" club={club} title={`${name}, pick up to 3`} note={`${me.name} has locked in. Your turn.`} films={films} extra={back} lock={(second) => {
    const both = pass.first.filter((x) => second.includes(x)), from = both.length ? both : [...pass.first, ...second];
    setResult({ id: from[crypto.getRandomValues(new Uint32Array(1))[0] % from.length], match: both.length > 0 });
    setPass({ ...pass, second, step: 'reveal' }); scrollTo(0, 0);
  }} />;
  const film = club.film(result?.id);
  if (!film) return back;
  return <Reveal {...v} film={film} match={!!result?.match} again={() => setPass(null)}
    picks={[{ who: me, ids: pass.first }, { who: club.them ?? { name, seat: 'b' }, ids: pass.second }]} />;
}
