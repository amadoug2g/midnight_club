-- One private invite link for the two seats. Only a fingerprint of its code is stored,
-- and only the club-join function can read it. It is deleted when both seats are taken.
create table public.invite (
  code_hash text primary key check (code_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now()
);
revoke all on public.invite from anon, authenticated;
grant all on public.invite to service_role;
alter table public.invite enable row level security; -- no policy: nobody but the server
