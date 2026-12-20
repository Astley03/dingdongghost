import { readFile } from 'node:fs/promises'
import { readdir } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

const pg = new PGlite()
try {
  // Only the Auth schema surface is substituted. SQL, roles and RLS run in PostgreSQL.
  await pg.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create schema auth;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
    $$;
    grant usage on schema auth to authenticated,anon;
    create schema storage;
    create table storage.buckets (id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    create table storage.objects (id uuid primary key default gen_random_uuid(),bucket_id text,name text);
    alter table storage.objects enable row level security;
    grant usage on schema storage to authenticated;
    grant select,insert,delete on storage.objects to authenticated;
  `)
  const result = await pg.query('show server_version')
  console.log('PostgreSQL', result.rows[0].server_version)
  const migrations = await readdir(new URL('../migrations/', import.meta.url))
  for (const migration of migrations.filter(name => name.endsWith('.sql')).sort()) {
    await pg.exec(await readFile(new URL('../migrations/' + migration, import.meta.url), 'utf8'))
    console.log(migration + ' applied')
  }
  for (const scenarios of ['first_batch.sql','assistant.sql','life.sql']) {
    await pg.exec(await readFile(new URL('./' + scenarios, import.meta.url), 'utf8'))
    console.log(scenarios + ' passed')
  }
} catch (error) {
  console.error(error.message, error.where ?? '')
  process.exitCode = 1
} finally {
  await pg.close()
}

