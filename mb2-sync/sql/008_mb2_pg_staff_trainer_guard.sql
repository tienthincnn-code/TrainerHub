-- 008: Khoá cột + giá trị cho trainer khi UPDATE mb2_pg_staff (RLS chỉ theo DÒNG,
-- không theo CỘT). Trigger BEFORE UPDATE: nếu người gọi là trainer (mb2_trainer_area()
-- không null) thì CHỈ cho đổi cột trainer (và updated_at), và trainer được gán phải
-- thuộc khu vực của mình (mb2_can_see_trainer). Admin (mb2_trainer_area() null) không bị
-- chặn ở trigger (RLS "mb2 admin ghi" vẫn kiểm soát). Đóng lỗ hổng: trainer gọi API đổi
-- shop/sale/status… hoặc gán trainer ngoài khu vực.

create or replace function public.mb2_pg_staff_trainer_guard()
returns trigger language plpgsql security definer
set search_path = public, extensions as $$
declare ta text;
begin
  ta := public.mb2_trainer_area();
  if ta is null then
    return new;               -- admin / không phải trainer: không chặn ở đây
  end if;
  if new.code       is distinct from old.code
  or new.name       is distinct from old.name
  or new.area       is distinct from old.area
  or new.sale       is distinct from old.sale
  or new.channel    is distinct from old.channel
  or new.shop       is distinct from old.shop
  or new.shop_size  is distinct from old.shop_size
  or new.seniority  is distinct from old.seniority
  or new.stars      is distinct from old.stars
  or new.status     is distinct from old.status then
    raise exception 'Trainer chỉ được gán Trainer, không được sửa các cột khác của PG';
  end if;
  if new.trainer is not null and not public.mb2_can_see_trainer(new.trainer) then
    raise exception 'Chỉ được gán PG cho Trainer trong khu vực của mình';
  end if;
  return new;
end $$;

drop trigger if exists mb2_pg_staff_trainer_guard on public.mb2_pg_staff;
create trigger mb2_pg_staff_trainer_guard
  before update on public.mb2_pg_staff
  for each row execute function public.mb2_pg_staff_trainer_guard();
