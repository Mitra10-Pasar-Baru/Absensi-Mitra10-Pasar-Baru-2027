-- Unggah file Monthly Promotion Booklet (Sales Center) oleh Manager, Store Manager & Team Leader CS-PnD.
-- File disimpan di Storage bucket publik "promo" (materi promo memang untuk publik); daftar file di tabel promo_files.
create table if not exists promo_files (
  id bigserial primary key,
  month text not null check (month ~ '^\d{4}-\d{2}$'),
  kind text not null check (kind in ('gambar', 'dokumen')),
  title text not null check (length(title) between 1 and 120),
  period text check (length(period) <= 60),
  path text not null unique,
  mime text not null,
  size_kb int,
  created_by uuid references employees(id),
  created_at timestamptz not null default now(),
  deleted_at timestamptz,
  deleted_by uuid references employees(id)
);
create index if not exists promo_files_month on promo_files (month) where deleted_at is null;
alter table promo_files enable row level security;
drop policy if exists promo_files_baca on promo_files;
create policy promo_files_baca on promo_files for select to anon, authenticated using (deleted_at is null);
revoke insert, update, delete on promo_files from anon, authenticated;
grant select on promo_files to anon, authenticated;

create or replace function promo_can_upload() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(my_role() in ('manager', 'store_manager'), false)
      or exists (select 1 from employees where id = my_emp_id() and active and role = 'team_leader' and department = 'CS-PnD')
$$;

create or replace function promo_add(p_month text, p_title text, p_period text, p_path text, p_mime text, p_size_kb int)
returns bigint language plpgsql security definer set search_path = public as $$
declare v_id bigint;
begin
  if not promo_can_upload() then raise exception 'Unggah promo hanya untuk Manager, Store Manager, dan Team Leader CS-PnD'; end if;
  if p_path !~ ('^' || p_month || '/') then raise exception 'Lokasi file tidak sesuai bulan'; end if;
  if p_mime not in ('image/jpeg', 'image/png', 'image/webp', 'application/pdf') then raise exception 'Jenis file tidak didukung'; end if;
  insert into promo_files (month, kind, title, period, path, mime, size_kb, created_by)
  values (p_month, case when p_mime = 'application/pdf' then 'dokumen' else 'gambar' end, trim(p_title), nullif(trim(coalesce(p_period, '')), ''),
          p_path, p_mime, p_size_kb, my_emp_id())
  returning id into v_id;
  perform audit('Unggah file promo', jsonb_build_object('bulan', p_month, 'judul', p_title, 'file', p_path));
  return v_id;
end $$;

create or replace function promo_delete(p_id bigint) returns text
language plpgsql security definer set search_path = public as $$
declare v promo_files;
begin
  if not promo_can_upload() then raise exception 'Hapus promo hanya untuk Manager, Store Manager, dan Team Leader CS-PnD'; end if;
  update promo_files set deleted_at = now(), deleted_by = my_emp_id() where id = p_id and deleted_at is null returning * into v;
  if v.id is null then raise exception 'File tidak ditemukan'; end if;
  perform audit('Hapus file promo', jsonb_build_object('bulan', v.month, 'judul', v.title, 'file', v.path));
  return v.path;
end $$;

revoke execute on function promo_can_upload(), promo_add(text, text, text, text, text, int), promo_delete(bigint) from public, anon;
grant execute on function promo_can_upload(), promo_add(text, text, text, text, text, int), promo_delete(bigint) to authenticated;

-- Storage: baca publik, tulis/hapus hanya yang lolos promo_can_upload() (dicek di database, bukan hanya di tampilan).
do $$ begin
  if exists (select 1 from information_schema.tables where table_schema = 'storage' and table_name = 'buckets') then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('promo', 'promo', true, 15728640, array['image/jpeg', 'image/png', 'image/webp', 'application/pdf'])
    on conflict (id) do update set public = true, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
    execute 'drop policy if exists promo_unggah on storage.objects';
    execute 'create policy promo_unggah on storage.objects for insert to authenticated with check (bucket_id = ''promo'' and public.promo_can_upload())';
    execute 'drop policy if exists promo_baca on storage.objects';
    execute 'create policy promo_baca on storage.objects for select to authenticated using (bucket_id = ''promo'')';
    execute 'drop policy if exists promo_hapus on storage.objects';
    execute 'create policy promo_hapus on storage.objects for delete to authenticated using (bucket_id = ''promo'' and public.promo_can_upload())';
  end if;
end $$;
