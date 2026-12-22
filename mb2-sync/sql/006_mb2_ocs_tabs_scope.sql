-- 006: OCS 7-tab JSON — lọc theo khu vực ở TẦNG CSDL
-- Trainer phải xem đủ 7 tab OCS của khu vực mình, NHƯNG không được đọc số
-- của khu vực khác qua API. Bảng mb2_ocs_tabs lưu 1 dòng JSON/kỳ/tab, bên
-- trong có mảng con của MỌI khu vực -> nếu cho đọc thẳng là lộ.
-- Giải pháp: chặn trainer đọc RAW; mở 1 VIEW đã lọc JSON về đúng khu vực.
-- Phụ thuộc: 005_mb2_access_rls.sql (mb2_trainer_area(), mb2_can_see_area()).

-- 1) Chặn trainer đọc RAW mb2_ocs_tabs (chỉ admin / non-trainer).
--    Lưu ý: xoá cả policy mở cũ "mb2_ocs_tabs read" (using true) nếu còn.
drop policy if exists "mb2_ocs_tabs read" on public.mb2_ocs_tabs;
drop policy if exists "mb2 xem"          on public.mb2_ocs_tabs;
create policy "mb2 xem" on public.mb2_ocs_tabs
  for select to authenticated
  using (public.mb2_trainer_area() is null);

-- 2) Hàm lọc JSON: admin (trainer_area null) giữ nguyên; trainer chỉ giữ
--    phần tử mảng areas/phuAreas khớp khu vực của mình (dùng mb2_can_see_area).
create or replace function public.mb2_ocs_scope_data(d jsonb) returns jsonb
language sql stable security definer set search_path=public,extensions as $$
  select case when public.mb2_trainer_area() is null then d
  else d
    || (case when d ? 'areas' then jsonb_build_object('areas',
         coalesce((select jsonb_agg(e) from jsonb_array_elements(d->'areas') e
                   where public.mb2_can_see_area(coalesce(e->>'area', e->>'nhan',''))),'[]'::jsonb)) else '{}'::jsonb end)
    || (case when d ? 'phuAreas' then jsonb_build_object('phuAreas',
         coalesce((select jsonb_agg(e) from jsonb_array_elements(d->'phuAreas') e
                   where public.mb2_can_see_area(coalesce(e->>'nhan',''))),'[]'::jsonb)) else '{}'::jsonb end)
  end
$$;
grant execute on function public.mb2_ocs_scope_data(jsonb) to authenticated;

-- 3) VIEW trả ĐỦ mọi tab nhưng data đã lọc theo khu vực. Dashboard đọc view này.
--    View mặc định security definer (PG15) -> đọc được bảng raw dù RLS chặn trainer,
--    rồi tự lọc JSON theo JWT của người gọi.
drop view if exists public.mb2_ocs_tabs_scoped;
create view public.mb2_ocs_tabs_scoped as
  select month, tab, public.mb2_ocs_scope_data(data) as data, updated_at
  from public.mb2_ocs_tabs;
grant select on public.mb2_ocs_tabs_scoped to authenticated;
