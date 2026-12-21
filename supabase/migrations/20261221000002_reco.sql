-- Recommendations: suggested films live on the shelf like any other, so matching just works.
alter table public.films add column tmdb_id int unique, add column looked_up boolean not null default false,
  add column fit numeric, add column why jsonb;
alter table public.films drop constraint films_source_check;
alter table public.films add constraint films_source_check check (source in ('house','ours','import','reco'));
update public.films f set tmdb_id = v.t, looked_up = true from (values
  ('prisoners',146233),('silence',274),('whiplash',244786),('angrymen',389),('memories',11423),
  ('suspects',629),('budapest',120467),('intouchables',77338),('coco',354912),('walle',10681)) as v(id, t) where f.id = v.id;

alter table public.reactions add column want boolean not null default false, add column nope boolean not null default false; -- nope: not for me

-- Films someone answered "not seen" to, so the quick quiz does not ask again. Server only.
create table public.passes (
  user_id uuid not null references public.members(user_id) on delete cascade,
  tmdb_id int not null, primary key (user_id, tmdb_id)
);
revoke all on public.passes from anon, authenticated;
grant all on public.passes to service_role;
alter table public.passes enable row level security; -- no policy: nobody but the server

-- Swap the old suggestions for new ones. Never during a round, so the choice does not move under anyone's
-- fingers and nothing about sealed picks can be guessed from which films stay.
create function public.restock(p_new jsonb, p_fit jsonb) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  lock table public.rounds in share mode;
  if exists (select 1 from public.rounds where status = 'open') then return false; end if;
  update public.films f set source = 'ours' where source = 'reco' and (
    exists (select 1 from public.reactions r where r.film_id = f.id and (r.seen or r.want or r.nope or r.rating is not null))
    or exists (select 1 from public.watches w where w.film_id = f.id)
    or exists (select 1 from public.picks p join public.rounds r on r.id = p.round_id where r.status = 'revealed' and f.id = any (p.film_ids)));
  delete from public.films where source = 'reco';
  update public.films set fit = null, why = null where fit is not null;
  insert into public.films (title, year, genre, runtime, director, score, imdb_id, pitch, poster_url, source, tmdb_id, looked_up, fit, why)
    select n.title, n.year, n.genre, n.runtime, n.director, n.score, n.imdb_id, n.pitch, n.poster_url, 'reco', n.tmdb_id, true, n.fit, n.why
    from jsonb_to_recordset(p_new) as n(title text, year int, genre text, runtime int, director text, score numeric, imdb_id text, pitch text, poster_url text, tmdb_id int, fit numeric, why jsonb)
    on conflict (tmdb_id) do nothing;
  update public.films f set fit = n.fit, why = n.why
    from jsonb_to_recordset(p_fit) as n(id text, fit numeric, why jsonb) where f.id = n.id;
  return true;
end $$;
revoke all on function public.restock(jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.restock(jsonb, jsonb) to service_role;
