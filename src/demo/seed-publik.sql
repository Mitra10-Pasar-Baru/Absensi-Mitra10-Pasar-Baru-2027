-- Simulasi PUBLIK (dipasang di situs Sales Center yang bisa dibuka siapa saja).
-- Hanya data karangan: tanpa nama/NIK karyawan asli. Jam shift sesuai toko.
update shifts set start_time='07:30', end_time='15:30' where code='P';
update shifts set start_time='14:00', end_time='22:00' where code='S';
update shifts set name='Midle', start_time='12:00', end_time='20:00' where code='M';
update employees set name='Bambang Kusuma' where nik='SM001';
