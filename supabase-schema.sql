-- Run this in the Supabase SQL Editor for the project connected to Dukaan Dost.
create table if not exists public.shop_entries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  action text not null,
  transcript text not null,
  amount numeric(12,2) not null default 0 check (amount >= 0),
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

-- Upgrade the original prototype schema while retaining existing records.
alter table public.shop_entries add column if not exists details jsonb not null default '{}'::jsonb;
alter table public.shop_entries drop constraint if exists shop_entries_action_check;
alter table public.shop_entries add constraint shop_entries_action_check
  check (action in ('sale', 'stock', 'credit', 'credit_payment', 'supplier_payment', 'expense', 'summary'));

create index if not exists shop_entries_user_created_idx
  on public.shop_entries (user_id, created_at desc);

alter table public.shop_entries enable row level security;

drop policy if exists "Users can read their own shop entries" on public.shop_entries;
create policy "Users can read their own shop entries"
  on public.shop_entries for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Users can add their own shop entries" on public.shop_entries;
create policy "Users can add their own shop entries"
  on public.shop_entries for insert to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users can update their own shop entries" on public.shop_entries;
create policy "Users can update their own shop entries"
  on public.shop_entries for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users can delete their own shop entries" on public.shop_entries;
create policy "Users can delete their own shop entries"
  on public.shop_entries for delete to authenticated
  using ((select auth.uid()) = user_id);
