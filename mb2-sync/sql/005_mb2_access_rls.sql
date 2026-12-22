-- Khoá quyền ĐỌC theo khu vực ở tầng CSDL (RLS), không chỉ ở giao diện.
-- Trainer (role='trainer' trong mb2_access) chỉ đọc được dòng thuộc khu vực của mình.
-- Admin / các tài khoản khác: đọc toàn bộ như cũ. Ghi vẫn theo policy "mb2 admin ghi".
-- So khớp khu vực có bỏ dấu + nới lỏng để khớp "QUANG NINH / BAC NINH" (coaching) và "HÀ NỘI" (OCS).

create extension if not exists unaccent with schema extensions;

create or replace function public.mb2_norm(s text) returns text
language sql stable set search_path=public,extensions as $$
  select upper(regexp_replace(extensions.unaccent(coalesce(s,'')), '[^a-zA-Z0-9]', '', 'g'))
$$;

-- Khu vực của người đang đăng nhập nếu là trainer; NULL nếu không phải trainer.
create or replace function public.mb2_trainer_area() returns text
language sql stable security definer set search_path=public as $$
  select area from public.mb2_access
  where lower(email)=lower(coalesce(auth.jwt()->>'email','')) and role='trainer'
  limit 1
$$;

create or replace function public.mb2_can_see_area(a text) returns boolean
language sql stable security definer set search_path=public,extensions as $$
  select case
    when public.mb2_trainer_area() is null then true   -- không phải trainer -> xem tất cả
    else ( public.mb2_norm(a) <> '' and (
        public.mb2_norm(a) = public.mb2_norm(public.mb2_trainer_area())
        or public.mb2_norm(a) like '%'||public.mb2_norm(public.mb2_trainer_area())||'%'
        or public.mb2_norm(public.mb2_trainer_area()) like '%'||public.mb2_norm(a)||'%'
    ) )
  end
$$;

-- mb2_market_summary dùng cột scope (vd 'region:HÀ NỘI'); các scope không phải region:* là rollup MB2 (giữ lại).
create or replace function public.mb2_can_see_scope(s text) returns boolean
language sql stable security definer set search_path=public,extensions as $$
  select case
    when public.mb2_trainer_area() is null then true
    when coalesce(s,'') not like 'region:%' then true
    else public.mb2_can_see_area(substring(s from 8))
  end
$$;

grant execute on function public.mb2_norm(text) to authenticated;
grant execute on function public.mb2_trainer_area() to authenticated;
grant execute on function public.mb2_can_see_area(text) to authenticated;
grant execute on function public.mb2_can_see_scope(text) to authenticated;

-- Thay policy SELECT "mb2 xem" (đang using(true)) bằng bản giới hạn theo khu vực.
drop policy if exists "mb2 xem" on public.mb2_pg_staff;
create policy "mb2 xem" on public.mb2_pg_staff for select to authenticated using (public.mb2_can_see_area(area));
drop policy if exists "mb2 xem" on public.mb2_trainers;
create policy "mb2 xem" on public.mb2_trainers for select to authenticated using (public.mb2_can_see_area(area));
drop policy if exists "mb2 xem" on public.mb2_ocs;
create policy "mb2 xem" on public.mb2_ocs for select to authenticated using (public.mb2_can_see_area(area));
drop policy if exists "mb2 xem" on public.mb2_ocs_progress;
create policy "mb2 xem" on public.mb2_ocs_progress for select to authenticated using (public.mb2_can_see_area(area));
drop policy if exists "mb2 xem" on public.mb2_hr_monthly;
create policy "mb2 xem" on public.mb2_hr_monthly for select to authenticated using (public.mb2_can_see_area(area));
drop policy if exists "mb2 xem" on public.mb2_media_area;
create policy "mb2 xem" on public.mb2_media_area for select to authenticated using (public.mb2_can_see_area(area));
drop policy if exists "mb2 xem" on public.mb2_media_staff;
create policy "mb2 xem" on public.mb2_media_staff for select to authenticated using (public.mb2_can_see_area(area));
drop policy if exists "mb2 xem" on public.mb2_kpi_coaching;
create policy "mb2 xem" on public.mb2_kpi_coaching for select to authenticated using (public.mb2_can_see_area(area));
drop policy if exists "mb2 xem" on public.mb2_market_summary;
create policy "mb2 xem" on public.mb2_market_summary for select to authenticated using (public.mb2_can_see_scope(scope));

-- Các bảng còn lại không có cột khu vực (mb2_ocs_tabs, mb2_media_programs, mb2_kpi_target,
-- mb2_test_online, mb2_sync_log, mb2_admins) = số cấp MB2/chiến dịch, trainer vẫn đọc (rollup vùng).

-- Bổ sung 22/12: khoá nốt 2 bảng còn rò theo khu vực.
-- mb2_ocs_tabs: JSON 7 tab cả MB2 (có bảng con theo khu vực) -> KHÔNG có cột area để lọc,
--   nên chặn hẳn trainer (giao diện trainer không dùng khối này, chỉ hiện tóm tắt khu vực).
-- mb2_kpi_target: có cột trainer (theo người) -> lọc theo khu vực của trainer đó.
create or replace function public.mb2_can_see_trainer(tname text) returns boolean
language sql stable security definer set search_path=public as $$
  select case when public.mb2_trainer_area() is null then true
    else exists(select 1 from public.mb2_trainers t where t.name=tname and public.mb2_can_see_area(t.area))
  end
$$;
grant execute on function public.mb2_can_see_trainer(text) to authenticated;

drop policy if exists "mb2 xem" on public.mb2_ocs_tabs;
create policy "mb2 xem" on public.mb2_ocs_tabs for select to authenticated using (public.mb2_trainer_area() is null);

drop policy if exists "mb2 xem" on public.mb2_kpi_target;
create policy "mb2 xem" on public.mb2_kpi_target for select to authenticated using (public.mb2_can_see_trainer(trainer));

-- Để MB2-wide (không có cột khu vực/người): mb2_media_programs (metadata chiến dịch),
-- mb2_test_online (tổng theo chủ đề), mb2_sync_log (log đồng bộ), mb2_admins (email admin).
