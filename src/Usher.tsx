import { useState } from 'react';
import type { View } from './App';
import { ai, type Film } from './lib';
import { addFilm, Poster } from './Films';

type Tip = { film_id: string | null; title: string; year: number; genre: string; for_a: string; for_b: string };
type Answer = { hello: string; suggestions: Tip[]; names: [string, string] };
type Portrait = { people: { name: string; title: string; text: string }[]; duo: { title: string; text: string }; dare: string };
const MOODS = ['Laugh out loud', 'Edge of my seat', 'Something cosy', 'Make me cry', 'Blow my mind', 'Easy watching', 'Surprise me'];

export function Usher({ club, open, act, say }: View) {
  const me = club.me!, name = club.them?.name ?? 'Your partner';
  const [mine, setMine] = useState(''), [theirs, setTheirs] = useState(''), [minutes, setMinutes] = useState(130);
  const [busy, setBusy] = useState(''), [answer, setAnswer] = useState<Answer | null>(null), [portrait, setPortrait] = useState<Portrait | null>(null);
  const run = async (what: string, job: () => Promise<void>) => { setBusy(what); await act(job); setBusy(''); };
  return <section>
    <h2>The usher</h2>
    <p className="soft">Tell the usher how you both feel. You get three ideas for tonight, without spoilers.</p>
    <Mood who={me.name} value={mine} set={setMine} /><Mood who={name} value={theirs} set={setTheirs} />
    <label className="slide">We have about {Math.floor(minutes / 60)}h{String(minutes % 60).padStart(2, '0')}<input type="range" min={80} max={210} step={10} value={minutes} onChange={(e) => setMinutes(+e.target.value)} /></label>
    <button className="btn main huge wide" disabled={!!busy} onClick={() => run('usher', async () => setAnswer(await ai<Answer>('usher', { mine, theirs, minutes })))}>{busy === 'usher' ? 'Checking the back room…' : 'What should we watch?'}</button>
    {answer && <div className="tips" aria-live="polite"><p className="pitch">{answer.hello}</p>{answer.suggestions.map((t) => {
      const f = club.film(t.film_id) ?? club.films.find((x) => x.title.toLowerCase() === t.title.toLowerCase());
      const ghost = { id: t.title, title: t.title, year: t.year, genre: t.genre, poster_url: null } as Film;
      return <article key={t.title}><Poster film={f ?? ghost} onClick={f ? () => open(f.id) : undefined} /><div><h3>{t.title}</h3>
        <p><b>{answer.names[0]}</b> {t.for_a}</p><p><b>{answer.names[1]}</b> {t.for_b}</p>
        {!f && <button className="btn small" disabled={!!busy} onClick={() => run('add', async () => {
          let extra: Partial<Film> = {};
          try { extra = (await ai<{ film: Partial<Film> | null }>('match', { title: t.title, year: t.year })).film ?? {}; } catch { /* no poster, still fine */ }
          await addFilm({ title: t.title, year: t.year, genre: t.genre, ...extra }); await club.refresh(); say('On the shelf.');
        })}>Add to the shelf</button>}</div></article>;
    })}</div>}
    <hr />
    <h2>Taste portrait</h2>
    <p className="soft">A playful read of your ratings. A new one can be drawn each day.</p>
    {portrait ? <div className="portrait">{portrait.people.map((p) => <article key={p.name}><small>{p.name}</small><h3>{p.title}</h3><p>{p.text}</p></article>)}
      <article><small>Together</small><h3>{portrait.duo.title}</h3><p>{portrait.duo.text}</p><p><b>Dare:</b> {portrait.dare}</p></article></div>
      : <button className="btn" disabled={!!busy} onClick={() => run('portrait', async () => setPortrait(await ai<Portrait>('portrait')))}>{busy === 'portrait' ? 'Sketching…' : 'Draw our portrait'}</button>}
  </section>;
}

function Mood({ who, value, set }: { who: string; value: string; set: (s: string) => void }) {
  return <fieldset className="mood"><legend>{who} is in the mood for</legend>
    <div className="chips">{MOODS.map((m) => <button key={m} aria-pressed={value === m} onClick={() => set(value === m ? '' : m)}>{m}</button>)}</div>
    <input value={MOODS.includes(value) ? '' : value} onChange={(e) => set(e.target.value)} placeholder="Or say it in your own words" aria-label={`${who}'s mood in their own words`} maxLength={150} /></fieldset>;
}
