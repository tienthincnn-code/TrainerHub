-- Dữ liệu từng tab của trang khu vực OCS (MB2), mỗi (month, tab) một dòng JSON.
-- tab: tongquan | hieuqua | nangluc | sellout
create table if not exists public.mb2_ocs_tabs (
  month text not null,
  tab text not null,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (month, tab)
);
alter table public.mb2_ocs_tabs enable row level security;
drop policy if exists "mb2_ocs_tabs read" on public.mb2_ocs_tabs;
create policy "mb2_ocs_tabs read" on public.mb2_ocs_tabs for select to authenticated using (true);
