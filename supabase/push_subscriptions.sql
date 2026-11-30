-- Web Push subscriptions for /api/push (X1-15).
-- Run once in the Supabase SQL editor before turning push on (owner task P5-U2).
-- The API handler uses the caller's own JWT, so row level security applies and no
-- service-role key is needed.

create table if not exists public.push_subscriptions (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now()
);

alter table public.push_subscriptions enable row level security;

-- Owner-only: a user sees and changes only their own devices. Delete is allowed so the
-- handler can drop subscriptions the push service reports as gone (404/410).
drop policy if exists "read own push subs" on public.push_subscriptions;
create policy "read own push subs" on public.push_subscriptions
  for select using (auth.uid() = user_id);

drop policy if exists "insert own push subs" on public.push_subscriptions;
create policy "insert own push subs" on public.push_subscriptions
  for insert with check (auth.uid() = user_id);

drop policy if exists "update own push subs" on public.push_subscriptions;
create policy "update own push subs" on public.push_subscriptions
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "delete own push subs" on public.push_subscriptions;
create policy "delete own push subs" on public.push_subscriptions
  for delete using (auth.uid() = user_id);

create index if not exists push_subscriptions_user_id_idx
  on public.push_subscriptions (user_id);
