-- Hanya untuk pengujian lokal tanpa Supabase: meniru role & skema auth Supabase.
create role anon nologin;
create role authenticated nologin;
do $$ begin create role service_role nologin bypassrls; exception when duplicate_object then null; end $$;
create role authenticator login noinherit password 'dev';
grant anon, authenticated to authenticator;
create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;
create schema auth;
create table auth.users (
  id uuid primary key default gen_random_uuid(),
  email text unique,
  encrypted_password text,
  created_at timestamptz default now()
);
create or replace function auth.uid() returns uuid language sql stable as $$
  select nullif(coalesce(current_setting('request.jwt.claim.sub', true),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')), '')::uuid
$$;
grant usage on schema auth, extensions to anon, authenticated;
grant execute on function auth.uid() to anon, authenticated;
grant usage on schema public to anon, authenticated;
