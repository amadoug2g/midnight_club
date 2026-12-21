import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { View } from './App';
import { AI, ai, COLORS, db, GENRES, length, ok, type Club, type Film } from './lib';

export function Poster({ film, club, onClick, picked, className = '' }: { film: Film; club?: Club; onClick?: () => void; picked?: boolean; className?: string }) {
  const [broken, setBroken] = useState(false);
  const seen = club?.members.filter((m) => club.react(film.id, m)?.seen) ?? [];
  const inside = <>
    {film.poster_url && !broken
      ? <img src={film.poster_url} alt="" loading="lazy" decoding="async" onError={() => setBroken(true)} />
      : <span className="tape" style={{ '--g': COLORS[film.genre] } as React.CSSProperties}><i>{film.genre}</i><b>{film.title}</b><i>{film.year}</i></span>}
    {seen.length > 0 && <span className="seenby">{seen.map((m) => <i key={m.seat} className={`av ${m.seat}`}>{m.name[0]}</i>)}</span>}
    {picked && <span className="stamp">Picked</span>}
  </>;
  const label = `${film.title}${film.year ? `, ${film.year}` : ''}${seen.length ? `, seen by ${seen.map((m) => m.name).join(' and ')}` : ''}`;
  return onClick
    ? <button className={`poster ${className}`} aria-label={label} aria-pressed={picked} onClick={onClick}>{inside}</button>
    : <div className={`poster ${className}`} role="img" aria-label={label}>{inside}</div>;
}

export function Shelf({ club, open, setGenre, act, say }: View) {
  const [filter, setFilter] = useState('All'), [q, setQ] = useState(''), [max, setMax] = useState(40), [adding, setAdding] = useState(false);
  const seen = (f: Film) => club.reactions.some((r) => r.film_id === f.id && r.seen);
  const list = club.films
    .filter((f) => (filter === 'All' || (filter === 'Unseen' ? !seen(f) : f.genre === filter)) && f.title.toLowerCase().includes(q.toLowerCase().trim()))
    .sort((a, b) => Number(a.source !== 'house') - Number(b.source !== 'house') || Number(seen(a)) - Number(seen(b)));
  const used = GENRES.filter((g) => club.films.some((f) => f.genre === g));
  return <>
    <div className="head"><h2>The shelf</h2><button className="btn small main" onClick={() => setAdding(true)}>Add a film</button></div>
    {club.films.length > 20 && <input type="search" placeholder="Find a film" aria-label="Find a film" value={q} onChange={(e) => setQ(e.target.value)} />}
    <div className="chips">{['All', 'Unseen', ...used].map((g) =>
      <button key={g} aria-pressed={filter === g} onClick={() => { setFilter(g); setMax(40); setGenre(COLORS[g] ? g : null); }}>{g}</button>)}</div>
    <div className="grid">{list.slice(0, max).map((f) => <Poster key={f.id} film={f} club={club} onClick={() => open(f.id)} />)}</div>
    {!list.length && <p className="soft">Nothing here yet. Try another filter, or add a film.</p>}
    {list.length > max && <button className="btn wide" onClick={() => setMax(max + 60)}>Show more ({list.length - max})</button>}
    {adding && <AddFilm close={() => setAdding(false)} added={async (id) => { await club.refresh(); setAdding(false); say('On the shelf.'); open(id); }} act={act} />}
  </>;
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
    {club.members.map((m) => {
      const r = club.react(film.id, m), mine = m.user_id === club.me?.user_id;
      return <div className="person" key={m.seat}><i className={`av ${m.seat}`}>{m.name[0]}</i><strong>{m.name}</strong>
        {mine ? <button className="btn small" aria-pressed={!!r?.seen} onClick={() => act(() => club.patch(film.id, r?.seen ? { seen: false, rating: null } : { seen: true }))}>{r?.seen ? 'Seen it' : 'Not seen'}</button>
          : <span className="soft">{r?.seen ? 'Seen it' : 'Not seen'}</span>}
        <span className="stars" role="group" aria-label={`${m.name}'s rating: ${r?.rating ?? 'none'}`}>{[1, 2, 3, 4, 5].map((n) => mine
          ? <button key={n} className={(r?.rating ?? 0) >= n ? 'on' : ''} aria-label={`${n} out of 5`} aria-pressed={r?.rating === n} onClick={() => act(() => club.patch(film.id, { seen: true, rating: r?.rating === n ? null : n }))}>★</button>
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
