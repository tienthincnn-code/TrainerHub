-- Bảng tiến độ thực thi OCS theo khu vực MB2 (nguồn: nhomCanThiep của app OCS).
-- Dashboard CHỈ ĐỌC (RLS select cho authenticated); bộ đồng bộ ghi bằng service key (bỏ qua RLS).
create table if not exists public.mb2_ocs_progress (
  month text not null,
  area text not null,
  tong_nv int default 0,          -- tổng PG trong khu vực
  dang_tot int default 0,         -- đang tốt
  can_xu_ly int default 0,        -- cần xử lý (cần can thiệp)
  dao_tao_nd int default 0,       -- đào tạo nội dung
  nang_chat_luong int default 0,  -- nâng chất lượng
  kich_hoat int default 0,        -- kích hoạt
  don_doc int default 0,          -- đôn đốc
  chua_ro int default 0,          -- chưa rõ
  updated_at timestamptz default now(),
  primary key (month, area)
);
alter table public.mb2_ocs_progress enable row level security;
drop policy if exists "auth read ocs progress" on public.mb2_ocs_progress;
create policy "auth read ocs progress" on public.mb2_ocs_progress
  for select to authenticated using (true);
