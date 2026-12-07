#!/usr/bin/env python3
"""Buat data simulasi dari form data awal (Excel) yang diisi toko.

Pemakaian:
  python3 dev/demo-dari-form.py form-data-awal-dicek.xlsx [jadwal-manager.sql]

Hasil: src/demo/data/seed-toko.sql (tidak disimpan di git karena berisi data
karyawan asli). Bila file itu ada, `npm run build:demo` memakainya sebagai
pengganti data contoh. Semua akun memakai kata sandi simulasi `rahasia1`.
"""
import datetime as dt
import os
import sys

import openpyxl

ROLE = {'Staff': 'staff', 'Team Leader': 'team_leader', 'Manager': 'manager', 'HR': 'hr', 'Store Manager': 'store_manager'}
LEVEL = {'store_manager': 5, 'manager': 4, 'hr': 3, 'team_leader': 2, 'staff': 1}
SETTING = {  # label di sheet Pengaturan -> key di tabel settings
    'Toleransi telat': 'grace_minutes',
    'Scan ganda diabaikan dalam': 'duplicate_minutes',
    'Atasan dianggap berhalangan setelah': 'escalate_hours',
    'Masa berlaku QR pengajuan': 'request_qr_hours',
    'Foto scan disimpan selama': 'photo_days',
}
ROT = ['P', 'P', 'S', 'S', 'M', 'P', 'L']  # pola contoh untuk yang belum punya jadwal asli


def q(v):
    return 'null' if v is None or str(v).strip() == '' else "'" + str(v).strip().replace("'", "''") + "'"


def main(path, out='src/demo/data/seed-toko.sql'):
    wb = openpyxl.load_workbook(path, data_only=True)
    sql = ['-- DIBUAT OTOMATIS oleh dev/demo-dari-form.py dari ' + os.path.basename(path) + '. Jangan disunting manual.']

    # Shift
    for r in wb['Shift'].iter_rows(min_row=6, values_only=True):
        code, name, start, end, work = (list(r) + [None] * 5)[:5]
        if not code: continue
        t = lambda x: q(x.strftime('%H:%M')) if isinstance(x, dt.time) else 'null'
        sql.append(f"insert into shifts(code, name, start_time, end_time, is_work) values ({q(code)}, {q(name)}, {t(start)}, {t(end)}, {str(work == 'Ya').lower()}) "
                   f"on conflict (code) do update set name = excluded.name, start_time = excluded.start_time, end_time = excluded.end_time, is_work = excluded.is_work;")

    # Pengaturan
    for r in wb['Pengaturan'].iter_rows(min_row=6, values_only=True):
        if r[0] in SETTING and r[1] is not None:
            sql.append(f"update settings set value = {q(int(r[1]))} where key = {q(SETTING[r[0]])};")

    # Karyawan
    k = wb['Karyawan']
    emps = []
    for r in k.iter_rows(min_row=6, values_only=True):
        if not r[0]: continue
        emps.append(dict(nik=str(r[0]).strip(), name=' '.join(str(r[1]).split()), role=ROLE[r[2]], dept=r[3],
                         sup=str(r[4]).strip() if r[4] else None, quota=r[6], active=(r[7] or 'Ya') == 'Ya',
                         zone=r[9], brand=r[10], cat=r[11]))
    emps.sort(key=lambda e: -LEVEL[e['role']])
    sql.append('insert into employees(nik, name, role, department, zone, brand, category, leave_quota, active) values')
    sql.append(',\n'.join(f" ({q(e['nik'])}, {q(e['name'])}, '{e['role']}', {q(e['dept'])}, {q(e['zone'])}, {q(e['brand'])}, {q(e['cat'])}, {e['quota'] or 12}, {str(e['active']).lower()})" for e in emps) + ';')
    sql.append('update employees e set supervisor_id = s.id from (values ' +
               ', '.join(f"({q(e['nik'])}, {q(e['sup'])})" for e in emps if e['sup']) +
               ') x(nik, sup) join employees s on s.nik = x.sup where e.nik = x.nik;')
    # akun aplikasi untuk semua karyawan aktif (kata sandi simulasi)
    sql.append("insert into auth.users(email, encrypted_password) select lower(nik) || '@karyawan.mitra10pb.app', 'rahasia1' from employees where active;")
    sql.append("update employees e set user_id = u.id from auth.users u where u.email = lower(e.nik) || '@karyawan.mitra10pb.app';")

    # Tablet
    names = [r[0] for r in wb['Tablet'].iter_rows(min_row=6, values_only=True) if r[0]] or ['Tablet Pintu Karyawan']
    sql.append(f"insert into kiosk_devices(name, token_hash, last_seen) values ({q(names[0])}, encode(extensions.digest('DEMO-KIOSK', 'sha256'), 'hex'), now());")

    # Jadwal dari sheet Jadwal (bila ada), sisanya pola contoh
    j = wb['Jadwal']
    month = j['B3'].value
    month = month.date() if isinstance(month, dt.datetime) else month
    real = {}
    if month:
        for r in j.iter_rows(min_row=6, values_only=True):
            if r[0]:
                real[str(r[0]).strip()] = [c for c in r[2:33]]
    rows = []
    days = lambda m: ((m.replace(day=28) + dt.timedelta(days=4)).replace(day=1) - m).days
    today = dt.date.today()
    m0 = today.replace(day=1)
    m1 = (m0 + dt.timedelta(days=32)).replace(day=1)
    for i, e in enumerate(x for x in emps if x['active']):
        for m in (m0, m1):
            for d in range(days(m)):
                date = m + dt.timedelta(days=d)
                code = None
                if month == m and e['nik'] in real:
                    code = real[e['nik']][d] if d < len(real[e['nik']]) else None
                elif e['nik'] in real:
                    continue  # orang dengan jadwal asli: bulan lain dibiarkan kosong
                else:
                    code = ROT[(d + i) % len(ROT)]
                if code: rows.append(f"({q(e['nik'])}, '{date}', {q(code)})")
    sql.append('insert into schedules(employee_id, work_date, shift_code) select e.id, x.d::date, x.c from (values\n' +
               ',\n'.join(rows) + '\n) x(nik, d, c) join employees e on e.nik = x.nik;')
    sql.append(f"insert into schedule_months(month, status, published_at) values ('{m0}', 'published', now());")
    os.makedirs(os.path.dirname(out), exist_ok=True)
    open(out, 'w').write('\n'.join(sql) + '\n')
    print(f'{out}: {len(emps)} karyawan, {len(rows)} jadwal, jadwal asli {len(real)} orang ({month})')


if __name__ == '__main__':
    main(sys.argv[1])
