-- 0015: Login "yatim" (dibuat saat aktivasi tetapi belum tersambung ke data karyawan, mis. aktivasi
-- terputus). Pemegang kode aktivasi yang sah boleh menghapusnya agar bisa aktivasi ulang dengan
-- kata sandi baru. Hanya login yang TIDAK terhubung ke karyawan mana pun yang dihapus.
-- hr_issue_activation juga ikut membersihkannya saat HR membuat kode baru.
create or replace function reset_orphan_login(p_nik text, p_code text) returns boolean
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  perform check_activation(p_nik, p_code);
  delete from auth.users u
   where split_part(lower(u.email), '@', 1) = lower(trim(p_nik))
     and not exists (select 1 from employees e where e.user_id = u.id);
  get diagnostics n = row_count;
  return n > 0;
end $$;
revoke all on function reset_orphan_login(text, text) from public;
grant execute on function reset_orphan_login(text, text) to anon, authenticated;

create or replace function hr_issue_activation(p_emp uuid) returns text
language plpgsql security definer set search_path = public as $$
declare v employees; v_code text := random_code(8);
begin
  if not is_admin() then raise exception 'Hanya HR atau Store Manager'; end if;
  select * into v from employees where id = p_emp for update;
  if not found then raise exception 'Karyawan tidak ditemukan'; end if;
  if v.role = 'store_manager' and my_role() <> 'store_manager' then raise exception 'Hanya Store Manager'; end if;
  if v.user_id is not null then
    if v.user_id = auth.uid() then raise exception 'Tidak bisa mereset akun sendiri saat sedang login'; end if;
    delete from auth.users where id = v.user_id;
  end if;
  delete from auth.users u
   where split_part(lower(u.email), '@', 1) = lower(trim(v.nik))
     and not exists (select 1 from employees e where e.user_id = u.id);
  update employees set user_id = null, activation_code = v_code, activation_expires = now() + interval '7 days' where id = p_emp;
  perform audit('Membuat kode aktivasi', jsonb_build_object('nik', v.nik, 'nama', v.name, 'reset_akun', v.user_id is not null));
  return v_code;
end $$;
