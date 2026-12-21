-- The Midnight Club: full database setup.
-- Paste into the Supabase SQL editor once, or run through the Supabase CLI.
-- Contains no names, emails or keys.

-- ---------------------------------------------------------------- tables

-- The door list. Two seats, 'a' and 'b'. No seat means no access to anything.
create table public.members (
  user_id uuid primary key references auth.users(id) on delete cascade,
  seat text not null unique check (seat in ('a','b')),
  name text not null check (char_length(btrim(name)) between 1 and 20)
);

create table public.films (
  id text primary key default 'f_' || replace(gen_random_uuid()::text, '-', ''),
  title text not null check (char_length(btrim(title)) between 1 and 120),
  year int check (year between 1880 and 2100),
  genre text not null default 'Drama' check (genre in
    ('Thriller','Drama','Crime','Comedy','Animation','Action','Sci-Fi','Fantasy','Adventure','Horror','Romance','Family','Documentary')),
  runtime int check (runtime between 1 and 900),
  director text check (char_length(director) <= 120),
  score numeric(3,1),
  imdb_id text check (imdb_id ~ '^tt[0-9]{5,12}$'),
  pitch text check (char_length(pitch) <= 400),
  poster_url text check (poster_url ~ '^https://image\.tmdb\.org/'),
  track_id bigint,
  source text not null default 'ours' check (source in ('house','ours','import')),
  added_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create table public.reactions (
  film_id text not null references public.films(id) on delete cascade,
  user_id uuid not null default auth.uid() references public.members(user_id) on delete cascade,
  seen boolean not null default false,
  rating int check (rating between 1 and 5),
  seen_on date,
  imported boolean not null default false,
  primary key (film_id, user_id)
);

create table public.watches (
  film_id text primary key references public.films(id) on delete cascade,
  watched_at timestamptz not null default now()
);

create table public.rounds (
  id uuid primary key default gen_random_uuid(),
  status text not null default 'open' check (status in ('open','revealed','cancelled')),
  include_seen boolean not null default false,
  locked_seats text[] not null default '{}',
  winner_film_id text references public.films(id) on delete set null,
  is_match boolean,
  created_at timestamptz not null default now(),
  revealed_at timestamptz
);
create unique index one_open_round on public.rounds ((true)) where status = 'open';

create table public.picks (
  round_id uuid not null references public.rounds(id) on delete cascade,
  user_id uuid not null references public.members(user_id) on delete cascade,
  film_ids text[] not null check (cardinality(film_ids) between 1 and 3),
  created_at timestamptz not null default now(),
  primary key (round_id, user_id)
);

create table public.quiz_scores (
  film_id text not null references public.films(id) on delete cascade,
  user_id uuid not null default auth.uid() references public.members(user_id) on delete cascade,
  score int not null check (score between 0 and 3),
  primary key (film_id, user_id)
);

-- Server-only: AI answers we want to keep, and a daily usage meter.
create table public.ai_cache (key text primary key, content jsonb not null, created_at timestamptz not null default now());
create table public.ai_calls (id bigint generated always as identity primary key, user_id uuid not null, created_at timestamptz not null default now());
create index on public.ai_calls (created_at);

-- --------------------------------------------------------------- helpers

create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;

create function private.is_member() returns boolean
language sql stable security definer set search_path = '' as
$$ select exists (select 1 from public.members where user_id = auth.uid()) $$;

create function private.has_locked(r uuid) returns boolean
language sql stable security definer set search_path = '' as
$$ select exists (select 1 from public.picks where round_id = r and user_id = auth.uid()) $$;

revoke all on all functions in schema private from public, anon;
grant execute on all functions in schema private to authenticated;

-- ------------------------------------------------------------ permissions
-- Start from nothing, then open only what the app needs.

revoke all on all tables in schema public from anon, authenticated;
grant select on public.members, public.films, public.reactions, public.watches, public.rounds, public.picks, public.quiz_scores to authenticated;
grant update (name) on public.members to authenticated;
grant insert (id, title, year, genre, runtime, director, score, imdb_id, pitch, poster_url, track_id, source) on public.films to authenticated;
grant update (title, year, genre, runtime, director, imdb_id, pitch, poster_url, track_id) on public.films to authenticated;
grant delete on public.films to authenticated;
grant insert, update on public.reactions to authenticated;
grant delete on public.watches to authenticated;
grant insert, update on public.quiz_scores to authenticated;
-- picks and rounds: no write grants at all. The functions below are the only way in.
grant all on all tables in schema public to service_role;

alter table public.members enable row level security;
alter table public.films enable row level security;
alter table public.reactions enable row level security;
alter table public.watches enable row level security;
alter table public.rounds enable row level security;
alter table public.picks enable row level security;
alter table public.quiz_scores enable row level security;
alter table public.ai_cache enable row level security;  -- no policy: nobody but the server
alter table public.ai_calls enable row level security;  -- same

create policy "members see members" on public.members for select to authenticated using ((select private.is_member()));
create policy "rename yourself" on public.members for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

create policy "members see films" on public.films for select to authenticated using ((select private.is_member()));
create policy "members add films" on public.films for insert to authenticated with check ((select private.is_member()) and source in ('ours','import'));
create policy "members edit films" on public.films for update to authenticated using ((select private.is_member()) and source <> 'house') with check ((select private.is_member()));
create policy "members remove films" on public.films for delete to authenticated using ((select private.is_member()) and source <> 'house');

create policy "members see reactions" on public.reactions for select to authenticated using ((select private.is_member()));
create policy "react for yourself" on public.reactions for insert to authenticated with check ((select private.is_member()) and user_id = (select auth.uid()));
create policy "change your reaction" on public.reactions for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

create policy "members see diary" on public.watches for select to authenticated using ((select private.is_member()));
create policy "members edit diary" on public.watches for delete to authenticated using ((select private.is_member()));

create policy "members see rounds" on public.rounds for select to authenticated using ((select private.is_member()));

-- THE SECRET: you can read your own picks. You can read your partner's picks
-- for a round only once your own picks for that same round are locked in.
create policy "picks stay secret until yours are in" on public.picks for select to authenticated
  using ((select private.is_member()) and (user_id = (select auth.uid()) or private.has_locked(round_id)));

create policy "members see quiz scores" on public.quiz_scores for select to authenticated using ((select private.is_member()));
create policy "score yourself" on public.quiz_scores for insert to authenticated with check ((select private.is_member()) and user_id = (select auth.uid()));
create policy "rescore yourself" on public.quiz_scores for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- --------------------------------------------------------------- actions

create function public.start_round(p_include_seen boolean default false) returns public.rounds
language plpgsql security definer set search_path = '' as $$
declare r public.rounds;
begin
  if not private.is_member() then raise exception 'members only' using errcode = '42501'; end if;
  insert into public.rounds (include_seen) values (coalesce(p_include_seen, false))
    on conflict do nothing returning * into r;
  if r.id is null then select * into r from public.rounds where status = 'open'; end if;
  return r;
end $$;

create function public.cancel_round(p_round uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_member() then raise exception 'members only' using errcode = '42501'; end if;
  update public.rounds set status = 'cancelled' where id = p_round and status = 'open';
end $$;

-- Lock picks in. Final: no edits after this, so nobody can peek and then change.
create function public.lock_picks(p_round uuid, p_films text[]) returns public.rounds
language plpgsql security definer set search_path = '' as $$
declare r public.rounds; me public.members; clean text[]; in_common text[]; choices text[]; n int;
begin
  select * into me from public.members where user_id = auth.uid();
  if me.user_id is null then raise exception 'members only' using errcode = '42501'; end if;
  select * into r from public.rounds where id = p_round for update;
  if r.id is null or r.status <> 'open' then raise exception 'This round is closed'; end if;
  if me.seat = any (r.locked_seats) then raise exception 'Your picks are already locked in'; end if;
  select array_agg(distinct f.id) into clean from public.films f where f.id = any (p_films);
  if clean is null or cardinality(clean) > 3 or cardinality(clean) <> cardinality(p_films) then
    raise exception 'Pick between 1 and 3 films';
  end if;
  insert into public.picks (round_id, user_id, film_ids) values (r.id, me.user_id, clean);
  update public.rounds set locked_seats = locked_seats || me.seat where id = r.id returning * into r;

  select count(*) into n from public.picks where round_id = r.id;
  if n = 2 then
    -- Joined to films so a film taken off the shelf mid-round is never drawn.
    select array_agg(s.x) into in_common from (
      select u.x from public.picks p cross join lateral unnest(p.film_ids) as u(x)
      join public.films f on f.id = u.x where p.round_id = r.id group by u.x having count(*) = 2) s;
    select array_agg(distinct u.x) into choices from public.picks p cross join lateral unnest(p.film_ids) as u(x)
      join public.films f on f.id = u.x where p.round_id = r.id;
    choices := coalesce(in_common, choices);
    update public.rounds set status = 'revealed', revealed_at = now(), is_match = in_common is not null,
      winner_film_id = choices[1 + floor(random() * cardinality(choices))::int]
      where id = r.id returning * into r;
  end if;
  return r;
end $$;

create function public.watched_together(p_film text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_member() then raise exception 'members only' using errcode = '42501'; end if;
  insert into public.watches (film_id) values (p_film) on conflict do nothing;
  insert into public.reactions (film_id, user_id, seen, seen_on)
    select p_film, user_id, true, current_date from public.members
    on conflict (film_id, user_id) do update set seen = true, seen_on = coalesce(public.reactions.seen_on, excluded.seen_on);
end $$;

revoke all on function public.start_round(boolean), public.cancel_round(uuid), public.lock_picks(uuid, text[]), public.watched_together(text) from public, anon;
grant execute on function public.start_round(boolean), public.cancel_round(uuid), public.lock_picks(uuid, text[]), public.watched_together(text) to authenticated;

-- -------------------------------------------------------------- realtime
-- picks is deliberately NOT here. Phones only hear "seat a has locked in".
alter publication supabase_realtime add table public.rounds, public.films, public.reactions, public.watches, public.members, public.quiz_scores;

-- ------------------------------------------------------------- the shelf

insert into public.films (id, title, year, genre, score, runtime, imdb_id, director, pitch, poster_url, track_id, source, added_by) values
('prisoners','Prisoners',2013,'Thriller',8.1,153,'tt1392214','Denis Villeneuve','Two young girls go missing on a holiday. While a detective follows his leads, one father decides he cannot just wait.','https://image.tmdb.org/t/p/w500/uhviyknTT5cEQXbn6vWIqfM4vGm.jpg',1455258934,'house',null),
('silence','The Silence of the Lambs',1991,'Thriller',8.6,118,'tt0102926','Jonathan Demme','An FBI trainee must earn the trust of a brilliant, dangerous inmate to help stop a killer still at large.','https://image.tmdb.org/t/p/w500/uS9m8OBk1A8eM9I042bx8XXpqAq.jpg',1443219466,'house',null),
('whiplash','Whiplash',2014,'Drama',8.5,106,'tt2582802','Damien Chazelle','A young drummer joins an elite music school and catches the eye of a teacher with ferocious standards.','https://image.tmdb.org/t/p/w500/7fn624j5lj3xTme2SgiLCeuedmO.jpg',1571408353,'house',null),
('angrymen','12 Angry Men',1957,'Drama',9.0,96,'tt0050083','Sidney Lumet','A jury retires to decide a case that looks simple. One juror is not ready to agree.','https://image.tmdb.org/t/p/w500/ow3wq89wM8qd5X7hWKxiRfsFf9C.jpg',null,'house',null),
('memories','Memories of Murder',2003,'Crime',8.1,131,'tt0353969','Bong Joon Ho','In rural Korea, local detectives with rough methods and a colleague from Seoul hunt for a killer.','https://image.tmdb.org/t/p/w500/jcgUjx1QcupGzjntTVlnQ15lHqy.jpg',1720090281,'house',null),
('suspects','The Usual Suspects',1995,'Crime',8.5,106,'tt0114814','Bryan Singer','After a deadly night at a harbour, a small-time crook tells investigators how five criminals first met.','https://image.tmdb.org/t/p/w500/99X2SgyFunJFXGAYnDv3sb9pnUD.jpg',null,'house',null),
('budapest','The Grand Budapest Hotel',2014,'Comedy',8.1,99,'tt2278388','Wes Anderson','A legendary concierge and his new lobby boy are swept into a wild adventure in old Europe.','https://image.tmdb.org/t/p/w500/eWdyYQreja6JGCzqHWXpWHDrrPo.jpg',1440790036,'house',null),
('intouchables','The Intouchables',2011,'Comedy',8.5,112,'tt1675434','Nakache & Toledano','A wealthy quadriplegic hires an unlikely carer from the suburbs. Neither of them will stay the same.','https://image.tmdb.org/t/p/w500/1QU7HKgsQbGpzsJbJK4pAVQV9F5.jpg',534823615,'house',null),
('coco','Coco',2017,'Animation',8.4,105,'tt2380307','Lee Unkrich','A boy who dreams of music, against his family''s wishes, finds himself in the Land of the Dead.','https://image.tmdb.org/t/p/w500/gGEsBPAijhVUFoiNpgZXqRVWJt2.jpg',1440671244,'house',null),
('walle','WALL·E',2008,'Animation',8.4,98,'tt0910970','Andrew Stanton','A lonely little robot keeps tidying an abandoned Earth, until a visitor arrives.','https://image.tmdb.org/t/p/w500/hbhFnRzzg6ZDmm8YAmxBnQpQIPh.jpg',1445606413,'house',null);
