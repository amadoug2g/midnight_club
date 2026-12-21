// The Midnight Club: free recommendations. TMDB finds candidates, a small AI model that comes with
// Supabase compares their stories, and a score picks films that suit BOTH people. No paid key.
// Needs TMDB_API_KEY. The AI step is a bonus: if it is unavailable, the other signals still rank.
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
class Oops extends Error { status: number; constructor(message: string, status = 400) { super(message); this.status = status; } }

const STOCK = 24; // suggestions on the shelf at once
const BATCH = 3; // stories the model reads per call: the free plan stops a call that works too hard
const GENRES = ["Thriller", "Drama", "Crime", "Comedy", "Animation", "Action", "Sci-Fi", "Fantasy", "Adventure", "Horror", "Romance", "Family", "Documentary"];
const NAMES: Record<string, string> = { "Science Fiction": "Sci-Fi", War: "Drama", History: "Drama", Mystery: "Thriller", Music: "Drama", Western: "Adventure" };

type Info = {
  id: number; title: string; year: number | null; genres: string[]; runtime: number | null; imdb_id: string | null; poster: string | null;
  tagline: string | null; overview: string; score: number; votes: number; directors: string[]; people: number[]; words: number[]; tags: string[]; recs: number[];
};
type Film = { id: string; title: string; year: number | null; source: string; tmdb_id: number | null; poster_url: string | null; runtime: number | null; director: string | null; imdb_id: string | null };
type Reaction = { film_id: string; user_id: string; seen: boolean; rating: number | null; want: boolean; nope: boolean };
type Reason = { film: string; how: "loved" | "want" | "picked" | "seen" };
type Seed = { info: Info; w: number; how: Reason["how"] };
// deno-lint-ignore no-explicit-any
let model: any;

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const url = Deno.env.get("SUPABASE_URL")!, key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const call = async (path: string, method = "GET", body?: unknown, prefer = "") => {
      const r = await fetch(url + path, { method, headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", ...(prefer ? { Prefer: prefer } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
      const text = await r.text();
      if (!r.ok) throw Object.assign(new Error(`database said ${r.status}: ${text}`), { code: r.status });
      return text ? JSON.parse(text) : null;
    };

    const who = await fetch(`${url}/auth/v1/user`, { headers: { apikey: key, Authorization: req.headers.get("Authorization") ?? "" } });
    if (!who.ok) { await who.body?.cancel(); throw new Oops("Please sign in again.", 401); }
    const user = await who.json();
    const members: { user_id: string; seat: "a" | "b" }[] = await call("/rest/v1/members?select=user_id,seat&order=seat");
    if (!members.some((m) => m.user_id === user.id)) throw new Oops("Members only.", 403);

    const tmdb = async (path: string, params: Record<string, string> = {}) => {
      const k = Deno.env.get("TMDB_API_KEY");
      if (!k) throw new Oops("Suggestions need the TMDB key in Supabase.", 503);
      const long = k.length > 40, q = new URLSearchParams({ language: "en-US", ...params, ...(long ? {} : { api_key: k }) });
      const r = await fetch(`https://api.themoviedb.org/3${path}?${q}`, { headers: long ? { Authorization: `Bearer ${k}` } : {}, signal: AbortSignal.timeout(10_000) });
      if (!r.ok) { await r.body?.cancel(); throw new Oops("The film archive is not answering right now.", 502); }
      return r.json();
    };
    const cache = async (prefix: string, ids: number[]) => {
      const out = new Map<number, unknown>(), all = [...new Set(ids)];
      for (let i = 0; i < all.length; i += 150)
        for (const r of await call(`/rest/v1/ai_cache?select=key,content&key=in.(${all.slice(i, i + 150).map((x) => `"${prefix}:${x}"`).join()})`)) out.set(Number(r.key.split(":")[1]), r.content);
      return out;
    };
    const keep = (rows: { key: string; content: unknown }[]) => rows.length ? call("/rest/v1/ai_cache?on_conflict=key", "POST", rows, "resolution=merge-duplicates") : null;
    /** Everything worth knowing about these films, remembered after the first time. */
    const infos = async (ids: number[]) => {
      const known = (await cache("tmdb", ids)) as Map<number, Info>, missing = [...new Set(ids)].filter((x) => !known.has(x)), fresh: Info[] = [];
      for (let i = 0; i < missing.length; i += 12) {
        await Promise.all(missing.slice(i, i + 12).map(async (id) => {
          // deno-lint-ignore no-explicit-any
          const d: any = await tmdb(`/movie/${id}`, { append_to_response: "recommendations,keywords,credits" }).catch(() => null);
          if (!d) return;
          // deno-lint-ignore no-explicit-any
          const crew = (d.credits?.crew ?? []).filter((c: any) => c.job === "Director"), tags = d.keywords?.keywords ?? [];
          // deno-lint-ignore no-explicit-any
          const names = [...new Set<string>((d.genres ?? []).map((g: any) => NAMES[g.name] ?? g.name))].filter((g) => GENRES.includes(g));
          fresh.push({
            id, title: String(d.title).slice(0, 120), year: Number(String(d.release_date).slice(0, 4)) || null, genres: names.length ? names : ["Drama"], runtime: d.runtime || null,
            imdb_id: d.imdb_id || null, poster: d.poster_path ?? null, tagline: d.tagline?.slice(0, 400) || null, overview: String(d.overview ?? "").slice(0, 600),
            score: d.vote_average ?? 0, votes: d.vote_count ?? 0,
            // deno-lint-ignore no-explicit-any
            directors: crew.map((c: any) => c.name).slice(0, 2), people: [...crew, ...(d.credits?.cast ?? []).slice(0, 5)].map((p: any) => p.id),
            // deno-lint-ignore no-explicit-any
            words: tags.map((t: any) => t.id), tags: tags.map((t: any) => t.name).slice(0, 12), recs: (d.recommendations?.results ?? []).map((r: any) => r.id),
          });
        }));
      }
      await keep(fresh.map((f) => ({ key: `tmdb:${f.id}`, content: f })));
      for (const f of fresh) known.set(f.id, f);
      return known;
    };
    const row = (f: Info) => ({
      title: f.title, year: f.year, genre: f.genres.includes("Animation") ? "Animation" : f.genres[0], runtime: f.runtime, director: f.directors.join(" & ").slice(0, 120) || null,
      score: Math.round(f.score * 10) / 10, imdb_id: f.imdb_id, pitch: f.tagline, poster_url: f.poster ? `https://image.tmdb.org/t/p/w500${f.poster}` : null, tmdb_id: f.id,
    });

    const body = (await req.json().catch(() => null)) ?? {};
    switch (body.action) {
      case "match": { // give typed or imported films their poster and their place in the archive
        const films: Film[] = await call("/rest/v1/films?select=id,title,year,poster_url,runtime,director,imdb_id&looked_up=is.false&limit=12");
        await Promise.all(films.map(async (f) => {
          const q = { query: f.title.slice(0, 100), include_adult: "false" };
          let r = await tmdb("/search/movie", f.year ? { ...q, year: String(f.year) } : q);
          if (!r.results.length && f.year) r = await tmdb("/search/movie", q);
          // A film from another year is only the same film if the years nearly agree.
          // deno-lint-ignore no-explicit-any
          const hit = r.results.find((x: any) => !f.year || Math.abs(Number(String(x.release_date).slice(0, 4)) - f.year) <= 2);
          const info = hit && (await infos([hit.id])).get(hit.id);
          const n = info && row(info), save = (change: object) => call(`/rest/v1/films?id=eq.${encodeURIComponent(f.id)}`, "PATCH", { looked_up: true, ...change });
          if (!n) return save({});
          const facts = { poster_url: f.poster_url ?? n.poster_url, runtime: f.runtime ?? n.runtime, director: f.director ?? n.director, imdb_id: f.imdb_id ?? n.imdb_id };
          try { await save({ ...facts, tmdb_id: info.id }); } catch (e) { if ((e as { code?: number }).code !== 409) throw e; await save(facts); } // already on the shelf under another entry
        }));
        const left = films.length < 12 ? 0 : (await call("/rest/v1/films?select=id&looked_up=is.false")).length;
        return reply({ left });
      }

      case "deck": { // well-known films this person has not answered yet
        const [films, reactions, passes] = await Promise.all([call("/rest/v1/films?select=id,tmdb_id&tmdb_id=not.is.null"), call(`/rest/v1/reactions?select=film_id,seen,want,nope,rating&user_id=eq.${user.id}`), call(`/rest/v1/passes?select=tmdb_id&user_id=eq.${user.id}`)]);
        const mine = new Set(reactions.filter((r: Reaction) => r.seen || r.want || r.nope || r.rating).map((r: Reaction) => r.film_id));
        const done = new Set([...films.filter((f: Film) => mine.has(f.id)).map((f: Film) => f.tmdb_id), ...passes.map((p: { tmdb_id: number }) => p.tmdb_id)]);
        const cards: object[] = [];
        for (let page = 1; page <= 25 && cards.length < 20; page += 5) {
          const pages = await Promise.all([0, 1, 2, 3, 4].map((n) => tmdb("/discover/movie", { sort_by: "vote_count.desc", include_adult: "false", page: String(page + n) })));
          // deno-lint-ignore no-explicit-any
          for (const x of pages.flatMap((p) => p.results) as any[]) if (!done.has(x.id) && x.poster_path) cards.push({ tmdb_id: x.id, title: x.title, year: Number(String(x.release_date).slice(0, 4)) || null, poster: `https://image.tmdb.org/t/p/w500${x.poster_path}` });
        }
        return reply({ cards: cards.slice(0, 30) });
      }

      case "answer": {
        const id = Number(body.tmdb_id), say = String(body.say), stars = body.rating == null ? null : Number(body.rating);
        if (!Number.isInteger(id) || id < 1 || !["seen", "want", "unseen"].includes(say) || (stars !== null && ![1, 2, 3, 4, 5].includes(stars))) throw new Oops("That answer did not make sense.");
        if (say === "unseen") {
          await call("/rest/v1/passes?on_conflict=user_id,tmdb_id", "POST", { user_id: user.id, tmdb_id: id }, "resolution=merge-duplicates");
          return reply({ ok: true });
        }
        const find = async () => (await call(`/rest/v1/films?select=id&tmdb_id=eq.${id}`))[0]?.id;
        let film = await find();
        if (!film) {
          const info = (await infos([id])).get(id);
          if (!info) throw new Oops("That film could not be found.", 404);
          await call("/rest/v1/films?on_conflict=tmdb_id", "POST", { ...row(info), source: "ours", looked_up: true, added_by: user.id }, "resolution=ignore-duplicates");
          film = await find();
        }
        // "imported" keeps it out of the XP count: this is history, not a night at the club.
        await call("/rest/v1/reactions?on_conflict=film_id,user_id", "POST", { film_id: film, user_id: user.id, seen: say === "seen", want: say === "want", nope: false, rating: say === "seen" ? stars : null, imported: true }, "resolution=merge-duplicates");
        return reply({ ok: true });
      }

      case "learn": { // the model reads a few stories per call
        const plan = (await call("/rest/v1/ai_cache?select=content&key=eq.reco:todo"))[0]?.content as number[] ?? [];
        const done = await cache("vec", plan), todo = plan.filter((x) => !done.has(x));
        // deno-lint-ignore no-explicit-any
        const kit = (globalThis as any).Supabase?.ai;
        if (!kit || !todo.length) return reply({ left: 0 });
        model ??= new kit.Session("gte-small");
        const now = todo.slice(0, BATCH), about = await infos(now), rows = [];
        for (const id of now) {
          const f = about.get(id), v: number[] = f ? await model.run(`${f.genres.join(", ")}. ${f.tags.slice(0, 8).join(", ")}. ${f.overview}`.slice(0, 400), { mean_pool: true, normalize: true }) : [];
          rows.push({ key: `vec:${id}`, content: Array.from(v, (x) => Math.round(x * 1e4) / 1e4) });
        }
        await keep(rows);
        return reply({ left: todo.length - now.length });
      }

      case "refresh": {
        const [films, reactions, rounds, old] = await Promise.all([
          call("/rest/v1/films?select=id,title,year,source,tmdb_id") as Promise<Film[]>, call("/rest/v1/reactions?select=film_id,user_id,seen,rating,want,nope") as Promise<Reaction[]>,
          call("/rest/v1/rounds?select=id,status&order=created_at.desc&limit=30") as Promise<{ id: string; status: string }[]>, call("/rest/v1/ai_cache?select=key,content&key=in.(\"reco:state\",\"reco:shown\")") as Promise<{ key: string; content: unknown }[]>]);
        if (rounds.some((r) => r.status === "open")) return reply({ busy: true, learning: 0 });
        const shut = rounds.filter((r) => r.status === "revealed").map((r) => r.id); // only picks both people have already been shown
        const picks: { user_id: string; film_ids: string[] }[] = shut.length ? await call(`/rest/v1/picks?select=user_id,film_ids&round_id=in.(${shut.join()})`) : [];
        const mark = [reactions.map((r) => `${r.film_id}${r.user_id}${r.seen}${r.rating}${r.want}${r.nope}`).sort().join(), shut.length, films.filter((f) => f.source !== "reco").length].join("|");
        const hash = [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(mark)))].slice(0, 12).join();
        const state = old.find((r) => r.key === "reco:state")?.content as { hash: string; at: number } | undefined;
        if (!body.force && state?.hash === hash && Date.now() - state.at < 20 * 36e5) return reply({ fresh: true, learning: 0 });

        const byId = new Map(films.map((f) => [f.id, f]));
        // What each person has told us, strongest first.
        const told = members.map((m) => {
          const t = new Map<number, { w: number; how: Reason["how"] }>();
          const add = (film_id: string, w: number, how: Reason["how"]) => { const id = byId.get(film_id)?.tmdb_id; if (id && Math.abs(w) > Math.abs(t.get(id)?.w ?? 0)) t.set(id, { w, how }); };
          for (const p of picks.filter((p) => p.user_id === m.user_id)) for (const f of p.film_ids) add(f, 0.5, "picked");
          for (const r of reactions.filter((r) => r.user_id === m.user_id)) {
            if (r.nope) add(r.film_id, -0.4, "seen"); else if (r.rating) add(r.film_id, [-1, -0.5, 0.1, 0.8, 1][r.rating - 1], r.rating >= 4 ? "loved" : "seen");
            else if (r.want) add(r.film_id, 0.6, "want"); else if (r.seen) add(r.film_id, 0.2, "seen");
          }
          return [...t].sort((x, y) => Math.abs(y[1].w) - Math.abs(x[1].w));
        });
        // Strong opinions first, then a different handful of the rest each time.
        const chosen = told.map((t) => [...t.slice(0, 14), ...t.slice(14).sort(() => Math.random() - 0.5).slice(0, 6)]);
        const seedInfo = await infos(chosen.flat().map(([id]) => id));
        const seeds: Seed[][] = chosen.map((t) => t.flatMap(([id, s]) => { const info = seedInfo.get(id); return info ? [{ info, ...s }] : []; }));

        // Candidates: neighbours of what they like, plus great films in their genres.
        const taste = seeds.map((list) => {
          const add = (m: Map<unknown, number>, k: unknown, w: number) => m.set(k, (m.get(k) ?? 0) + w);
          const genres = new Map<unknown, number>(), words = new Map<unknown, number>(), people = new Map<unknown, number>();
          for (const { info, w } of list) { for (const g of info.genres) add(genres, g, w); for (const k of info.words) add(words, k, w); for (const p of info.people) add(people, p, w); }
          return { genres, words, people, top: Math.max(0.1, ...genres.values()) };
        });
        const gone = new Set<number>([...films.filter((f) => f.tmdb_id && f.source !== "reco").map((f) => f.tmdb_id!)]);
        const touched = new Set(reactions.filter((r) => r.seen || r.want || r.nope).map((r) => r.film_id));
        for (const f of films) if (f.tmdb_id && touched.has(f.id)) gone.add(f.tmdb_id);
        const near = new Map<number, number>();
        for (const list of seeds) for (const s of list) if (s.w > 0) s.info.recs.forEach((id, i) => near.set(id, (near.get(id) ?? 0) + s.w * (1 - i / 40)));
        const ids: Record<string, number> = { Thriller: 53, Drama: 18, Crime: 80, Comedy: 35, Animation: 16, Action: 28, "Sci-Fi": 878, Fantasy: 14, Adventure: 12, Horror: 27, Romance: 10749, Family: 10751, Documentary: 99 };
        const loved = [...new Set(taste.flatMap((t) => [...t.genres].filter(([, w]) => w > 0).sort((x, y) => y[1] - x[1]).slice(0, 3).map(([g]) => g as string)))];
        const page = () => String(1 + Math.floor(Math.random() * 4));
        const extra = await Promise.all([...(loved.length ? loved : ["Drama", "Comedy", "Thriller"]).map((g) => tmdb("/discover/movie", { with_genres: String(ids[g]), sort_by: "vote_average.desc", "vote_count.gte": "1500", include_adult: "false", page: page() })), tmdb("/movie/top_rated", { page: page() })]);
        // deno-lint-ignore no-explicit-any
        for (const x of extra.flatMap((p) => p.results) as any[]) if (!near.has(x.id)) near.set(x.id, 0.15);
        const shown = (old.find((r) => r.key === "reco:shown")?.content ?? {}) as Record<string, number>;
        const candidates = [...near].filter(([id]) => !gone.has(id)).sort((x, y) => (y[1] - (shown[y[0]] ?? 0) * 0.2) - (x[1] - (shown[x[0]] ?? 0) * 0.2)).slice(0, 70).map(([id]) => id);
        const seenIds = new Set(reactions.filter((r) => r.seen || r.nope).map((r) => r.film_id));
        const shelf = films.filter((f) => f.tmdb_id && f.source !== "reco" && !seenIds.has(f.id)).slice(0, 120);
        const about = await infos([...candidates, ...shelf.map((f) => f.tmdb_id!)]);
        const vecs = (await cache("vec", [...about.keys(), ...seedInfo.keys()])) as Map<number, number[]>;
        const cosine = (x: number, y: number) => { const p = vecs.get(x), q = vecs.get(y); return p?.length && q?.length ? p.reduce((s, v, i) => s + v * q[i], 0) : null; };
        // This model rates every pair of films as fairly close, so measure against the spread of tonight's candidates.
        const spread = candidates.flatMap((c) => seeds.flat().flatMap((s) => (s.info.id === c ? [] : [cosine(c, s.info.id)]))).filter((x) => x !== null).sort((x, y) => x - y);
        const low = spread[Math.floor(spread.length * 0.1)] ?? 0, high = Math.max(low + 0.01, spread[Math.floor(spread.length * 0.97)] ?? 1);
        const like = (x: number, y: number) => { const c = cosine(x, y); return c === null ? null : Math.max(0, Math.min(1, (c - low) / (high - low))); };

        // How well one film suits one person, from 0 to about 1, and the film that explains it best.
        const suits = (f: Info, i: number): { s: number; why: Reason | null } => {
          const t = taste[i], sum = (m: Map<unknown, number>, keys: unknown[]) => keys.reduce<number>((n, k) => n + (m.get(k) ?? 0), 0);
          let near = 0, story = 0, weight = 0, best = 0.25, why: Reason | null = null;
          for (const s of seeds[i]) {
            if (s.info.id === f.id) continue;
            const at = s.info.recs.indexOf(f.id), rec = at < 0 ? 0 : 1 - at / 40, shared = f.words.filter((k) => s.info.words.includes(k)).length;
            const v = like(f.id, s.info.id), who = f.people.some((p) => s.info.people.includes(p)) ? 1 : 0;
            near += s.w * rec;
            if (v !== null) { story += s.w * v; weight += Math.abs(s.w); }
            const tie = s.w > 0 ? s.w * (0.4 * rec + 0.25 * Math.min(1, shared / 3) + 0.25 * (v ?? 0) + 0.3 * who) : 0;
            if (tie > best) { best = tie; why = { film: s.info.title, how: s.how }; }
          }
          const good = Math.max(0, Math.min(1, ((f.score * f.votes + 6.5 * 800) / (f.votes + 800) - 6.2) / 2));
          return { why, s: 0.25 * Math.tanh(near) + 0.2 * Math.tanh(sum(t.words, f.words) / 3) + 0.1 * Math.tanh(sum(t.people, f.people)) +
            0.15 * Math.max(-1, Math.min(1, sum(t.genres, f.genres) / f.genres.length / t.top)) + (weight ? 0.25 * Math.max(-1, Math.min(1, story / weight)) : 0) + 0.15 * good };
        };
        // A good pick for two is one nobody dreads, so the less keen person counts most.
        const judge = (f: Info) => {
          const each = members.map((_, i) => suits(f, i)), s = each.map((e) => e.s);
          return { info: f, fit: 0.6 * Math.min(...s) + 0.4 * s.reduce((a, b) => a + b, 0) / s.length, why: Object.fromEntries(members.map((m, i) => [m.seat, each[i].why])) };
        };
        const titles = new Set(films.filter((f) => f.source !== "reco").map((f) => f.title.toLowerCase())); // no remakes of films already here
        const ranked = candidates.flatMap((id) => { const f = about.get(id); return f && f.poster && !titles.has(f.title.toLowerCase()) && f.votes >= 300 && f.score >= 6.5 && (f.runtime ?? 0) >= 60 ? [judge(f)] : []; })
          .map((r) => ({ ...r, order: r.fit - (shown[r.info.id] ?? 0) * 0.06 })).sort((x, y) => y.order - x.order);
        const count: Record<string, number> = {}, picked: typeof ranked = [];
        for (const cap of [4, 99]) for (const r of ranked) { // variety first, then fill up
          const g = r.info.genres[0];
          if (picked.length < STOCK && !picked.includes(r) && (count[g] ?? 0) < cap) { picked.push(r); count[g] = (count[g] ?? 0) + 1; }
        }
        const fits = shelf.flatMap((f) => { const i = about.get(f.tmdb_id!); if (!i) return []; const j = judge(i); return [{ id: f.id, fit: +j.fit.toFixed(4), why: j.why }]; });
        const done = await call("/rest/v1/rpc/restock", "POST", { p_new: picked.map((r) => ({ ...row(r.info), fit: +r.fit.toFixed(4), why: r.why })), p_fit: fits });
        if (!done) return reply({ busy: true, learning: 0 });
        for (const r of picked) shown[r.info.id] = (shown[r.info.id] ?? 0) + 1;
        // Stories still to read: what they like, then the best candidates.
        const todo = [...new Set([...seeds.flatMap((l) => l.filter((s) => s.w > 0.2 || s.w < -0.3).slice(0, 12).map((s) => s.info.id)), ...ranked.slice(0, 36).map((r) => r.info.id)])];
        await keep([{ key: "reco:state", content: { hash, at: Date.now() } }, { key: "reco:shown", content: shown }, { key: "reco:todo", content: todo }]);
        return reply({ added: picked.length, learning: todo.filter((id) => !vecs.has(id)).length });
      }
    }
    throw new Oops("Unknown request.");
  } catch (e) {
    if (e instanceof Oops) return reply({ error: e.message }, e.status);
    console.error(e);
    return reply({ error: "Something went wrong backstage. Try again." }, 500);
  }
});
