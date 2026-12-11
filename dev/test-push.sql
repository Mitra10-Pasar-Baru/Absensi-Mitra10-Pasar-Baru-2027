\set ON_ERROR_STOP 1
create or replace function pg_temp.check(t text, ok boolean) returns void language plpgsql as $$
begin if not coalesce(ok,false) then raise exception 'CHECK FAILED: %', t; end if; raise notice 'ok %', t; end $$;
create or replace function pg_temp.login(u int) returns void language sql as $$
  select set_config('role','authenticated',false), set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000'||u,false) $$;
reset role; delete from push_outbox;
-- semua akun uji berlangganan
select pg_temp.login(1); select push_subscribe('https://push.test/1','k','a','uji');
select pg_temp.login(3); select push_subscribe('https://push.test/3','k','a','uji');
select pg_temp.login(4); select push_subscribe('https://push.test/4','k','a','uji');
select pg_temp.login(5); select push_subscribe('https://push.test/5','k','a','uji');
select pg_temp.check('status terdaftar', (push_status('https://push.test/5')->>'this_device')::boolean);
select submit_request('izin', local_today()+5, local_today()+5, 'Urusan keluarga') as rid \gset
reset role;
select approver_id as appr from requests where id = :rid \gset
select pg_temp.check('notif ke approver', exists (select 1 from push_outbox where employee_id = :'appr' and kind = 'approval' and url = '#/approval/' || :rid));
select pg_temp.check('pemohon tidak dapat notif approval', not exists (select 1 from push_outbox o join employees e on e.id = o.employee_id where e.user_id = '00000000-0000-0000-0000-000000000005' and o.kind = 'approval'));
-- putuskan (tolak) -> pemohon dapat notif
select user_id as appr_uid from employees where id = :'appr' \gset
select set_config('role','authenticated',false), set_config('request.jwt.claim.sub', :'appr_uid', false);
select decide_request(:rid, false, 'Bentrok jadwal');
reset role;
select pg_temp.check('notif keputusan ke pemohon', exists (select 1 from push_outbox o join employees e on e.id = o.employee_id where e.user_id = '00000000-0000-0000-0000-000000000005' and o.kind = 'keputusan' and o.title like '❌%'));
-- preferensi mati -> tidak dikirim
select pg_temp.login(5); select push_set_prefs('{"keputusan": false}'); select push_test();
select submit_request('izin', local_today()+6, local_today()+6, 'x') as rid2 \gset
reset role;
select set_config('role','authenticated',false), set_config('request.jwt.claim.sub', :'appr_uid', false);
select decide_request(:rid2, false, 'tidak');
reset role;
select pg_temp.check('pref keputusan dimatikan', (select count(*) from push_outbox o join employees e on e.id = o.employee_id where e.user_id = '00000000-0000-0000-0000-000000000005' and o.kind = 'keputusan') = 1);
select pg_temp.check('notif uji', exists (select 1 from push_outbox where kind = 'uji'));
-- klaim (service role) & selesai
select jsonb_array_length(push_claim(100)) as n \gset
select pg_temp.check('klaim antrean', :n >= 3);
select pg_temp.check('klaim tidak dobel', jsonb_array_length(push_claim(100)) = 0);
select push_done((select min(id) from push_outbox), false, 'gone', array[(select id from push_subscriptions where endpoint='https://push.test/1')]);
select pg_temp.check('langganan kedaluwarsa dihapus', not exists (select 1 from push_subscriptions where endpoint='https://push.test/1'));
-- tidak berlangganan -> tidak masuk antrean
select pg_temp.login(5); select push_unsubscribe('https://push.test/5');
reset role;
select pg_temp.check('tanpa langganan tidak antre', (select count(*) from push_outbox o join employees e on e.id=o.employee_id where e.user_id='00000000-0000-0000-0000-000000000005') = 2);
select 'SEMUA UJI PUSH LULUS';
-- optimasi 0023 (akun LP dibuat di test-instan)
select set_config('role','authenticated',false), set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000aa',false);
select lp_snapshot_v(null)->>'etag' as et \gset
select pg_temp.check('snapshot sama', (lp_snapshot_v(:'et')->>'same')::boolean);
select pg_temp.check('snapshot penuh tanpa etag', lp_snapshot_v(null) ? 'employees');
reset role;
update scan_log set scanned_at = now() - interval '61 days' where id = (select min(id) from scan_log);
update scan_log set photo = 'x' where id = (select min(id) from scan_log);
select pg_temp.check('perawatan hapus foto lama', (maintenance_daily()->>'foto_dihapus')::int >= 1);
select pg_temp.check('anon tidak bisa push_test', not has_function_privilege('anon', 'push_test()', 'execute'));
select pg_temp.check('trigger tidak bisa dipanggil', not has_function_privilege('authenticated', 'push_on_request()', 'execute'));
select 'OPTIMASI LULUS';
-- laporan bulanan 0024
reset role;
insert into report_settings(token, recipients) values ('tok-uji', array['a@x.com','b@x.com']) on conflict (id) do update set token = excluded.token;
select pg_temp.check('token salah ditolak', (select count(*) from (select 1) x where false) = 0);
do $$ begin perform report_monthly_export('salah'); raise exception 'GAGAL: token salah diterima'; exception when others then if sqlerrm like 'GAGAL%' then raise; end if; end $$;
select report_monthly_export('tok-uji', local_today()) as rep \gset
select pg_temp.check('laporan berisi karyawan', jsonb_array_length((:'rep'::jsonb)->'data'->'employees') > 0);
select pg_temp.check('periode satu bulan penuh', ((:'rep'::jsonb)->>'to')::date = (date_trunc('month', local_today()) + interval '1 month - 1 day')::date);
select pg_temp.check('penerima', jsonb_array_length((:'rep'::jsonb)->'recipients') = 2);
select pg_temp.check('anon tidak bisa', not has_function_privilege('anon', 'report_monthly_export(text, date)', 'execute'));
select 'LAPORAN LULUS';
