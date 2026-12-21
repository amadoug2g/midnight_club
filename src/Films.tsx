import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { View } from './App';
import { AI, ai, because, COLORS, db, GENRES, length, ok, reco, wants, type Club, type Film, type Reaction } from './lib';

export function Poster({ film, club, onClick, picked, menu, className = '' }: { film: Film; club?: Club; onClick?: () => void; picked?: boolean; menu?: (id: string) => void; className?: string }) {
  const [broken, setBroken] = useState(false);
  const hold = useRef<number | undefined>(undefined), held = useRef(false);
  const said = club?.members.map((m) => ({ m, r: club.react(film.id, m) })) ?? [];
  const seen = said.filter((x) => x.r?.seen), want = said.filter((x) => x.r?.want && !x.r.seen);
  const inside = <>
    {film.poster_url && !broken
      ? <img src={film.poster_url} alt="" loading="lazy" decoding="async" draggable={false} onError={() => setBroken(true)} />
      : <span className="tape" style={{ '--g': COLORS[film.genre] } as React.CSSProperties}><i>{film.genre}</i><b>{film.title}</b><i>{film.year}</i></span>}
    {seen.length + want.length > 0 && <span className="said">
      {want.length > 0 && <span>{want.length === 2 ? 'You both want it' : <>Wants it <i className={`av ${want[0].m.seat}`}>{want[0].m.name[0]}</i></>}</span>}
      {seen.length > 0 && <span>Seen {seen.map(({ m, r }) => <span key={m.seat}><i className={`av ${m.seat}`}>{m.name[0]}</i>{r?.rating ? `${r.rating}★` : ''}</span>)}</span>}</span>}
    {picked && <span className="stamp">Picked</span>}
  </>;
  const names = (l: typeof said) => l.map((x) => x.m.name).join(' and ');
  const label = `${film.title}${film.year ? `, ${film.year}` : ''}${seen.length ? `, seen by ${names(seen)}` : ''}${want.length ? `, wanted by ${names(want)}` : ''}`;
  if (!onClick) return <div className={`poster ${className}`} role="img" aria-label={label}>{inside}</div>;
  // Press and hold does the same as the three dots.
  const stop = () => clearTimeout(hold.current);
  const press = menu && {
    onPointerDown: () => { held.current = false; stop(); hold.current = window.setTimeout(() => { held.current = true; menu(film.id); }, 500); },
    onPointerUp: stop, onPointerLeave: stop, onPointerCancel: stop, onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
  };
  const button = <button className={`poster ${className}`} aria-label={label} aria-pressed={picked} {...press} onClick={() => { if (held.current) held.current = false; else onClick(); }}>{inside}</button>;
  return menu ? <div className="card">{button}<button className="dots" aria-label={`Options for ${film.title}`} onClick={() => menu(film.id)}>⋯</button></div> : button;
}

const VIEWS = ['All', 'For you two', 'Want to see', 'Not seen', 'Seen'];
export function Shelf({ club, open, setGenre, act, say, menu, stock, news, deck }: View) {
  const [filter, setFilter] = useState('All'), [q, setQ] = useState(''), [max, setMax] = useState(40), [adding, setAdding] = useState(false);
  const any = (f: Film, key: 'seen' | 'nope') => club.members.some((m) => club.react(f.id, m)?.[key]);
  const show = (f: Film) => filter === 'All' ? true : filter === 'For you two' ? f.source === 'reco' && !any(f, 'nope') && !any(f, 'seen') : filter === 'Want to see' ? wants(club, f.id).length > 0
    : filter === 'Not seen' ? !any(f, 'seen') && !any(f, 'nope') : filter === 'Seen' ? any(f, 'seen') : f.genre === filter;
  const last = (f: Film) => Number(any(f, 'seen')) + 2 * Number(any(f, 'nope'));
  const list = club.films.filter((f) => show(f) && f.title.toLowerCase().includes(q.toLowerCase().trim()))
    .sort((a, b) => last(a) - last(b) || wants(club, b.id).length - wants(club, a.id).length || (b.fit ?? 0) - (a.fit ?? 0));
  const used = GENRES.filter((g) => club.films.some((f) => f.genre === g));
  const reco = filter === 'For you two';
  return <>
    <div className="head"><h2>The shelf</h2><button className="btn small main" onClick={() => setAdding(true)}>Add a film</button></div>
    <button className="teach" onClick={deck}><b>Seen it?</b><span>Tell the club what you know, one tap per film. Better suggestions for both of you.</span></button>
    {club.films.length > 20 && <input type="search" placeholder="Find a film" aria-label="Find a film" value={q} onChange={(e) => setQ(e.target.value)} />}
    <div className="chips">{[...VIEWS, ...used].map((g) =>
      <button key={g} aria-pressed={filter === g} onClick={() => { setFilter(g); setMax(40); setGenre(COLORS[g] ? g : null); }}>{g}</button>)}</div>
    {news && <p className="soft" role="status">{news}…</p>}
    {reco && <div className="head"><p className="soft">Chosen from what you both liked, wanted and picked.</p><button className="btn small" disabled={!!news} onClick={() => stock(true)}>New batch</button></div>}
    <div className="grid">{list.slice(0, max).map((f) => <div key={f.id}><Poster film={f} club={club} menu={menu} onClick={() => open(f.id)} />{reco && because(club, f) && <p className="why">{because(club, f)}</p>}</div>)}</div>
    {!list.length && <p className="soft">{filter === 'Want to see' ? 'Nothing yet. Tap the three dots on a film to say you want to see it.' : 'Nothing here yet. Try another filter, or add a film.'}</p>}
    {list.length > max && <button className="btn wide" onClick={() => setMax(max + 60)}>Show more ({list.length - max})</button>}
    {adding && <AddFilm close={() => setAdding(false)} added={async (id) => { await club.refresh(); setAdding(false); say('On the shelf.'); open(id); }} act={act} />}
  </>;
}

const Stars = ({ value, rate }: { value?: number | null; rate: (n: number) => void }) =>
  <span className="stars" role="group" aria-label="Your rating">{[1, 2, 3, 4, 5].map((n) => <button key={n} className={(value ?? 0) >= n ? 'on' : ''} aria-label={`${n} out of 5`} onClick={() => rate(n)}>★</button>)}</span>;

/** Three dots, or press and hold, on any poster. */
export function QuickMenu({ film, club, act, say, close }: View & { film: Film; close: () => void }) {
  const mine = club.react(film.id, club.me);
  const set = (change: Partial<Reaction>, done: string) => { close(); act(async () => { await club.patch(film.id, change); say(done); }); };
  return <Sheet close={close} label={`Options for ${film.title}`}>
    <h2>{film.title}</h2>
    {mine?.seen
      ? <button className="btn wide" onClick={() => set({ seen: false, rating: null }, 'Marked as not seen.')}>I have not seen it</button>
      : <button className="btn main wide" onClick={() => set({ seen: true, want: false, nope: false }, 'Added to your seen films.')}>I have already seen it</button>}
    <div><p className="soft">{mine?.seen ? 'Your rating' : 'Seen it and want to rate it? Tap a star.'}</p><Stars value={mine?.rating} rate={(rating) => set({ seen: true, want: false, nope: false, rating }, 'Rated.')} /></div>
    {!mine?.seen && <button className="btn wide" aria-pressed={!!mine?.want} onClick={() => set({ want: !mine?.want, nope: false }, mine?.want ? 'Taken off your list.' : 'On your list.')}>{mine?.want ? 'Take it off my list' : 'I want to see it'}</button>}
    <button className="btn wide" onClick={() => set({ nope: !mine?.nope, want: false }, mine?.nope ? 'Back in the running.' : 'Got it. It will not come up in a match.')}>{mine?.nope ? 'Give it another chance' : 'Not for me'}</button>
  </Sheet>;
}

type Card = { tmdb_id: number; title: string; year: number | null; poster: string };
/** Well-known films, one at a time, so the club learns what each person has seen and liked. */
export function Deck({ close, act }: View & { close: () => void }) {
  const [cards, setCards] = useState<Card[] | null>(null), [count, setCount] = useState(0), [error, setError] = useState(''), [rating, setRating] = useState(false);
  const asked = useRef(new Set<number>()), saving = useRef(new Set<Promise<unknown>>()), loading = useRef(false);
  const load = async () => {
    if (loading.current) return; loading.current = true; setError('');
    try { await Promise.all(saving.current); const { cards: more } = await reco<{ cards: Card[] }>('deck'); setCards((c) => { const have = new Set((c ?? []).map((x) => x.tmdb_id)); return [...(c ?? []), ...more.filter((x) => !asked.current.has(x.tmdb_id) && !have.has(x.tmdb_id))]; }); }
    catch (e) { setError((e as Error).message); }
    loading.current = false;
  };
  useEffect(() => { load(); }, []); // eslint-disable-line
  const card = cards?.[0];
  const answer = (say: 'seen' | 'want' | 'unseen', stars?: number) => {
    if (!card) return;
    asked.current.add(card.tmdb_id);
    const job: Promise<unknown> = act(() => reco('answer', { tmdb_id: card.tmdb_id, say, rating: stars ?? null })).finally(() => saving.current.delete(job));
    saving.current.add(job);
    setRating(false); setCount(count + 1); setCards(cards!.slice(1));
    if (cards!.length < 6) load();
  };
  // Let the last answers land before the suggestions are worked out again.
  const leave = async () => { await Promise.all(saving.current); close(); };
  return <Sheet close={leave} label="Seen it?">
    <h2>Seen it?</h2><p className="soft" role="status">{count ? `${count} answered. Stop whenever you like.` : 'Answer for yourself. Around 20 films already helps a lot.'}</p>
    {card ? <div className="deck" key={card.tmdb_id}>
      <img src={card.poster} alt="" /><h3>{card.title}{card.year ? ` (${card.year})` : ''}</h3>
      {rating ? <><p className="soft">How was it?</p><Stars rate={(n) => answer('seen', n)} /><button className="btn wide" onClick={() => answer('seen')}>Skip the rating</button></>
        : <><button className="btn main wide" onClick={() => setRating(true)}>Seen it</button><div className="two"><button className="btn" onClick={() => answer('unseen')}>Not seen</button><button className="btn" onClick={() => answer('want')}>Want to see</button></div></>}
      {cards![1] && <link rel="preload" as="image" href={cards![1].poster} />}
    </div> : error ? <><p className="error" role="alert">{error}</p><button className="btn" onClick={load}>Try again</button></>
      : <p className="soft">{cards ? 'Looking for more films…' : 'Fetching films…'}</p>}
  </Sheet>;
}

export function Sheet({ close, label, children }: { close: () => void; label: string; children: React.ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = ref.current!; if (!d.open) d.showModal(); }, []);
  return <dialog ref={ref} aria-label={label} onClose={close} onClick={(e) => { if (e.target === ref.current) ref.current?.close(); }}>
    <div className="sheet"><button className="x" aria-label="Close" onClick={() => ref.current?.close()}>×</button>{children}</div>
  </dialog>;
}

type Hit = { tmdb_id: number; title: string; year: number | null; poster: string | null };
export async function addFilm(film: Partial<Film>) {
  const id = 'f_' + crypto.randomUUID().replace(/-/g, '');
  await ok(db.from('films').insert({ id, ...film, source: 'ours' }));
  return id;
}
function AddFilm({ close, added, act }: { close: () => void; added: (id: string) => Promise<void>; act: View['act'] }) {
  const [hits, setHits] = useState<Hit[] | null>(null), [busy, setBusy] = useState(''), [note, setNote] = useState('');
  const [title, setTitle] = useState('');
  const search = async (e: FormEvent) => {
    e.preventDefault(); setBusy('Searching the archives…'); setNote('');
    try { setHits((await ai<{ results: Hit[] }>('search', { q: title })).results); } catch (x) { setNote((x as Error).message); setHits([]); }
    setBusy('');
  };
  const choose = async (h: Hit) => {
    setBusy(`Fetching ${h.title}…`);
    await act(async () => added(await addFilm((await ai<{ film: Partial<Film> }>('details', { tmdb_id: h.tmdb_id })).film)));
    setBusy('');
  };
  const manual = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault(); const f = new FormData(e.currentTarget); setBusy('Adding…');
    await act(async () => added(await addFilm({ title: String(f.get('title')).trim(), year: Number(f.get('year')) || null, genre: String(f.get('genre')) })));
    setBusy('');
  };
  return <Sheet close={close} label="Add a film">
    <h2>Add a film</h2>
    <form onSubmit={search}><label>Title<input value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={100} /></label><button className="btn main" disabled={!!busy}>Search</button></form>
    {busy && <p className="soft" role="status">{busy}</p>}
    {note && <p className="soft">{note}</p>}
    {!!hits?.length && <ul className="hits">{hits.map((h) => <li key={h.tmdb_id}><button disabled={!!busy} onClick={() => choose(h)}>{h.poster ? <img src={h.poster} alt="" /> : <span className="none" />}<span><b>{h.title}</b><br />{h.year}</span></button></li>)}</ul>}
    {hits && <form onSubmit={manual} className="manual"><h3>Or add it by hand</h3>
      <label>Title<input name="title" defaultValue={title} required maxLength={120} /></label>
      <div className="two"><label>Year<input name="year" type="number" min={1880} max={2100} /></label><label>Genre<select name="genre">{GENRES.map((g) => <option key={g}>{g}</option>)}</select></label></div>
      <button className="btn" disabled={!!busy}>Add to the shelf</button></form>}
  </Sheet>;
}

type Credits = { talk: string[]; quiz: { question: string; options: string[]; answer: number; note: string }[] };
export function FilmSheet({ film, club, act, watched, close }: View & { film: Film; close: () => void }) {
  const together = club.watched(film.id), both = club.members.length === 2 && club.members.every((m) => club.react(film.id, m)?.seen);
  const [credits, setCredits] = useState<Credits | null>(null), [busy, setBusy] = useState(false), [sure, setSure] = useState(false);
  return <Sheet close={close} label={film.title}>
    <div className="hero"><Poster film={film} /><div>
      <h2>{film.title}</h2>
      <p className="soft">{[film.year, film.genre, film.runtime && length(film.runtime)].filter(Boolean).join(', ')}</p>
      {film.director && <p className="soft">{film.director}</p>}
      {film.imdb_id && <a href={`https://www.imdb.com/title/${film.imdb_id}/`} target="_blank" rel="noopener noreferrer">IMDb{film.score ? ` ${film.score}` : ''}</a>}
    </div></div>
    {film.pitch && <p className="pitch">{film.pitch}</p>}
    {because(club, film) && <p className="why">Suggested because {because(club, film)}.</p>}
    {!club.react(film.id, club.me)?.seen && <button className="btn" aria-pressed={!!club.react(film.id, club.me)?.want} onClick={() => act(() => club.patch(film.id, { want: !club.react(film.id, club.me)?.want, nope: false }))}>{club.react(film.id, club.me)?.want ? 'On your list' : 'I want to see it'}</button>}
    {club.members.map((m) => {
      const r = club.react(film.id, m), mine = m.user_id === club.me?.user_id;
      return <div className="person" key={m.seat}><i className={`av ${m.seat}`}>{m.name[0]}</i><strong>{m.name}</strong>
        {mine ? <button className="btn small" aria-pressed={!!r?.seen} onClick={() => act(() => club.patch(film.id, r?.seen ? { seen: false, rating: null } : { seen: true, want: false, nope: false }))}>{r?.seen ? 'Seen it' : 'Not seen'}</button>
          : <span className="soft">{r?.seen ? 'Seen it' : 'Not seen'}</span>}
        <span className="stars" role="group" aria-label={`${m.name}'s rating: ${r?.rating ?? 'none'}`}>{[1, 2, 3, 4, 5].map((n) => mine
          ? <button key={n} className={(r?.rating ?? 0) >= n ? 'on' : ''} aria-label={`${n} out of 5`} aria-pressed={r?.rating === n} onClick={() => act(() => club.patch(film.id, { seen: true, want: false, nope: false, rating: r?.rating === n ? null : n }))}>★</button>
          : <i key={n} className={(r?.rating ?? 0) >= n ? 'on' : ''}>★</i>)}</span>
      </div>;
    })}
    <div className="row">{together
      ? <button className="btn" onClick={() => act(async () => { await ok(db.from('watches').delete().eq('film_id', film.id)); await club.refresh(); })}>Remove from diary</button>
      : <button className="btn main" onClick={() => watched(film.id)}>We watched it together</button>}
      {film.source !== 'house' && <button className="btn" onClick={() => sure ? act(async () => { await ok(db.from('films').delete().eq('id', film.id)); close(); await club.refresh(); }) : setSure(true)}>{sure ? 'Tap again to delete it and its ratings' : 'Take off the shelf'}</button>}
    </div>
    {AI && both && !credits && <div className="after"><h3>After the credits</h3><p className="soft">Three things to talk about and a mini quiz. You have both seen it, so this one can discuss the whole film.</p>
      <button className="btn" disabled={busy} onClick={async () => { setBusy(true); await act(async () => setCredits(await ai<Credits>('credits', { film_id: film.id }))); setBusy(false); }}>{busy ? 'Rolling the credits…' : 'Open it'}</button></div>}
    {credits && <Quiz credits={credits} film={film} club={club} act={act} />}
  </Sheet>;
}

function Quiz({ credits, film, club, act }: { credits: Credits; film: Film; club: Club; act: View['act'] }) {
  const [answers, setAnswers] = useState<Record<number, number>>({});
  const saved = club.scores.filter((s) => s.film_id === film.id), mine = saved.find((s) => s.user_id === club.me?.user_id);
  const answer = (i: number, a: number) => {
    const next = { ...answers, [i]: a }; setAnswers(next);
    if (Object.keys(next).length === credits.quiz.length && !mine)
      act(async () => { await ok(db.from('quiz_scores').insert({ film_id: film.id, score: credits.quiz.filter((q, j) => q.answer === next[j]).length })); await club.refresh(); });
  };
  return <div className="after"><h3>Talk about it</h3><ol>{credits.talk.map((t) => <li key={t}>{t}</li>)}</ol>
    <h3>Mini quiz</h3>
    {credits.quiz.map((q, i) => <fieldset key={i} className="quiz"><legend>{q.question}</legend>
      {q.options.map((o, j) => <button key={j} className="btn wide" disabled={i in answers} data-right={i in answers && j === q.answer} data-wrong={answers[i] === j && j !== q.answer} onClick={() => answer(i, j)}>{o}</button>)}
      {i in answers && <p className="soft">{q.note}</p>}</fieldset>)}
    {saved.map((s) => <p key={s.user_id}>{club.members.find((m) => m.user_id === s.user_id)?.name}: {s.score} out of 3</p>)}
  </div>;
}
