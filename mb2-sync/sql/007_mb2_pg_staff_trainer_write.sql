-- 007: Cho phép trainer GÁN/SỬA PG trong khu vực của mình (mb2_pg_staff)
-- Trước đó chỉ admin (policy "mb2 admin ghi") được ghi. Yêu cầu: trainer cùng khu vực
-- có thể gán PG cho trainer trong khu vực. Chỉ mở UPDATE, giới hạn theo khu vực ở cả
-- USING (dòng được sửa) và WITH CHECK (dòng sau khi sửa) => không thể kéo PG sang/khỏi
-- khu vực khác. Dùng hàm mb2_trainer_area() + mb2_can_see_area() từ 005.
-- Dùng update().eq(code) ở dashboard (KHÔNG upsert) nên không cần policy INSERT.

drop policy if exists "mb2 trainer gan pg" on public.mb2_pg_staff;
create policy "mb2 trainer gan pg" on public.mb2_pg_staff
  for update to authenticated
  using (public.mb2_trainer_area() is not null and public.mb2_can_see_area(area))
  with check (public.mb2_trainer_area() is not null and public.mb2_can_see_area(area));
