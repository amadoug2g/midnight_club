import { useState, type FormEvent } from 'react';
import type { View } from './App';
import { AI, ai, canPasskey, day, db, hasKey, importTracker, ok, readTracker, type Film, type ImportRow } from './lib';

export function Diary(v: View) {
  const { club, open } = v;
  const [who, setWho] = useState('us');
  const log = club.watches.flatMap((w) => { const film = club.film(w.film_id); return film ? [{ film, date: w.watched_at }] : []; });
  // Imported history is worth nothing here: XP is for things done in the club.
  const rated = club.reactions.filter((r) => r.rating && !r.imported).length;
  const xp = log.length * 100 + rated * 20 + club.scores.reduce((n, s) => n + s.score * 10, 0), level = Math.floor(xp / 300) + 1;
  const minutes = log.reduce((n, { film }) => n + (film.runtime ?? 0), 0);
  const five = log.some(({ film }) => club.members.length === 2 && club.members.every((m) => club.react(film.id, m)?.rating === 5));
  const badges: [string, string, boolean][] = [
    ['Opening night', 'Watch your first film together', log.length > 0],
    ['Mind readers', 'Get a true Secret Match', club.rounds.some((r) => r.is_match)],
    ['Genre explorers', 'Watch 3 different genres', new Set(log.map((l) => l.film.genre)).size >= 3],
    ['Time travellers', 'Watch a film made before 2000', log.some((l) => l.film.year && l.film.year < 2000)],
    ['Perfect harmony', 'Both give a film 5 stars', five],
    ['The critics', 'Give 10 ratings', rated >= 10],
    ...(AI ? [['Quiz night', 'Score 3 out of 3 on a quiz', club.scores.some((s) => s.score === 3)] as [string, string, boolean]] : []),
    ['Regulars', 'Watch 5 films together', log.length >= 5],
  ];
  const person = club.members.find((m) => m.seat === who);
  const list: { film: Film; date: string | null }[] = person
    ? club.reactions.filter((r) => r.user_id === person.user_id && r.seen).flatMap((r) => { const film = club.film(r.film_id); return film ? [{ film, date: r.seen_on }] : []; }).sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''))
    : log;
  return <section>
    <h2>Level {level} club</h2>
    <div className="bar" role="progressbar" aria-label="Progress to the next level" aria-valuenow={xp % 300} aria-valuemin={0} aria-valuemax={300}><i style={{ transform: `scaleX(${(xp % 300) / 300})` }} /></div>
    <p className="soft">{xp} XP. A film together is 100, a rating 20{AI && ', a right quiz answer 10'}.</p>
    <dl className="stats"><div><dd>{log.length}</dd><dt>together</dt></div><div><dd>{Math.round(minutes / 60)}h</dd><dt>of cinema</dt></div><div><dd>{rated}</dd><dt>ratings</dt></div></dl>
    <h2>Badges</h2>
    <ul className="badges">{badges.map(([t, d, won]) => <li key={t} className={won ? 'won' : ''}><b>{t}</b>{d}{won && <span className="sr"> (earned)</span>}</li>)}</ul>
    <h2>Watch diary</h2>
    <div className="chips">{[['us', 'Together'], ...club.members.map((m) => [m.seat, m.name])].map(([id, l]) => <button key={id} aria-pressed={who === id} onClick={() => setWho(id)}>{l}</button>)}</div>
    {list.map(({ film, date }) => <button className="log" key={film.id} onClick={() => open(film.id)}>{film.poster_url ? <img src={film.poster_url.replace('/w500/', '/w185/')} alt="" loading="lazy" /> : <span className="none" />}
      <span><b>{film.title}</b><small>{[date && day(date), ...club.members.filter((m) => club.react(film.id, m)?.rating).map((m) => `${m.name} ${club.react(film.id, m)!.rating}/5`)].filter(Boolean).join(' · ')}</small></span></button>)}
    {!list.length && <p className="soft">Nothing yet. Your first night is waiting.</p>}
    <Settings {...v} />
  </section>;
}

function Settings({ club, act, say, stock }: View) {
  const [rows, setRows] = useState<ImportRow[] | null>(null), [busy, setBusy] = useState('');
  const bare = club.films.filter((f) => !f.poster_url);
  const save = (job: (f: FormData) => Promise<unknown>, done: string) => async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault(); const form = e.currentTarget; if (await act(() => job(new FormData(form)))) { say(done); form.reset(); }
  };
  const posters = async () => {
    await act(async () => {
      let found = 0;
      for (const [i, f] of bare.entries()) {
        setBusy(`Looking for posters, ${i + 1} of ${bare.length}. Keep this screen open.`);
        const { film } = await ai<{ film: Partial<Film> | null }>('match', { title: f.title, year: f.year });
        if (!film?.poster_url) continue;
        await ok(db.from('films').update({ poster_url: film.poster_url, imdb_id: f.imdb_id ?? film.imdb_id, runtime: f.runtime ?? film.runtime, director: f.director ?? film.director, year: f.year ?? film.year }).eq('id', f.id)); found++;
      }
      say(`Found ${found} posters.`);
    });
    setBusy(''); await club.refresh();
  };
  return <details className="settings"><summary>Settings</summary>
    <form onSubmit={save(async (f) => { await ok(db.from('members').update({ name: String(f.get('name')).trim() }).eq('user_id', club.me!.user_id)); await club.refresh(); }, 'Name changed.')}>
      <label>Your name<input name="name" defaultValue={club.me!.name} maxLength={20} required /></label><button className="btn">Save name</button></form>
    {!canPasskey && <form onSubmit={save(async (f) => { const { error } = await db.auth.updateUser({ password: String(f.get('password')) }); if (error) throw error; }, 'Password changed.')}>
      <label>New password<input name="password" type="password" minLength={10} autoComplete="new-password" required /></label><button className="btn">Change password</button></form>}
    {canPasskey && <div><h3>Face ID or fingerprint</h3><p className="soft">Your key to the club. Devices on the same Apple or Google account usually share it. If one does not, set it up there too.</p>
      <button className="btn" onClick={() => act(async () => { const { error } = await db.auth.registerPasskey(); if (error) throw new Error('Face ID was not turned on. Try again.'); hasKey.set(); say('Done. Next time, just use Face ID or your fingerprint.'); })}>Set it up on this device</button></div>}
    <div><h3>Import from Notion</h3><p className="soft">Choose the CSV of your movie tracker. Watched films and ratings go to you only, and films you have not seen join the shelf.</p>
      <label className="btn file">Choose CSV<input type="file" accept=".csv,text/csv" onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (!f) return; const r = readTracker(await f.text()); if (r.length) setRows(r); else say('No films found in that file.'); }} /></label>
      {rows && <div className="row"><button className="btn main" disabled={!!busy} onClick={async () => { setBusy('Importing…'); await act(async () => { const n = await importTracker(club, rows); say(`Added ${n.films} films and ${n.reactions} watched entries.`); setRows(null); }); setBusy(''); stock(); }}>Import {rows.length} films ({rows.filter((r) => r.seen).length} watched)</button><button className="btn" onClick={() => setRows(null)}>Cancel</button></div>}</div>
    {bare.length > 0 && <div><h3>Missing posters</h3><button className="btn" disabled={!!busy} onClick={posters}>Find {bare.length} posters</button></div>}
    {busy && <p role="status">{busy}</p>}
    <button className="btn" onClick={() => canPasskey && !hasKey.get() ? say('Set up Face ID first, or you could not get back in.') : db.auth.signOut({ scope: 'local' })}>Sign out</button>
    <p className="soft tiny">This product uses the TMDB API but is not endorsed or certified by TMDB. Music previews are streamed from Apple Music.</p>
  </details>;
}
