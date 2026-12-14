\set ON_ERROR_STOP 1
create or replace function pg_temp.check(t text, ok boolean) returns void language plpgsql as $$
begin if not coalesce(ok,false) then raise exception 'CHECK FAILED: %', t; end if; raise notice 'ok %', t; end $$;
create or replace function pg_temp.login(u text) returns void language sql as $$
  select set_config('role','authenticated',false), set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000'||u,false) $$;
reset role;
select pg_temp.login('05');
select pg_temp.check('staff tidak boleh unggah', not promo_can_upload());
do $$ begin perform promo_add('2026-12','x',null,'2026-12/x.jpg','image/jpeg',10); raise exception 'LOLOS'; exception when others then if sqlerrm = 'LOLOS' then raise; end if; end $$;
reset role;
select id from employees where role in ('manager') limit 1 \gset
select user_id as mu from employees where id = :'id' \gset
select set_config('role','authenticated',false), set_config('request.jwt.claim.sub', :'mu', false);
select pg_temp.check('manager boleh', promo_can_upload());
select promo_add('2026-12','Promo uji','1–31 Des','2026-12/uji.jpg','image/jpeg',120) as pid \gset
select promo_add('2026-12','SKB','','2026-12/skb.pdf','application/pdf',300) as did \gset
select pg_temp.check('dokumen pdf', (select kind from promo_files where id = :did) = 'dokumen');
do $$ begin perform promo_add('2026-12','x',null,'2027-01/x.jpg','image/jpeg',10); raise exception 'LOLOS'; exception when others then if sqlerrm = 'LOLOS' then raise; end if; end $$;
select pg_temp.check('hapus', promo_delete(:pid) = '2026-12/uji.jpg');
set role anon;
select pg_temp.check('publik lihat 1 file', (select count(*) from promo_files) = 1);
reset role;
select user_id as tlcs from employees where role = 'team_leader' and user_id is not null limit 1 \gset
update employees set department = 'CS-PnD' where user_id = :'tlcs';
select set_config('role','authenticated',false), set_config('request.jwt.claim.sub', :'tlcs', false);
select pg_temp.check('TL CS-PnD boleh', promo_can_upload());
reset role;
select 'UJI PROMO LULUS';
