#!/bin/sh
# Pengujian lokal: buat ulang database "absensi" dari stub + migrasi.
P="psql -h /var/tmp/pg -p 54322 -U postgres -v ON_ERROR_STOP=1 -q"
$P -c 'drop database if exists absensi with (force)' >/dev/null
$P -c 'drop role if exists authenticator' -c 'drop role if exists anon' -c 'drop role if exists authenticated' -c 'drop role if exists service_role' 2>/dev/null
$P -c 'create database absensi' >/dev/null
$P -d absensi -f "$(dirname "$0")/supabase-stub.sql" || exit 1
for f in "$(dirname "$0")"/../supabase/migrations/*.sql; do $P -d absensi -f "$f" 2>&1 | grep -v NOTICE; done; true
