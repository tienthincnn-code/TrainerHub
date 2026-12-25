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

-- 2) Hàm lọc JSON: admin (trainer_area null) giữ nguyên; trainer chỉ giữ phần tử
--    mọi mảng khu vực (key 'areas' hoặc kết thúc 'Areas', và products[].areas) khớp
--    khu vực của mình (mb2_can_see_area); bỏ khối so sánh miền (soSanhMien) với trainer.
create or replace function public.mb2_ocs_scope_data(d jsonb) returns jsonb
language plpgsql stable security definer set search_path=public,extensions as $$
declare k text; v jsonb; res jsonb; prods jsonb; p jsonb;
begin
  if public.mb2_trainer_area() is null then return d; end if;
  res := d - 'soSanhMien';
  for k in select jsonb_object_keys(res) loop
    if k = 'areas' or k ~ 'Areas$' then
      v := res->k;
      if jsonb_typeof(v) = 'array' then
        res := jsonb_set(res, array[k],
          coalesce((select jsonb_agg(e) from jsonb_array_elements(v) e
                    where public.mb2_can_see_area(coalesce(e->>'area', e->>'nhan',''))), '[]'::jsonb));
      end if;
    end if;
  end loop;
  if jsonb_typeof(res->'products') = 'array' then
    prods := '[]'::jsonb;
    for p in select jsonb_array_elements(res->'products') loop
      if jsonb_typeof(p->'areas') = 'array' then
        p := jsonb_set(p, '{areas}',
          coalesce((select jsonb_agg(e) from jsonb_array_elements(p->'areas') e
                    where public.mb2_can_see_area(coalesce(e->>'area', e->>'nhan',''))), '[]'::jsonb));
      end if;
      prods := prods || jsonb_build_array(p);
    end loop;
    res := jsonb_set(res, '{products}', prods);
  end if;
  return res;
end $$;
grant execute on function public.mb2_ocs_scope_data(jsonb) to authenticated;

-- 3) VIEW trả ĐỦ mọi tab nhưng data đã lọc theo khu vực. Dashboard đọc view này.
--    View mặc định security definer (PG15) -> đọc được bảng raw dù RLS chặn trainer,
--    rồi tự lọc JSON theo JWT của người gọi.
drop view if exists public.mb2_ocs_tabs_scoped;
create view public.mb2_ocs_tabs_scoped as
  select month, tab, public.mb2_ocs_scope_data(data) as data, updated_at
  from public.mb2_ocs_tabs;
grant select on public.mb2_ocs_tabs_scoped to authenticated;
