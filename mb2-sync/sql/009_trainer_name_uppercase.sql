-- 009: Chuẩn hóa tên Trainer về VIẾT HOA để gộp dữ liệu bị tách hoa/thường.
-- Nguyên nhân: cùng 1 trainer lưu 2 kiểu ('Thạch Ngọc Tuyên' vs 'THẠCH NGỌC TUYÊN')
-- => bảng "Phân bổ sao theo Trainer" nhóm thành 2 dòng. upper() xử lý đúng dấu tiếng Việt.

-- 1) Gộp dữ liệu hiện có
update public.mb2_pg_staff
  set trainer = upper(trainer), updated_at = now()
  where trainer is not null and trainer <> '' and trainer <> upper(trainer);

-- Nguồn dropdown gán Trainer (dashboard đọc mb2_trainers.name)
update public.mb2_trainers
  set name = upper(name)
  where name is not null and name <> upper(name);

-- 2) Giữ VIẾT HOA về sau: trigger tự upper() tên trainer khi ghi, kèm ràng buộc cũ
create or replace function public.mb2_pg_staff_trainer_guard()
returns trigger language plpgsql security definer
set search_path = public, extensions as $$
declare ta text;
begin
  if new.trainer is not null and new.trainer <> '' then
    new.trainer := upper(new.trainer);
  end if;
  if TG_OP = 'UPDATE' then
    ta := public.mb2_trainer_area();
    if ta is not null then
      if new.code is distinct from old.code
      or new.name is distinct from old.name
      or new.area is distinct from old.area
      or new.sale is distinct from old.sale
      or new.channel is distinct from old.channel
      or new.shop is distinct from old.shop
      or new.shop_size is distinct from old.shop_size
      or new.seniority is distinct from old.seniority
      or new.stars is distinct from old.stars
      or new.status is distinct from old.status then
        raise exception 'Trainer chi duoc gan Trainer, khong duoc sua cac cot khac cua PG';
      end if;
      if new.trainer is not null and not public.mb2_can_see_trainer(new.trainer) then
        raise exception 'Chi duoc gan PG cho Trainer trong khu vuc cua minh';
      end if;
    end if;
  end if;
  return new;
end $$;

drop trigger if exists mb2_pg_staff_trainer_guard on public.mb2_pg_staff;
create trigger mb2_pg_staff_trainer_guard
  before insert or update on public.mb2_pg_staff
  for each row execute function public.mb2_pg_staff_trainer_guard();
