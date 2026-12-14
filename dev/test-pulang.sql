\set ON_ERROR_STOP 1
create or replace function pg_temp.check(t text, ok boolean) returns void language plpgsql as $$
begin if not coalesce(ok,false) then raise exception 'CHECK FAILED: %', t; end if; raise notice 'ok %', t; end $$;
create or replace function pg_temp.login(u text) returns void language sql as $$
  select set_config('role','authenticated',false), set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000'||u,false) $$;
create or replace function pg_temp.fails(q text, pat text) returns boolean language plpgsql as $$
begin execute q; return false; exception when others then return sqlerrm ilike '%'||pat||'%'; end $$;
reset role;
select id as budi, qr_token as budi_qr from employees where name = 'Budi Santoso' \gset
select id as sari from employees where name = 'Sari Wulandari' \gset
select qr_token as dewi_qr from employees where name = 'Dewi Lestari' \gset
-- shift uji: berakhir 10 menit lagi (dan satu lagi berakhir 3 jam lagi)
insert into shifts(code, name, start_time, end_time, is_work) values
  ('UJ', 'Uji', '00:01'::time, ((now() at time zone 'Asia/Jakarta') + interval '10 minutes')::time(0), true),
  ('UK', 'Uji2', '00:01'::time, ((now() at time zone 'Asia/Jakarta') + interval '3 hours')::time(0), true)
on conflict (code) do update set start_time = excluded.start_time, end_time = excluded.end_time;
delete from attendance where employee_id in (:'budi', :'sari') and work_date = local_today();
insert into schedules(employee_id, work_date, shift_code) values (:'budi', local_today(), 'UJ'), (:'sari', local_today(), 'UK')
on conflict (employee_id, work_date) do update set shift_code = excluded.shift_code;
insert into schedules(employee_id, work_date, shift_code) values (:'budi', local_today() + 1, 'S')
on conflict (employee_id, work_date) do update set shift_code = excluded.shift_code;
insert into attendance(employee_id, work_date, check_in) values (:'budi', local_today(), now() - interval '7 hours'), (:'sari', local_today(), now() - interval '4 hours');
delete from attendance where work_date = local_today() and employee_id = (select id from employees where name = 'Dewi Lestari');
insert into attendance(employee_id, work_date, check_in) select id, local_today(), now() - interval '1 hour' from employees where name = 'Dewi Lestari';
insert into door_exits(employee_id, work_date, kind, out_at) values (:'budi', local_today(), 'istirahat', now() - interval '20 minutes');

select pg_temp.login('04'); select push_subscribe('https://push.test/p4','k','a','uji');
select pg_temp.login('05');
select pg_temp.check('my_day: istirahat', (my_day()->'break'->>'minutes')::int = 60 and my_day()->'break'->>'due' is not null);
select pg_temp.check('my_day: besok Siang', my_day()->'besok'->>'code' = 'S');
select pg_temp.check('my_day: pulang wajib', my_day()->'pulang'->>'supervisor' = 'Dewi Lestari');
select pulang_request();
select pg_temp.check('status menunggu', my_day()->'pulang'->>'status' = 'pending');
select pg_temp.login('06');
select pg_temp.check('terlalu awal ditolak', pg_temp.fails($$select pulang_request()$$, 'bisa diminta mulai'));
select pg_temp.login('04');
select pg_temp.check('TL tidak bisa minta pulang', pg_temp.fails($$select pulang_request()$$, 'hanya untuk staff'));
select pg_temp.check('TL lihat 1', jsonb_array_length(pulang_pending()) = 1);
select (pulang_pending()->0->>'id')::bigint as pid \gset
select pg_temp.login('08');
select pg_temp.check('TL lain tidak lihat', jsonb_array_length(pulang_pending()) = 0);
reset role; select qr_token as rudi_qr from employees where name = 'Rudi Hartono' \gset
select pg_temp.login('08');
select pg_temp.check('TL lain dilewati', (pulang_decide(array[:pid]::bigint[], true, :'rudi_qr')->>'skipped')::int = 1);
select pg_temp.login('04');
select pg_temp.check('wajib scan', pg_temp.fails(format($$select pulang_decide(array[%s]::bigint[], true, null)$$, :pid), 'ID card'));
select pg_temp.check('disetujui', (pulang_decide(array[:pid]::bigint[], true, :'dewi_qr')->>'done')::int = 1);
select pg_temp.login('05');
select pg_temp.check('status disetujui', my_day()->'pulang'->>'status' = 'approved' and my_day()->'pulang'->>'decided_by' like 'Dewi%');
-- tablet: snapshot pa
select pg_temp.login('aa');
select pg_temp.check('snapshot pa budi true', (select (x->>'pa')::boolean from jsonb_array_elements(lp_snapshot()->'employees') x where x->>'id' = :'budi'));
select pg_temp.check('snapshot pa sari false', (select (x->>'pa')::boolean = false from jsonb_array_elements(lp_snapshot()->'employees') x where x->>'id' = :'sari'));
-- sari scan pulang tanpa approval
reset role;
select qr_token as sari_qr from employees where id = :'sari' \gset
select pg_temp.login('aa'); select lp_scan_at(:'sari_qr', 'absen', null, now() + interval '3 minutes', 'uji-pulang-2');
reset role;
select pg_temp.check('sari tanpa approval', (select status = 'tanpa' and out_unapproved from pulang_requests where employee_id = :'sari' and work_date = local_today()));
select pg_temp.check('TL dapat notif', exists (select 1 from push_outbox where title = 'Pulang tanpa approval'));
select pg_temp.login('aa'); select lp_scan_at(:'budi_qr', 'absen', null, now() + interval '3 minutes', 'uji-pulang-3');
reset role;
select pg_temp.check('budi pulang disetujui tidak ditandai', (select status = 'approved' and not out_unapproved and out_at is not null from pulang_requests where employee_id = :'budi' and work_date = local_today()));
select 'UJI PULANG LULUS';
select pg_temp.login('aa');
select pg_temp.check('snapshot ps/sup', (select x->>'sup' = 'Dewi Lestari' and x ? 'ps' from jsonb_array_elements(lp_snapshot()->'employees') x where x->>'id' = :'sari'));
select pg_temp.check('flags', jsonb_array_length(lp_pulang_flags()) >= 1);
select lp_pulang_ack((select x->>'nik' from jsonb_array_elements(lp_pulang_flags()) x limit 1));
select pg_temp.check('ack tersimpan', (select x->>'ack_at' is not null from jsonb_array_elements(lp_pulang_flags()) x limit 1));
reset role;
select 'UJI PINTU PULANG LULUS';
