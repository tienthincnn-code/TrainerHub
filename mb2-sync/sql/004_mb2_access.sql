-- Phân quyền truy cập dashboard MB2.
-- role='admin' : toàn quyền. role='trainer' : chỉ xem dữ liệu khu vực (area) của mình.
-- Dashboard đọc đúng DÒNG của chính người đăng nhập (RLS theo email trong JWT).
-- KHÔNG commit tên/email trainer vào repo công khai: dữ liệu seed nạp riêng qua SQL Editor.

create table if not exists public.mb2_access (
  email      text primary key,
  name       text,
  role       text not null default 'trainer',   -- 'admin' | 'trainer'
  area       text,                                -- khu vực MB2 cho trainer (vd: HA NOI, QUANG NINH, THANH HOA, VINH)
  created_at timestamptz default now()
);

alter table public.mb2_access enable row level security;

-- Mỗi người chỉ đọc được dòng của chính mình (trainer không liệt kê được người khác).
drop policy if exists mb2_access_self on public.mb2_access;
create policy mb2_access_self on public.mb2_access
  for select to authenticated
  using (lower(email) = lower(coalesce(auth.jwt() ->> 'email', '')));
