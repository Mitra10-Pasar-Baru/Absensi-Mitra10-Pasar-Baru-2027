#!/usr/bin/env python3
"""Buat SATU file SQL untuk memasang database Absensi di Supabase (produksi).

Pemakaian:
  python3 dev/impor-produksi.py form-data-awal-dicek.xlsx keluaran.sql

Isi keluaran: semua migrasi (supabase/migrations/*.sql, berurutan) + data toko dari form
(shift, pengaturan, karyawan & atasannya, jadwal asli bila ada). Belum ada akun login:
hanya Store Manager yang langsung diberi kode aktivasi (tampil di hasil Run); kode untuk
karyawan lain dibuat dari menu Karyawan di aplikasi.

File keluaran berisi data karyawan asli: JANGAN disimpan di git atau di situs publik.
Cukup ditempel ke Supabase > SQL Editor > Run.
"""
import datetime as dt
import glob
import os
import sys

import openpyxl

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
demo = __import__('demo-dari-form')  # pakai ulang konstanta & pembaca yang sama dengan simulasi
q, ROLE, LEVEL, SETTING = demo.q, demo.ROLE, demo.LEVEL, demo.SETTING


def main(path, out):
    root = os.path.dirname(HERE)
    migs = sorted(glob.glob(os.path.join(root, 'supabase/migrations/*.sql')))
    sql = ['-- DIBUAT OTOMATIS oleh dev/impor-produksi.py. Berisi data karyawan asli: jangan dibagikan.',
           '-- Tempel seluruh isi file ini di Supabase > SQL Editor > New query, lalu Run (sekali saja, di project kosong).']
    for m in migs:
        sql += [f'\n-- ===== {os.path.basename(m)} =====', open(m).read()]
    sql.append('\n-- ===== DATA TOKO =====')
    wb = openpyxl.load_workbook(path, data_only=True)

    for r in wb['Shift'].iter_rows(min_row=6, values_only=True):
        code, name, start, end, work = (list(r) + [None] * 5)[:5]
        if not code: continue
        t = lambda x: q(x.strftime('%H:%M')) if isinstance(x, dt.time) else 'null'
        sql.append(f"insert into shifts(code, name, start_time, end_time, is_work) values ({q(code)}, {q(name)}, {t(start)}, {t(end)}, {str(work == 'Ya').lower()}) "
                   f"on conflict (code) do update set name = excluded.name, start_time = excluded.start_time, end_time = excluded.end_time, is_work = excluded.is_work;")
    for r in wb['Pengaturan'].iter_rows(min_row=6, values_only=True):
        if r[0] in SETTING and r[1] is not None:
            sql.append(f"update settings set value = {q(int(r[1]))} where key = {q(SETTING[r[0]])};")

    emps = []
    for r in wb['Karyawan'].iter_rows(min_row=6, values_only=True):
        if not r[0]: continue
        emps.append(dict(nik=str(r[0]).strip(), name=' '.join(str(r[1]).split()), role=ROLE[r[2]], dept=r[3],
                         sup=str(r[4]).strip() if r[4] else None, quota=r[6], active=(r[7] or 'Ya') == 'Ya',
                         zone=r[9], brand=r[10], cat=r[11]))
    if sum(e['role'] == 'store_manager' for e in emps) != 1:
        sys.exit('Harus ada tepat satu Store Manager di sheet Karyawan.')
    emps.sort(key=lambda e: -LEVEL[e['role']])
    sql.append('insert into employees(nik, name, role, department, zone, brand, category, leave_quota, active) values')
    sql.append(',\n'.join(f" ({q(e['nik'])}, {q(e['name'])}, '{e['role']}', {q(e['dept'])}, {q(e['zone'])}, {q(e['brand'])}, {q(e['cat'])}, {e['quota'] or 12}, {str(e['active']).lower()})" for e in emps) + ';')
    sql.append('update employees e set supervisor_id = s.id from (values ' +
               ', '.join(f"({q(e['nik'])}, {q(e['sup'])})" for e in emps if e['sup']) +
               ') x(nik, sup) join employees s on s.nik = x.sup where e.nik = x.nik;')

    j = wb['Jadwal']
    month = j['B3'].value
    month = month.date() if isinstance(month, dt.datetime) else month
    rows = []
    if month:
        ndays = ((month.replace(day=28) + dt.timedelta(days=4)).replace(day=1) - month).days
        active = {e['nik'] for e in emps if e['active']}
        for r in j.iter_rows(min_row=6, values_only=True):
            nik = str(r[0]).strip() if r[0] else None
            if nik not in active: continue
            for d, code in enumerate(r[2:2 + ndays]):
                if code: rows.append(f"({q(nik)}, '{month + dt.timedelta(days=d)}', {q(code)})")
    if rows:
        sql.append('insert into schedules(employee_id, work_date, shift_code) select e.id, x.d::date, x.c from (values\n' +
                   ',\n'.join(rows) + '\n) x(nik, d, c) join employees e on e.nik = x.nik;')

    sql.append("update employees set activation_code = random_code(8), activation_expires = now() + interval '7 days' where role = 'store_manager';")
    sql.append("insert into audit_log(actor, action, detail) values ('Sistem', 'Impor data awal toko', jsonb_build_object('karyawan', (select count(*) from employees)));")
    sql.append("select nik as \"NIK Store Manager\", name as nama, activation_code as \"KODE AKTIVASI\", (select count(*) from employees) as jumlah_karyawan "
               "from employees where role = 'store_manager';")
    os.makedirs(os.path.dirname(os.path.abspath(out)), exist_ok=True)
    open(out, 'w').write('\n'.join(sql) + '\n')
    print(f'{out}: {len(migs)} migrasi, {len(emps)} karyawan, {len(rows)} jadwal ({month})')


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
