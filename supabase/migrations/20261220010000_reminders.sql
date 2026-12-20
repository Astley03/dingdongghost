begin;

create table public.reminder_settings (
  owner_id uuid primary key default auth.uid() references public.profiles on delete cascade,
  kinds text[] not null default array['task_due','task_overdue','event_start','work_start','manual','social','daily','weekly','journal'],
  lead_minutes integer not null default 30 check (lead_minutes between 0 and 10080),
  quiet_start time,
  quiet_end time,
  daily_at time not null default '22:00',
  weekly_day integer not null default 0 check (weekly_day between 0 and 6),
  weekly_at time not null default '20:00',
  journal_at time not null default '21:30',
  check ((quiet_start is null) = (quiet_end is null)),
  check (quiet_start is distinct from quiet_end or quiet_start is null),
  check (kinds <@ array['task_due','task_overdue','event_start','work_start','manual','social','daily','weekly','journal'])
);
create table public.manual_reminders (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references public.profiles on delete cascade,
  title text not null check (length(btrim(title)) between 1 and 120),
  remind_at timestamptz not null,
  active boolean not null default true
);
insert into public.reminder_settings(owner_id)
select user_id from public.user_preferences where onboarded on conflict do nothing;
create function private.start_reminder_settings() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.onboarded and not old.onboarded then
    insert into public.reminder_settings(owner_id) values(new.user_id) on conflict do nothing;
  end if;
  return new;
end $$;
create trigger start_reminder_settings after update of onboarded on public.user_preferences
for each row execute function private.start_reminder_settings();
create index manual_reminders_due on public.manual_reminders(remind_at) where active;
create table public.push_devices (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references public.profiles on delete cascade,
  endpoint text not null unique check (length(endpoint) between 20 and 2048),
  p256dh text not null check (p256dh ~ '^[A-Za-z0-9_-]{87}$'),
  auth_secret text not null check (auth_secret ~ '^[A-Za-z0-9_-]{22}$'),
  label text not null check (length(btrim(label)) between 1 and 60),
  created_at timestamptz not null default now()
);
create index push_devices_owner on public.push_devices(owner_id);
create function private.limit_push_devices() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(new.owner_id::text,7614));
  if (select count(*) from public.push_devices where owner_id=new.owner_id)>=10 then
    raise sqlstate 'PT409' using message='最多可訂閱 10 台裝置，請先取消一台裝置';
  end if;
  return new;
end $$;
create trigger limit_push_devices before insert on public.push_devices
for each row execute function private.limit_push_devices();
create table public.reminder_jobs (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles on delete cascade,
  kind text not null,
  stable_key text not null,
  entity_id uuid,
  occurrence_at timestamptz,
  calendar_date date,
  ready_at timestamptz not null,
  title text not null,
  body text not null default '',
  notification_id uuid references public.notifications on delete set null,
  state text not null default 'pending' check (state in ('pending','sending','accepted','failed','no_device','cancelled','snoozed')),
  generation integer not null default 0,
  attempts integer not null default 0,
  lease uuid,
  lease_until timestamptz,
  last_error text,
  updated_at timestamptz not null default now(),
  unique (owner_id,kind,stable_key)
);
create index queued_jobs on public.reminder_jobs(ready_at) where state in ('pending','sending','snoozed');
create index reminder_inbox on public.reminder_jobs(owner_id,ready_at desc);
create table public.push_deliveries (
  job_id uuid references public.reminder_jobs on delete cascade,
  generation integer not null,
  device_id uuid not null,
  device_label text not null,
  accepted_at timestamptz,
  last_attempt_at timestamptz not null default now(),
  attempt_count integer not null default 1,
  status_code integer,
  primary key (job_id,generation,device_id)
);
alter table public.reminder_settings enable row level security;
alter table public.manual_reminders enable row level security;
alter table public.push_devices enable row level security;
alter table public.reminder_jobs enable row level security;
alter table public.push_deliveries enable row level security;
create policy own_reminder_settings on public.reminder_settings for all to authenticated
using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
create policy own_manual_reminders on public.manual_reminders for all to authenticated
using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
create policy own_push_devices on public.push_devices for all to authenticated
using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
create policy own_reminder_jobs on public.reminder_jobs for select to authenticated
using (owner_id = (select auth.uid()));
revoke all on public.reminder_settings,public.manual_reminders,public.push_devices,
  public.reminder_jobs,public.push_deliveries from public,anon,authenticated;
grant select on public.reminder_settings,public.manual_reminders,public.push_devices,public.reminder_jobs to authenticated;
grant insert,update on public.reminder_settings to authenticated;
grant insert (id,title,remind_at,active), update (title,remind_at,active), delete on public.manual_reminders to authenticated;
grant insert (endpoint,p256dh,auth_secret,label), update (label), delete on public.push_devices to authenticated;
grant select,update,delete on public.push_devices,public.reminder_jobs,public.push_deliveries to service_role;
grant insert on public.push_deliveries to service_role;

create function private.enabled_reminders() returns table (
  owner_id uuid, zone text, kinds text[], lead integer, quiet_start time, quiet_end time,
  daily_at time, weekly_day integer, weekly_at time, journal_at time
) language sql stable set search_path = '' as $$
  select p.user_id, coalesce(z.name,'Asia/Taipei'), s.kinds, s.lead_minutes, s.quiet_start,
    s.quiet_end, s.daily_at, s.weekly_day, s.weekly_at, s.journal_at
  from public.reminder_settings s join public.user_preferences p on p.user_id=s.owner_id
  left join pg_catalog.pg_timezone_names z on z.name=p.timezone
  where p.onboarded and cardinality(s.kinds)>0
$$;

create function private.quiet_until(p_at timestamptz,p_zone text,p_start time,p_end time)
returns timestamptz language sql stable set search_path = '' as $$
  select case
    when p_start is null or p_end is null then p_at
    when p_start < p_end and l::time >= p_start and l::time < p_end then (l::date + p_end) at time zone p_zone
    when p_start > p_end and l::time >= p_start then (l::date + 1 + p_end) at time zone p_zone
    when p_start > p_end and l::time < p_end then (l::date + p_end) at time zone p_zone
    else p_at end
  from (select p_at at time zone p_zone as l) local_time
$$;

create function private.summary_text(p_owner uuid,p_start timestamptz,p_end timestamptz,p_zone text)
returns text language sql stable set search_path = '' as $$
  with events as (
    select e.* from public.events e where e.status='planned' and e.start_at<p_end and e.end_at>p_start
      and (e.owner_id=p_owner or exists(select 1 from public.event_invitations i
        where i.event_id=e.id and i.recipient_id=p_owner and i.status='accepted'))
  ), tasks as (
    select * from public.tasks where owner_id=p_owner and status in ('planned','postponed')
      and due_at>=p_start and due_at<p_end
  ), prep as (
    select * from public.manual_reminders where owner_id=p_owner and active and remind_at>=p_start and remind_at<p_end
  ), workload as (
    select (b.start_at at time zone p_zone)::date as work_day,
      sum(extract(epoch from b.end_at-b.start_at)/60) as minutes
    from public.work_blocks b
    where b.owner_id=p_owner and b.status='planned' and b.start_at>=p_start and b.start_at<p_end
    group by 1
  ), display as (
    select start_at as at, title, '行程' as kind from events
    union all select due_at,title,'截止' from tasks
    union all select remind_at,title,'提醒' from prep
  )
  select format('%s 筆行程、%s 件到期待辦、%s 項已設定提醒。',
      (select count(*) from events),(select count(*) from tasks),(select count(*) from prep))
    || coalesce((select E'\n' || string_agg(format('%s %s %s',to_char(at at time zone p_zone,'MM/DD HH24:MI'),kind,title),E'\n' order by at)
      from (select * from display order by at,title limit 6) preview),'')
    || case when exists(select 1 from events a join events b on a.id<b.id and a.start_at<b.end_at and b.start_at<a.end_at)
      then E'\n有行程重疊，請確認安排。' else '' end
    || coalesce((select E'\n' || format('%s 的排定工作量為 %s 分鐘，請確認是否需要分散。',
        to_char(w.work_day,'MM/DD'),round(w.minutes))
      from workload w join public.user_preferences p on p.user_id=p_owner
      where w.minutes>case when p.routine_json->>'daily_minutes' ~ '^[0-9]{1,4}$'
        then (p.routine_json->>'daily_minutes')::integer else 240 end
      order by w.minutes desc,w.work_day limit 1),'')
$$;

create function public.enqueue_reminders(p_now timestamptz default now()) returns integer
language plpgsql security definer set search_path = '' as $$
declare inserted integer;
begin
  with settings as materialized (
    select s.*, (p_now at time zone zone)::date as today from private.enabled_reminders() s
  ), candidates(owner_id,kind,entity_id,calendar_date,occurrence_at,fire_at,title,body,notification_id) as (
    select s.owner_id,k.kind,t.id,null::date,t.due_at,k.fire_at,
      case k.kind when 'task_due' then '待辦即將到期' else '逾期未完成' end,t.title,null::uuid
    from settings s join public.tasks t on t.owner_id=s.owner_id and t.status in ('planned','postponed')
    cross join lateral (values ('task_due',t.due_at - make_interval(mins=>s.lead)),
      ('task_overdue',t.due_at + interval '1 minute')) k(kind,fire_at)
    where t.due_at is not null and (k.kind<>'task_due' or t.due_at>=p_now)
    union all
    select s.owner_id,'event_start',e.id,null,e.start_at,e.start_at-make_interval(mins=>s.lead),'行程即將開始',e.title,null
    from settings s join public.events e on e.status='planned' and e.start_at>=p_now
      and (e.owner_id=s.owner_id or exists(select 1 from public.event_invitations i where i.event_id=e.id
        and i.recipient_id=s.owner_id and i.status='accepted'))
    union all
    select s.owner_id,'work_start',b.id,null,b.start_at,b.start_at-make_interval(mins=>s.lead),'工作時段即將開始',t.title,null
    from settings s join public.work_blocks b on b.owner_id=s.owner_id and b.status='planned' and b.start_at>=p_now
    join public.tasks t on t.id=b.task_id and t.status in ('planned','postponed')
    union all
    select s.owner_id,'manual',m.id,null,m.remind_at,m.remind_at,m.title,'你設定的提醒時間到了。',null
    from settings s join public.manual_reminders m on m.owner_id=s.owner_id and m.active
    union all
    select s.owner_id,'social',n.entity_id,null,n.created_at,n.created_at,'好友或共享行程有更新','請開啟通知中心查看。',n.id
    from settings s join public.notifications n on n.recipient_id=s.owner_id and n.read_at is null
      and (n.type like 'event_%' or n.type like 'friend_%')
    union all
    select s.owner_id,k.kind,null,d.day,null,(d.day+k.at) at time zone s.zone,
      case k.kind when 'daily' then '明日安排' when 'weekly' then '下週安排' else '記錄今天的心情' end,
      case when k.kind='journal' then '今天過得如何？留下一點記錄吧。' else '' end,null
    from settings s cross join lateral (values(s.today),(s.today-1)) d(day)
    cross join lateral (values ('daily',s.daily_at),('weekly',s.weekly_at),('journal',s.journal_at)) k(kind,at)
    where (k.kind<>'weekly' or extract(dow from d.day)=s.weekly_day)
      and (k.kind<>'journal' or not exists (select 1 from public.journal_entries j where j.owner_id=s.owner_id and j.entry_date=d.day))
  )
  insert into public.reminder_jobs(owner_id,kind,stable_key,entity_id,calendar_date,occurrence_at,ready_at,title,body,notification_id)
  select c.owner_id,c.kind,coalesce(c.notification_id::text,c.entity_id::text || '/' || extract(epoch from c.occurrence_at)::text,c.calendar_date::text),
    c.entity_id,c.calendar_date,c.occurrence_at,c.fire_at,c.title,c.body,c.notification_id
  from candidates c join settings s on s.owner_id=c.owner_id
  where c.kind=any(s.kinds) and c.fire_at between p_now-interval '24 hours' and p_now
  on conflict (owner_id,kind,stable_key) do nothing;
  get diagnostics inserted = row_count;
  return inserted;
end $$;

create function public.claim_reminders(p_limit integer default 12) returns setof public.reminder_jobs
language plpgsql security definer set search_path = '' as $$
declare
  job public.reminder_jobs;
  setting record;
  deferred timestamptz;
  date_start date;
  date_end date;
  reference_time timestamptz := now();
begin
  for job in select * from public.reminder_jobs
    where ready_at<=reference_time and (state in ('pending','snoozed') or (state='sending' and lease_until<=reference_time))
    order by ready_at,id limit least(greatest(p_limit,1),50) for update skip locked
  loop
    select * into setting from private.enabled_reminders() s where s.owner_id=job.owner_id;
    if job.kind <> 'test' and (
      setting.owner_id is null or not job.kind=any(setting.kinds)
      or (job.kind in ('task_due','task_overdue') and not exists(select 1 from public.tasks t where t.id=job.entity_id
        and t.owner_id=job.owner_id and t.status in ('planned','postponed') and t.due_at=job.occurrence_at))
      or (job.kind='event_start' and not exists(select 1 from public.events e where e.id=job.entity_id
        and e.status='planned' and e.start_at=job.occurrence_at and (e.owner_id=job.owner_id or exists(
          select 1 from public.event_invitations i where i.event_id=e.id and i.recipient_id=job.owner_id and i.status='accepted'))))
      or (job.kind='work_start' and not exists(select 1 from public.work_blocks b join public.tasks t on t.id=b.task_id
        where b.id=job.entity_id and b.owner_id=job.owner_id and b.status='planned' and b.start_at=job.occurrence_at
          and t.status in ('planned','postponed')))
      or (job.kind='manual' and not exists(select 1 from public.manual_reminders m where m.id=job.entity_id
        and m.owner_id=job.owner_id and m.active and m.remind_at=job.occurrence_at))
      or (job.kind='journal' and exists(select 1 from public.journal_entries j
        where j.owner_id=job.owner_id and j.entry_date=job.calendar_date))
    ) then
      update public.reminder_jobs set state='cancelled',lease=null,lease_until=null,updated_at=reference_time where id=job.id;
      continue;
    end if;
    deferred := case when job.kind='test' then reference_time
      else private.quiet_until(reference_time,setting.zone,setting.quiet_start,setting.quiet_end) end;
    if deferred>reference_time then
      update public.reminder_jobs set ready_at=deferred,state='pending',lease=null,lease_until=null,updated_at=reference_time where id=job.id;
      continue;
    end if;
    if job.kind in ('daily','weekly') then
      date_start := case when job.kind='weekly' then job.calendar_date + (8 - extract(isodow from job.calendar_date)::integer)
        else job.calendar_date + 1 end;
      date_end := date_start + case when job.kind='weekly' then 7 else 1 end;
      job.body := private.summary_text(job.owner_id,date_start::timestamp at time zone setting.zone,
        date_end::timestamp at time zone setting.zone,setting.zone);
    end if;
    if job.notification_id is null then
      insert into public.notifications(recipient_id,type,entity_id)
      values(job.owner_id,'reminder',job.id) returning id into job.notification_id;
    end if;
    if job.attempts>=5 then
      update public.reminder_jobs set state='failed',lease=null,lease_until=null,last_error='retry_limit',updated_at=reference_time where id=job.id;
      continue;
    end if;
    update public.reminder_jobs set state='sending', attempts=attempts+1, lease=gen_random_uuid(),
      lease_until=reference_time+interval '20 minutes',body=job.body,notification_id=job.notification_id,
      updated_at=reference_time where id=job.id returning * into job;
    return next job;
  end loop;
end $$;

create function public.snooze_reminder(p_id uuid,p_minutes integer) returns public.reminder_jobs
language plpgsql security definer set search_path = '' as $$
declare j public.reminder_jobs;
begin
  if p_minutes is null or p_minutes not between 1 and 10080 then
    raise sqlstate 'PT409' using message = '請輸入 1 到 10080 分鐘';
  end if;
  update public.reminder_jobs set ready_at=now()+make_interval(mins=>p_minutes),state='snoozed',
    generation=generation+1,attempts=0,lease=null,lease_until=null,last_error=null,updated_at=now()
  where id=p_id and owner_id=auth.uid() and state not in ('sending','cancelled') returning * into j;
  if not found then raise sqlstate 'PT404' using message = '找不到可延後的提醒'; end if;
  if j.notification_id is not null then update public.notifications set read_at=null where id=j.notification_id; end if;
  return j;
end $$;

create function public.request_test_push() returns uuid
language plpgsql security definer set search_path = '' as $$
declare result uuid;
begin
  if auth.uid() is null then raise sqlstate 'PT401' using message = '請先登入'; end if;
  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text,7613));
  if not exists(select 1 from public.push_devices where owner_id=auth.uid()) then
    raise sqlstate 'PT409' using message = '請先新增接收推播的裝置';
  end if;
  if exists(select 1 from public.reminder_jobs where owner_id=auth.uid() and kind='test' and updated_at>now()-interval '1 minute') then
    raise sqlstate 'PT409' using message = '請隔一分鐘再發送測試通知';
  end if;
  insert into public.reminder_jobs(owner_id,kind,stable_key,ready_at,title,body)
  values(auth.uid(),'test',gen_random_uuid()::text,now(),'貼心鬼測試通知','你的裝置已收到測試。')
  returning id into result;
  return result;
end $$;

revoke all on function public.enqueue_reminders(timestamptz),public.claim_reminders(integer),
  public.snooze_reminder(uuid,integer),public.request_test_push() from public,anon,authenticated;
grant execute on function public.enqueue_reminders(timestamptz),public.claim_reminders(integer) to service_role;
grant execute on function public.snooze_reminder(uuid,integer),public.request_test_push() to authenticated;

commit;
