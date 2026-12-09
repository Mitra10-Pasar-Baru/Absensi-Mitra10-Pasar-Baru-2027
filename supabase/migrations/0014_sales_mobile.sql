-- 0014: Sales tanpa zona = "MOBILE" (permintaan Erik, 9 Des 2026).
-- Data zona karyawan Sales yang kosong diisi MOBILE, dan karyawan Sales baru tanpa zona
-- otomatis tampil sebagai "Sales · MOBILE".
update employees set zone = 'MOBILE' where department = 'Sales' and nullif(trim(zone), '') is null;
create or replace function bagian(p_dept text, p_zone text) returns text
language sql immutable as $$
  select case when p_dept = 'Sales' then 'Sales · ' || coalesce(nullif(trim(p_zone), ''), 'MOBILE') else p_dept end $$;
