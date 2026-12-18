-- Bảng dữ liệu cho Dashboard Trainer Hub MB2. Chỉ TẠO MỚI bảng mb2_*, không sửa bảng cũ.
create table if not exists mb2_trainers (
  name text primary key,
  area text not null,
  employee_code text,
  otraining_id bigint,
  updated_at timestamptz default now()
);

create table if not exists mb2_media_programs (
  campaign_type text not null,          -- a2o | fm | noibo | doitac...
  campaign_id bigint not null,
  campaign_name text,
  program_id bigint not null,
  program_name text,
  platform text,
  start_date timestamptz,
  end_date timestamptz,
  is_active boolean,
  updated_at timestamptz default now(),
  primary key (campaign_type, program_id)
);

create table if not exists mb2_media_area (
  campaign_type text not null,
  program_id bigint not null,
  area text not null,
  total_staff int, target int, completed int, total_posts int, completion_pct numeric,
  updated_at timestamptz default now(),
  primary key (campaign_type, program_id, area)
);

create table if not exists mb2_media_staff (
  campaign_type text not null,
  program_id bigint not null,
  user_id bigint not null,
  full_name text,
  employee_code text,
  area text,
  submitted int, approved int, target int, completion_pct numeric,
  views bigint, likes bigint, comments bigint, shares bigint,
  updated_at timestamptz default now(),
  primary key (campaign_type, program_id, user_id)
);

-- Target KPI do admin nhập tay (tháng dạng '2026-12')
create table if not exists mb2_kpi_target (
  month text not null,
  trainer text not null,
  category text not null,
  target1 numeric, target2 numeric,
  primary key (month, trainer, category)
);

-- Số liệu nhân sự từ ERP (đẩy lên bằng nút đồng bộ / file), không chứa CCCD, SĐT
create table if not exists mb2_hr_monthly (
  month text not null,
  area text not null,
  metric text not null,                 -- vd: 'PG dang lam', 'PG on', 'PG off', '>=2 sao'
  value numeric,
  updated_at timestamptz default now(),
  primary key (month, area, metric)
);

create table if not exists mb2_test_online (
  topic text primary key,
  learn_total int, learn_fail int, test_total int, test_fail int,
  updated_at timestamptz default now()
);

-- Email được quyền ghi dữ liệu từ dashboard (dán dữ liệu ERP, nhập target)
create table if not exists mb2_admins (email text primary key);

create table if not exists mb2_sync_log (
  id bigint generated always as identity primary key,
  source text not null,
  ran_at timestamptz default now(),
  ok boolean,
  rows int,
  message text
);

-- Bảo mật: chỉ người đã đăng nhập (Supabase Auth) được xem; chỉ máy chủ (secret key) được ghi.
do $$
declare t text;
begin
  foreach t in array array['mb2_trainers','mb2_media_programs','mb2_media_area','mb2_media_staff','mb2_kpi_target','mb2_hr_monthly','mb2_test_online','mb2_admins','mb2_sync_log'] loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists "mb2 xem" on %I', t);
    execute format('create policy "mb2 xem" on %I for select to authenticated using (true)', t);
  end loop;
end $$;

-- Admin (email trong mb2_admins) được ghi các bảng nhập tay từ dashboard
do $$
declare t text;
begin
  foreach t in array array['mb2_kpi_target','mb2_hr_monthly','mb2_test_online','mb2_sync_log'] loop
    execute format('drop policy if exists "mb2 admin ghi" on %I', t);
    execute format('create policy "mb2 admin ghi" on %I for all to authenticated using ((auth.jwt()->>''email'') in (select email from mb2_admins)) with check ((auth.jwt()->>''email'') in (select email from mb2_admins))', t);
  end loop;
end $$;
