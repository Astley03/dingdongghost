begin;

create table public.task_series (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references public.profiles on delete cascade,
  title text not null check (length(btrim(title)) between 1 and 120),
  anchor_local timestamp not null,
  timezone text not null,
  unit text not null check (unit in ('day','week','month','year')),
  every integer not null default 1 check (every between 1 and 365),
  active boolean not null default true,
  revision integer not null default 0,
  next_period integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id,owner_id)
);
alter table public.tasks add column series_id uuid, add column series_revision integer,
  add column series_period integer,
  add foreign key (series_id,owner_id) references public.task_series(id,owner_id) on delete set null (series_id),
  add unique (series_id,series_revision,series_period);
create index active_series on public.task_series(owner_id) where active;

create function private.series_guard() returns trigger language plpgsql set search_path = '' as $$
begin
  if not exists (select 1 from pg_catalog.pg_timezone_names where name = new.timezone) then
    raise sqlstate 'PT409' using message = '時區無效';
  end if;
  if tg_op = 'UPDATE' and (new.anchor_local,new.timezone,new.unit,new.every)
      is distinct from (old.anchor_local,old.timezone,old.unit,old.every) then
    new.revision := old.revision + 1;
    new.next_period := 0;
  end if;
  if tg_op = 'UPDATE' then new.updated_at := now(); end if;
  return new;
end $$;
create trigger series_guard before insert or update on public.task_series
for each row execute function private.series_guard();

create function private.supersede_series_tasks() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if old.revision <> new.revision then
    update public.tasks t set status='cancelled'
    where t.series_id=old.id and t.owner_id=old.owner_id and t.series_revision=old.revision and t.status='planned'
      and t.title=old.title and t.description='' and t.priority='normal'
      and t.estimated_minutes is null and t.remaining_minutes is null and t.due_at>now()
      and t.due_at=(old.anchor_local + t.series_period*old.every*case old.unit
        when 'day' then interval '1 day' when 'week' then interval '1 week'
        when 'month' then interval '1 month' else interval '1 year' end) at time zone old.timezone;
  end if;
  return new;
end $$;
create trigger series_lock before insert or update on public.task_series
for each statement execute function private.calendar_lock();
create trigger supersede_series_tasks after update of revision,active,anchor_local,timezone,unit,every on public.task_series
for each row execute function private.supersede_series_tasks();

create function private.generate_series_tasks(p_owner uuid, p_now timestamptz) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  rule public.task_series;
  period integer;
  due timestamptz;
  made integer := 0;
  inserted integer;
begin
  perform pg_advisory_xact_lock(48231,1);
  for rule in select * from public.task_series
    where active and (p_owner is null or owner_id = p_owner) order by id for update
  loop
    period := rule.next_period;
    for counter in 1..90 loop
      due := (rule.anchor_local + period * rule.every * case rule.unit
        when 'day' then interval '1 day' when 'week' then interval '1 week'
        when 'month' then interval '1 month' else interval '1 year' end) at time zone rule.timezone;
      exit when due > p_now + interval '2 days' and (period > rule.next_period or rule.next_period > 0);
      if due >= rule.created_at - interval '2 days' then
        insert into public.tasks(owner_id,title,due_at,series_id,series_revision,series_period)
        values (rule.owner_id,rule.title,due,rule.id,rule.revision,period)
        on conflict (series_id,series_revision,series_period) do nothing;
        get diagnostics inserted = row_count;
        made := made + inserted;
      end if;
      period := period + 1;
    end loop;
    if period <> rule.next_period then
      update public.task_series set next_period=period where id=rule.id;
    end if;
  end loop;
  return made;
end $$;

create function public.generate_my_series() returns integer language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise sqlstate 'PT401' using message = '請先登入'; end if;
  return private.generate_series_tasks(auth.uid(),now());
end $$;
revoke all on function public.generate_my_series() from public,anon,authenticated;
grant execute on function public.generate_my_series() to authenticated;

create function public.refresh_task_series(p_now timestamptz default now()) returns integer
language sql security definer set search_path = '' as $$ select private.generate_series_tasks(null,p_now) $$;
revoke all on function public.refresh_task_series(timestamptz) from public,anon,authenticated;
grant execute on function public.refresh_task_series(timestamptz) to service_role;
alter table public.task_series enable row level security;
create policy own_series on public.task_series for all to authenticated
using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
revoke all on public.task_series from public,anon,authenticated;
grant select on public.task_series to authenticated;
grant insert (id,title,anchor_local,timezone,unit,every,active),
  update (title,anchor_local,timezone,unit,every,active) on public.task_series to authenticated;

create function public.save_task_series(p_id uuid,p_create boolean,p_title text,p_anchor timestamp,p_zone text,
  p_unit text,p_every integer,p_active boolean) returns public.task_series
language plpgsql security definer set search_path='' as $$
declare
  me uuid := private.viewer();
  saved public.task_series;
begin
  if p_create then
    insert into public.task_series(id,owner_id,title,anchor_local,timezone,unit,every,active)
      values(p_id,me,p_title,p_anchor,p_zone,p_unit,p_every,p_active)
      on conflict (id) do nothing returning * into saved;
    if not found then
      select * into saved from public.task_series where id=p_id and owner_id=me;
      if not found or (saved.title,saved.anchor_local,saved.timezone,saved.unit,saved.every,saved.active)
        is distinct from (p_title,p_anchor,p_zone,p_unit,p_every,p_active) then
        raise sqlstate 'PT409' using message='此週期識別碼已使用';
      end if;
    end if;
  else
    update public.task_series set title=p_title,anchor_local=p_anchor,timezone=p_zone,unit=p_unit,every=p_every,active=p_active
      where id=p_id and owner_id=me returning * into saved;
    if not found then raise sqlstate 'PT404' using message='找不到這個週期'; end if;
  end if;
  perform private.generate_series_tasks(me,now());
  select * into saved from public.task_series where id=p_id and owner_id=me;
  return saved;
end $$;
revoke all on function public.save_task_series(uuid,boolean,text,timestamp,text,text,integer,boolean) from public,anon,authenticated;
grant execute on function public.save_task_series(uuid,boolean,text,timestamp,text,text,integer,boolean) to authenticated;

create table public.journal_entries (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references public.profiles on delete cascade,
  entry_date date not null,
  mood text check (mood in ('joyful','good','neutral','low','tired')),
  original_text text not null default '' check (length(original_text)<=10000),
  final_text text not null default '' check (length(final_text)<=10000),
  photo_paths text[] not null default '{}' check (cardinality(photo_paths)<=8 and array_position(photo_paths,null) is null),
  skipped boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (owner_id,entry_date),
  check ((skipped and mood is null and original_text='' and final_text='' and cardinality(photo_paths)=0)
    or (not skipped and (mood is not null or btrim(original_text)<>'' or btrim(final_text)<>'' or cardinality(photo_paths)>0)))
);
create function private.guard_journal() returns trigger language plpgsql set search_path = '' as $$
begin
  if exists (select 1 from unnest(new.photo_paths) as p(path)
    where p.path !~ ('^' || new.owner_id::text || '/[a-f0-9-]{36}\.(jpg|png|webp|heic|heif)$')) then
    raise sqlstate 'PT409' using message = '照片路徑無效';
  end if;
  new.updated_at := now();
  return new;
end $$;
create trigger guard_journal before insert or update on public.journal_entries
for each row execute function private.guard_journal();
alter table public.journal_entries enable row level security;
create policy own_journal on public.journal_entries for all to authenticated
using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
revoke all on public.journal_entries from public,anon,authenticated;
grant select,delete on public.journal_entries to authenticated;
grant insert (id,entry_date,mood,original_text,final_text,photo_paths,skipped),
  update (mood,original_text,final_text,photo_paths,skipped) on public.journal_entries to authenticated;

insert into storage.buckets (id,name,public,file_size_limit,allowed_mime_types)
values ('journal-photos','journal-photos',false,8388608,
  array['image/jpeg','image/png','image/webp','image/heic','image/heif'])
on conflict (id) do nothing;
do $$ begin
  if not exists (select 1 from storage.buckets where id='journal-photos' and public=false and file_size_limit<=8388608
    and allowed_mime_types <@ array['image/jpeg','image/png','image/webp','image/heic','image/heif']) then
    raise exception 'Existing journal-photos bucket has incompatible privacy or size settings';
  end if;
end $$;
create policy read_journal_photos on storage.objects for select to authenticated
using (bucket_id='journal-photos' and split_part(name,'/',1)=(select auth.uid())::text);
create policy insert_journal_photos on storage.objects for insert to authenticated
with check (bucket_id='journal-photos' and split_part(name,'/',1)=(select auth.uid())::text);
create policy delete_journal_photos on storage.objects for delete to authenticated
using (bucket_id='journal-photos' and split_part(name,'/',1)=(select auth.uid())::text);

create table public.annual_goals (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references public.profiles on delete cascade,
  target_year integer not null check (target_year between 1900 and 2300),
  title text not null check (length(btrim(title)) between 1 and 120),
  description text not null default '' check (length(description)<=2000),
  progress integer not null default 0 check (progress between 0 and 100),
  notes text not null default '' check (length(notes)<=2000),
  created_at timestamptz not null default now()
);
alter table public.annual_goals enable row level security;
create policy own_goals on public.annual_goals for all to authenticated
using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
revoke all on public.annual_goals from public,anon,authenticated;
grant select,delete on public.annual_goals to authenticated;
grant insert (id,target_year,title,description,progress,notes),
  update (target_year,title,description,progress,notes) on public.annual_goals to authenticated;
create trigger log_goals after insert or update or delete on public.annual_goals
for each row execute function private.log_change();
grant update (display_name) on public.profiles to authenticated;
create policy edit_profile on public.profiles for update to authenticated
using (id = (select auth.uid())) with check (id = (select auth.uid()));
alter table public.profiles add constraint display_name_length check (length(btrim(display_name)) between 1 and 60) not valid;
commit;
