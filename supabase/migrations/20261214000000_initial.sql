begin;

create table public.profiles (
  id uuid primary key references auth.users on delete cascade,
  friend_code text not null unique default ('DG-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10))),
  display_name text not null default '貼心鬼使用者',
  created_at timestamptz not null default now()
);
create table public.user_preferences (
  user_id uuid primary key default auth.uid() references public.profiles on delete cascade,
  assistant_name text not null default 'DingDong' check (length(btrim(assistant_name)) between 1 and 40),
  theme text not null default 'cream' check (theme in ('cream','lavender','mint')),
  personality text not null default 'gentle' check (personality in ('playful','gentle','concise')),
  timezone text not null default 'Asia/Taipei' check (length(timezone) between 1 and 100),
  routine_json jsonb not null default '{}' check (jsonb_typeof(routine_json) = 'object' and length(routine_json::text) <= 4000),
  onboarded boolean not null default false
);
create table public.tasks (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references public.profiles on delete cascade,
  title text not null check (length(btrim(title)) between 1 and 120),
  description text not null default '' check (length(description) <= 2000),
  due_at timestamptz,
  priority text not null default 'normal' check (priority in ('low','normal','high')),
  status text not null default 'planned' check (status in ('planned','completed','cancelled','postponed')),
  estimated_minutes integer check (estimated_minutes between 0 and 100000),
  remaining_minutes integer check (remaining_minutes between 0 and 100000),
  created_at timestamptz not null default now()
);
create table public.events (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references public.profiles on delete cascade,
  title text not null check (length(btrim(title)) between 1 and 120),
  description text not null default '' check (length(description) <= 2000),
  start_at timestamptz not null,
  end_at timestamptz not null check (end_at > start_at),
  status text not null default 'planned' check (status in ('planned','cancelled')),
  created_at timestamptz not null default now()
);
create table public.friend_requests (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid not null references public.profiles on delete cascade,
  recipient_id uuid not null references public.profiles on delete cascade,
  status text not null default 'pending' check (status in ('pending','accepted','declined')),
  created_at timestamptz not null default now(),
  responded_at timestamptz,
  check (sender_id <> recipient_id)
);
create unique index friend_request_pair on public.friend_requests (least(sender_id,recipient_id),greatest(sender_id,recipient_id));
create index friend_requests_recipient on public.friend_requests (recipient_id);
create index friend_requests_sender on public.friend_requests (sender_id);
create table public.friendships (
  user_a_id uuid references public.profiles on delete cascade,
  user_b_id uuid references public.profiles on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_a_id,user_b_id),
  check (user_a_id < user_b_id)
);
create index friendships_user_b on public.friendships (user_b_id);
create table public.event_invitations (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events on delete cascade,
  sender_id uuid not null references public.profiles on delete cascade,
  recipient_id uuid not null references public.profiles on delete cascade,
  status text not null default 'pending' check (status in ('pending','accepted','declined','withdrawn','left','expired')),
  created_at timestamptz not null default now(),
  responded_at timestamptz,
  expires_at timestamptz not null,
  unique (event_id,recipient_id),
  check (sender_id <> recipient_id)
);
create index invitations_recipient on public.event_invitations (recipient_id,status);
create index invitations_sender on public.event_invitations (sender_id);
create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  recipient_id uuid not null references public.profiles on delete cascade,
  type text not null,
  entity_id uuid not null,
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index notifications_inbox on public.notifications (recipient_id,created_at desc);
create table public.activity_logs (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid not null references public.profiles on delete cascade,
  entity_type text not null,
  entity_id uuid not null,
  action text not null,
  occurred_at timestamptz not null default now(),
  details_json jsonb not null default '{}'
);
create index activity_actor on public.activity_logs (actor_id,occurred_at desc);
create index tasks_owner on public.tasks (owner_id,created_at);
create index events_owner on public.events (owner_id,start_at);

create schema if not exists private;
revoke all on schema private from public;
create function private.bootstrap() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles(id) values (new.id);
  insert into public.user_preferences(user_id) values (new.id);
  return new;
end $$;
create trigger dingdong_bootstrap after insert on auth.users for each row execute function private.bootstrap();
insert into public.profiles(id) select id from auth.users;
insert into public.user_preferences(user_id) select id from public.profiles;

alter table public.profiles enable row level security;
alter table public.user_preferences enable row level security;
alter table public.tasks enable row level security;
alter table public.events enable row level security;
alter table public.friend_requests enable row level security;
alter table public.friendships enable row level security;
alter table public.event_invitations enable row level security;
alter table public.notifications enable row level security;
alter table public.activity_logs enable row level security;

create policy own_profile on public.profiles for select to authenticated using (id = (select auth.uid()));
create policy own_preferences on public.user_preferences for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy own_tasks on public.tasks for all to authenticated using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
create policy invitation_parties on public.event_invitations for select to authenticated using ((select auth.uid()) in (sender_id,recipient_id));
create policy visible_events on public.events for select to authenticated using (
  owner_id = (select auth.uid()) or
  (status = 'planned' and exists (select 1 from public.event_invitations i where i.event_id = events.id and i.recipient_id = (select auth.uid()) and i.status = 'accepted'))
);
create policy insert_event on public.events for insert to authenticated with check (owner_id = (select auth.uid()));
create policy edit_event on public.events for update to authenticated using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
create policy delete_event on public.events for delete to authenticated using (owner_id = (select auth.uid()));
create policy request_parties on public.friend_requests for select to authenticated using ((select auth.uid()) in (sender_id,recipient_id));
create policy friends_only on public.friendships for select to authenticated using ((select auth.uid()) in (user_a_id,user_b_id));
create policy own_notifications on public.notifications for select to authenticated using (recipient_id = (select auth.uid()));
create policy read_notification on public.notifications for update to authenticated using (recipient_id = (select auth.uid())) with check (recipient_id = (select auth.uid()));
create policy own_audit on public.activity_logs for select to authenticated using (actor_id = (select auth.uid()));

revoke all on public.profiles, public.user_preferences, public.tasks, public.events, public.friend_requests, public.friendships, public.event_invitations, public.notifications, public.activity_logs from public, anon, authenticated;
grant select on public.profiles, public.user_preferences, public.tasks, public.events, public.friend_requests, public.friendships, public.event_invitations, public.notifications, public.activity_logs to authenticated;
grant update (assistant_name,theme,personality,timezone,routine_json,onboarded) on public.user_preferences to authenticated;
grant insert (id,title,description,due_at,priority,status,estimated_minutes,remaining_minutes), update (title,description,due_at,priority,status,estimated_minutes,remaining_minutes), delete on public.tasks to authenticated;
grant insert (id,title,description,start_at,end_at,status), update (title,description,start_at,end_at,status), delete on public.events to authenticated;
grant update (read_at) on public.notifications to authenticated;

-- A single transaction lock serializes calendar changes and invitation decisions.
create function private.calendar_lock() returns trigger language plpgsql set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(48231, 1);
  return null;
end $$;
create trigger calendar_lock before insert or update or delete on public.events for each statement execute function private.calendar_lock();

create function private.log_change() returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_before jsonb;
  v_after jsonb;
  v_action text := lower(tg_op);
begin
  if auth.uid() is null then return null; end if;
  if tg_op <> 'INSERT' then v_before := to_jsonb(old); end if;
  if tg_op <> 'DELETE' then v_after := to_jsonb(new); end if;
  if tg_op = 'UPDATE' and v_before = v_after then return null; end if;
  if tg_op = 'UPDATE' then
    v_action := case
      when v_before->>'status' <> v_after->>'status' and v_after->>'status' in ('completed','cancelled','postponed') then v_after->>'status'
      when v_before->'start_at' is distinct from v_after->'start_at' or v_before->'end_at' is distinct from v_after->'end_at' or v_before->'due_at' is distinct from v_after->'due_at' then 'rescheduled'
      else 'updated' end;
  end if;
  insert into public.activity_logs(actor_id,entity_type,entity_id,action,details_json)
  values (auth.uid(),tg_table_name,(coalesce(v_after,v_before)->>'id')::uuid,v_action,
    jsonb_build_object('before',v_before - 'description' - 'title','after',v_after - 'description' - 'title'));
  return null;
end $$;
create trigger log_tasks after insert or update or delete on public.tasks for each row execute function private.log_change();
create trigger log_events after insert or update or delete on public.events for each row execute function private.log_change();

create function private.event_change() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and old = new then return new; end if;
  insert into public.notifications(recipient_id,type,entity_id)
  select recipient_id, case when tg_op = 'DELETE' or new.status = 'cancelled' then 'event_cancelled' else 'event_updated' end,id
  from public.event_invitations where event_id = old.id and status in ('accepted','pending');
  if tg_op = 'UPDATE' then
    if new.status = 'cancelled' then
      update public.event_invitations set status='withdrawn',responded_at=now()
      where event_id=old.id and status in ('accepted','pending');
    elsif new.start_at <> old.start_at then
      update public.event_invitations set expires_at=least(new.start_at,created_at + interval '7 days')
      where event_id=old.id and status='pending' and expires_at > now();
    end if;
    return new;
  end if;
  return old;
end $$;
create trigger event_change before update or delete on public.events for each row execute function private.event_change();

create function private.viewer() returns uuid language plpgsql stable set search_path = '' as $$
begin
  if auth.uid() is null then raise sqlstate 'PT401' using message = '請先登入'; end if;
  return auth.uid();
end $$;

create function public.find_friend(p_code text) returns table(friend_code text,display_name text)
language sql stable security definer set search_path = '' as $$
  select p.friend_code,p.display_name from public.profiles p
  where p.friend_code=upper(trim(p_code)) and p.id<>private.viewer()
$$;
create function public.friend_list() returns table(id uuid,friend_code text,display_name text)
language sql stable security definer set search_path = '' as $$
  select p.id,p.friend_code,p.display_name from public.friendships f
  join public.profiles p on p.id = case when f.user_a_id=private.viewer() then f.user_b_id else f.user_a_id end
  where private.viewer() in (f.user_a_id,f.user_b_id)
  order by p.friend_code
$$;
create function public.friend_request_list() returns table(id uuid,friend_code text,direction text,status text,created_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select r.id,p.friend_code,case when r.sender_id=private.viewer() then 'outgoing' else 'incoming' end,r.status,r.created_at
  from public.friend_requests r join public.profiles p
    on p.id=case when r.sender_id=private.viewer() then r.recipient_id else r.sender_id end
  where private.viewer() in (r.sender_id,r.recipient_id) order by r.created_at desc
$$;
create function public.request_friend(p_code text) returns public.friend_requests
language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := private.viewer();
  v_target uuid;
  v_request public.friend_requests;
begin
  select id into v_target from public.profiles where friend_code=upper(trim(p_code)) and id<>v_me;
  if not found then raise sqlstate 'PT404' using message='找不到此好友 ID'; end if;
  perform pg_advisory_xact_lock(48231,2);
  select * into v_request from public.friend_requests
    where least(sender_id,recipient_id)=least(v_me,v_target) and greatest(sender_id,recipient_id)=greatest(v_me,v_target);
  if found then return v_request; end if;
  insert into public.friend_requests(sender_id,recipient_id) values(v_me,v_target) returning * into v_request;
  insert into public.notifications(recipient_id,type,entity_id) values (v_target,'friend_request',v_request.id);
  insert into public.activity_logs(actor_id,entity_type,entity_id,action) values (v_me,'friend_requests',v_request.id,'sent');
  return v_request;
end $$;
create function public.respond_friend(p_id uuid,p_accept boolean) returns public.friend_requests
language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := private.viewer();
  v_request public.friend_requests;
  v_status text := case when p_accept then 'accepted' else 'declined' end;
begin
  perform pg_advisory_xact_lock(48231,2);
  select * into v_request from public.friend_requests where id=p_id and recipient_id=v_me for update;
  if not found then raise sqlstate 'PT404' using message='找不到此好友申請'; end if;
  if v_request.status=v_status then return v_request; end if;
  if v_request.status<>'pending' then raise sqlstate 'PT409' using message='此申請已處理'; end if;
  update public.friend_requests set status=v_status,responded_at=now() where id=p_id returning * into v_request;
  if p_accept then
    insert into public.friendships(user_a_id,user_b_id)
    values (least(v_request.sender_id,v_me),greatest(v_request.sender_id,v_me)) on conflict do nothing;
  end if;
  insert into public.notifications(recipient_id,type,entity_id) values(v_request.sender_id,'friend_'||v_status,p_id);
  insert into public.activity_logs(actor_id,entity_type,entity_id,action) values(v_me,'friend_requests',p_id,v_status);
  return v_request;
end $$;

create function public.invite_to_event(p_event uuid,p_recipient uuid) returns public.event_invitations
language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := private.viewer();
  v_event public.events;
  v_invite public.event_invitations;
begin
  perform pg_advisory_xact_lock(48231,1);
  select * into v_event from public.events where id=p_event and owner_id=v_me;
  if not found then raise sqlstate 'PT404' using message='找不到可分享的行程'; end if;
  if not exists (select 1 from public.friendships where user_a_id=least(v_me,p_recipient) and user_b_id=greatest(v_me,p_recipient))
    then raise sqlstate 'PT403' using message='只能邀請已接受的好友'; end if;
  select * into v_invite from public.event_invitations where event_id=p_event and recipient_id=p_recipient;
  if found then return v_invite; end if;
  if v_event.status<>'planned' or v_event.start_at <= clock_timestamp()
    then raise sqlstate 'PT409' using message='只能分享尚未開始的有效行程'; end if;
  insert into public.event_invitations(event_id,sender_id,recipient_id,expires_at)
    values(p_event,v_me,p_recipient,least(v_event.start_at,now()+interval '7 days')) returning * into v_invite;
  insert into public.notifications(recipient_id,type,entity_id) values(p_recipient,'event_invitation',v_invite.id);
  insert into public.activity_logs(actor_id,entity_type,entity_id,action) values(v_me,'event_invitations',v_invite.id,'sent');
  return v_invite;
end $$;

create function private.conflicts(p_user uuid,p_event uuid,p_start timestamptz,p_end timestamptz) returns boolean
language sql stable set search_path = '' as $$
  select exists (
    select 1 from public.events e where e.id <> p_event and e.status='planned'
    and e.start_at < p_end and e.end_at > p_start
    and (e.owner_id=p_user or exists (
      select 1 from public.event_invitations i where i.event_id=e.id and i.recipient_id=p_user and i.status='accepted'
    ))
  )
$$;
create function public.invitation_list()
returns table(id uuid,event_id uuid,friend_code text,direction text,status text,title text,start_at timestamptz,end_at timestamptz,expires_at timestamptz,conflict boolean)
language sql stable security definer set search_path = '' as $$
  select i.id,e.id,p.friend_code,
    case when i.sender_id=private.viewer() then 'outgoing' else 'incoming' end,
    case when i.status='pending' and i.expires_at<=now() then 'expired' else i.status end,
    case when i.sender_id=private.viewer() or i.status='accepted' or (i.status='pending' and i.expires_at>now()) then e.title end,
    case when i.sender_id=private.viewer() or i.status='accepted' or (i.status='pending' and i.expires_at>now()) then e.start_at end,
    case when i.sender_id=private.viewer() or i.status='accepted' or (i.status='pending' and i.expires_at>now()) then e.end_at end,
    i.expires_at,
    case when i.recipient_id=private.viewer() and i.status='pending' and i.expires_at>now()
      then private.conflicts(private.viewer(),e.id,e.start_at,e.end_at) else false end
  from public.event_invitations i join public.events e on e.id=i.event_id
  join public.profiles p on p.id=case when i.sender_id=private.viewer() then i.recipient_id else i.sender_id end
  where private.viewer() in (i.sender_id,i.recipient_id) order by i.created_at desc
$$;

create function public.respond_invitation(p_id uuid,p_action text,p_allow_conflict boolean default false)
returns public.event_invitations language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := private.viewer();
  v_invite public.event_invitations;
  v_event public.events;
  v_status text;
  v_other uuid;
begin
  perform pg_advisory_xact_lock(48231,1);
  select * into v_invite from public.event_invitations where id=p_id and v_me in (sender_id,recipient_id) for update;
  if not found then raise sqlstate 'PT404' using message='找不到此行程邀請'; end if;
  if p_action='withdraw' and v_me=v_invite.sender_id then
    v_status := 'withdrawn';
    v_other := v_invite.recipient_id;
  elsif p_action in ('accept','decline','leave') and v_me=v_invite.recipient_id then
    v_status := case p_action when 'accept' then 'accepted' when 'decline' then 'declined' else 'left' end;
    v_other := v_invite.sender_id;
  else raise sqlstate 'PT403' using message='無權處理此邀請'; end if;
  if v_invite.status=v_status then return v_invite; end if;
  if (v_status in ('accepted','declined') and v_invite.status='pending' and v_invite.expires_at<=clock_timestamp())
    then raise sqlstate 'PT409' using message='此邀請已逾期'; end if;
  if not (
    (v_invite.status='pending' and v_status in ('accepted','declined','withdrawn'))
    or (v_invite.status='accepted' and v_status in ('left','withdrawn'))
  ) then raise sqlstate 'PT409' using message='此邀請已處理'; end if;
  if v_status='accepted' then
    select * into v_event from public.events where id=v_invite.event_id and status='planned' and start_at>clock_timestamp();
    if not found then raise sqlstate 'PT409' using message='原行程已取消或開始'; end if;
    if not coalesce(p_allow_conflict,false) and private.conflicts(v_me,v_event.id,v_event.start_at,v_event.end_at)
      then raise sqlstate 'PT409' using message='這段時間已有行程，請確認後再接受', detail='schedule_conflict'; end if;
  end if;
  update public.event_invitations set status=v_status,responded_at=now() where id=p_id returning * into v_invite;
  insert into public.notifications(recipient_id,type,entity_id) values(v_other,'event_'||v_status,p_id);
  insert into public.activity_logs(actor_id,entity_type,entity_id,action) values(v_me,'event_invitations',p_id,v_status);
  return v_invite;
end $$;

revoke all on function public.find_friend(text),public.friend_list(),public.friend_request_list(),public.request_friend(text),
  public.respond_friend(uuid,boolean),public.invite_to_event(uuid,uuid),public.invitation_list(),public.respond_invitation(uuid,text,boolean)
from public,anon,authenticated;
grant execute on function public.find_friend(text),public.friend_list(),public.friend_request_list(),public.request_friend(text),
  public.respond_friend(uuid,boolean),public.invite_to_event(uuid,uuid),public.invitation_list(),public.respond_invitation(uuid,text,boolean)
to authenticated;
commit;
