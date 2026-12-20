begin;

-- Conversation turns hold one optional proposal and its immutable execution result.
create table public.assistant_turns (
  id uuid primary key,
  owner_id uuid not null default auth.uid() references public.profiles on delete cascade,
  message text not null check (length(message) between 1 and 1500),
  reply text not null check (length(reply) between 1 and 5000),
  tools jsonb not null default '[]' check (jsonb_typeof(tools)='array' and length(tools::text)<=32000),
  proposal jsonb check (jsonb_typeof(proposal)='object' and length(proposal::text)<=32000),
  state text generated always as (
    case when outcome is null then case when proposal is null then 'answered' else 'pending' end
      else outcome->>'state' end
  ) stored,
  outcome jsonb,
  created_at timestamptz not null default now()
);
create index assistant_turns_owner on public.assistant_turns (owner_id,created_at desc,id desc);

alter table public.tasks add unique (id,owner_id);
create table public.work_blocks (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles on delete cascade,
  task_id uuid not null,
  start_at timestamptz not null,
  end_at timestamptz not null,
  status text not null default 'planned' check (status in ('planned','completed','cancelled')),
  worked_minutes integer not null default 0,
  created_at timestamptz not null default now(),
  foreign key (task_id,owner_id) references public.tasks (id,owner_id) on delete cascade,
  check (end_at > start_at and end_at-start_at <= interval '12 hours'),
  check ((status='completed' and worked_minutes between 1 and extract(epoch from (end_at-start_at))/60)
    or (status<>'completed' and worked_minutes=0))
);
create index work_blocks_owner on public.work_blocks(owner_id,start_at);
create index work_blocks_task on public.work_blocks(task_id,status);

alter table public.assistant_turns enable row level security;
alter table public.work_blocks enable row level security;
revoke all on public.assistant_turns, public.work_blocks from public,anon,authenticated;
grant select on public.assistant_turns, public.work_blocks to authenticated;
grant insert (id,message,reply,tools,proposal) on public.assistant_turns to authenticated;
create policy own_turns on public.assistant_turns for select to authenticated using (owner_id=(select auth.uid()));
create policy create_turn on public.assistant_turns for insert to authenticated with check (owner_id=(select auth.uid()));
create policy own_work_blocks on public.work_blocks for select to authenticated using (owner_id=(select auth.uid()));

-- Use the existing calendar transaction lock for mutable planning inputs.
create trigger planning_task_lock before insert or update or delete on public.tasks for each statement execute function private.calendar_lock();
create trigger planning_preference_lock before update on public.user_preferences for each statement execute function private.calendar_lock();
create trigger planning_block_log after insert or update or delete on public.work_blocks for each row execute function private.log_change();
create trigger assistant_turn_lock before insert on public.assistant_turns for each statement execute function private.calendar_lock();

create function private.release_task_blocks() returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.status in ('completed','cancelled') and new.status is distinct from old.status then
    update public.work_blocks set status='cancelled'
      where task_id=new.id and owner_id=new.owner_id and status='planned' and end_at>now();
  end if;
  return new;
end $$;
create trigger release_task_blocks after update of status on public.tasks for each row execute function private.release_task_blocks();

create or replace function private.conflicts(p_user uuid,p_event uuid,p_start timestamptz,p_end timestamptz)
returns boolean language sql stable set search_path='' as $$
  select exists (
    select 1 from public.events e where e.id is distinct from p_event and e.status='planned'
    and e.start_at<p_end and e.end_at>p_start and (e.owner_id=p_user or exists (
      select 1 from public.event_invitations i where i.event_id=e.id and i.recipient_id=p_user and i.status='accepted'
    ))
  ) or exists (
    select 1 from public.work_blocks b where b.owner_id=p_user and b.status='planned'
    and b.id is distinct from p_event and b.start_at<p_end and b.end_at>p_start
  )
$$;

create function public.resolve_assistant_turn(p_id uuid,p_confirm boolean)
returns public.assistant_turns language plpgsql security definer set search_path='' as $$
declare
  me uuid := private.viewer();
  turn public.assistant_turns;
  proposal jsonb;
  kind text;
  item uuid;
  current_task public.tasks;
  new_task public.tasks;
  current_event public.events;
  new_event public.events;
  current_block public.work_blocks;
  prefs public.user_preferences;
  slot record;
  replacement uuid[];
  actual uuid[];
  slots uuid[] := '{}';
  minutes integer := 0;
  available_minutes integer;
  result jsonb;
  snapshot jsonb;
  actual_snapshot jsonb;
  movement public.work_blocks;
begin
  if p_confirm is null then raise sqlstate 'PT403' using message='請明確確認或取消'; end if;
  perform pg_advisory_xact_lock(48231,1);
  select * into turn from public.assistant_turns where id=p_id and owner_id=me for update;
  if not found then raise sqlstate 'PT404' using message='找不到此建議'; end if;
  if turn.outcome is not null then return turn; end if;
  if turn.proposal is null then raise sqlstate 'PT409' using message='此訊息沒有可以套用的建議'; end if;
  if not p_confirm then
    result := jsonb_build_object('state','cancelled');
  else
    if turn.created_at < clock_timestamp()-interval '24 hours' then
      raise sqlstate 'PT409' using message='建議已過期，請重新產生';
    end if;
    proposal := turn.proposal;
    kind := proposal->>'kind';
    item := (proposal->>'target_id')::uuid;
    if kind in ('task_edit','plan') then
      select * into current_task from public.tasks where id=item and owner_id=me;
      if not found or current_task is distinct from jsonb_populate_record(null::public.tasks,proposal->'before') then
        raise sqlstate 'PT409' using message='待辦已變動，請重新取得建議';
      end if;
    end if;
    if kind='event_edit' then
      select * into current_event from public.events where id=item and owner_id=me;
      if not found or current_event is distinct from jsonb_populate_record(null::public.events,proposal->'before') then
        raise sqlstate 'PT409' using message='行程已變動，請重新取得建議';
      end if;
    end if;
    if kind in ('plan','block_move') then
      select * into prefs from public.user_preferences where user_id=me;
      if prefs.timezone is distinct from proposal->>'timezone' or prefs.routine_json is distinct from proposal->'routine' then
        raise sqlstate 'PT409' using message='排程偏好已變動，請重新產生建議';
      end if;
      select coalesce(jsonb_agg(to_jsonb(s) order by s.id),'[]'::jsonb) into snapshot
        from jsonb_to_recordset(proposal->'block_snapshot') as s(id uuid,start_at timestamptz,end_at timestamptz,status text);
      select coalesce(jsonb_agg(to_jsonb(s) order by s.id),'[]'::jsonb) into actual_snapshot
        from (select id,start_at,end_at,status from public.work_blocks where owner_id=me and status<>'cancelled'
          and start_at<(proposal->>'snapshot_end')::timestamptz and end_at>(proposal->>'snapshot_start')::timestamptz) s;
      if actual_snapshot is distinct from snapshot then
        raise sqlstate 'PT409' using message='工作時段已變動，請重新產生建議', detail='schedule_conflict';
      end if;
    end if;
    if kind in ('task_create','task_edit') then
      new_task := jsonb_populate_record(null::public.tasks,proposal->'values');
      if kind='task_create' then
        insert into public.tasks(owner_id,title,description,due_at,priority,status,estimated_minutes,remaining_minutes)
          values(me,new_task.title,new_task.description,new_task.due_at,new_task.priority,new_task.status,new_task.estimated_minutes,new_task.remaining_minutes)
          returning id into item;
      else
        update public.tasks set title=new_task.title,description=new_task.description,due_at=new_task.due_at,
          priority=new_task.priority,status=new_task.status,estimated_minutes=new_task.estimated_minutes,remaining_minutes=new_task.remaining_minutes
          where id=item and owner_id=me;
      end if;
    elsif kind in ('event_create','event_edit') then
      new_event := jsonb_populate_record(null::public.events,proposal->'values');
      if new_event.status='planned' and
        (kind='event_create' or current_event.status is distinct from new_event.status
          or current_event.start_at is distinct from new_event.start_at or current_event.end_at is distinct from new_event.end_at)
        and private.conflicts(me,case when kind='event_edit' then item end,new_event.start_at,new_event.end_at) then
        raise sqlstate 'PT409' using message='時段已有其他安排，請重新提出建議', detail='schedule_conflict';
      end if;
      if kind='event_create' then
        insert into public.events(owner_id,title,description,start_at,end_at,status)
          values(me,new_event.title,new_event.description,new_event.start_at,new_event.end_at,new_event.status) returning id into item;
      else
        update public.events set title=new_event.title,description=new_event.description,start_at=new_event.start_at,
          end_at=new_event.end_at,status=new_event.status where id=item and owner_id=me;
      end if;
    elsif kind='plan' then
      if current_task.status not in ('planned','postponed') or current_task.due_at is null
        or jsonb_array_length(proposal->'blocks') not between 1 and 160 then
        raise sqlstate 'PT409' using message='此待辦目前無法安排工作時段';
      end if;
      select array_agg(block_id::uuid order by block_id::uuid) into replacement
        from jsonb_array_elements_text(proposal->'replace_ids') as ids(block_id);
      if coalesce((proposal->>'replace')::boolean,false) then
        select array_agg(id order by id) into actual from public.work_blocks where task_id=item and owner_id=me
          and status='planned' and start_at>clock_timestamp();
        if actual is distinct from replacement then
          raise sqlstate 'PT409' using message='原工作時段已有變更，請重新產生建議';
        end if;
      elsif replacement is not null then
        raise sqlstate 'PT409' using message='工作時段確認資料有誤';
      end if;
      if replacement is not null then
        update public.work_blocks set status='cancelled' where owner_id=me and task_id=item and id=any(replacement);
      end if;
      available_minutes := coalesce((proposal->>'remaining_minutes')::integer,current_task.remaining_minutes,current_task.estimated_minutes);
      available_minutes := available_minutes - coalesce((
        select ceil(sum(extract(epoch from (end_at-start_at))/60))::integer from public.work_blocks
        where owner_id=me and task_id=item and status='planned' and end_at>clock_timestamp() and end_at<=current_task.due_at
      ),0);
      for slot in select * from jsonb_to_recordset(proposal->'blocks') as x(start_at timestamptz,end_at timestamptz) loop
        if slot.start_at is null or slot.end_at is null or slot.start_at<clock_timestamp() or slot.end_at<=slot.start_at
          or slot.end_at>current_task.due_at or private.conflicts(me,null,slot.start_at,slot.end_at) then
          raise sqlstate 'PT409' using message='行程或時間已變動，請重新產生排程', detail='schedule_conflict';
        end if;
        minutes := minutes + ceil(extract(epoch from (slot.end_at-slot.start_at))/60)::integer;
        insert into public.work_blocks(owner_id,task_id,start_at,end_at)
          values(me,item,slot.start_at,slot.end_at) returning id into current_block.id;
        slots := array_append(slots,current_block.id);
      end loop;
      if available_minutes is null or minutes > available_minutes then
        raise sqlstate 'PT409' using message='工作時段超過待辦剩餘工時，請重新產生排程';
      end if;
      if proposal ? 'estimated_minutes' then
        update public.tasks set estimated_minutes=(proposal->>'estimated_minutes')::integer,
          remaining_minutes=(proposal->>'remaining_minutes')::integer where owner_id=me and id=item;
      end if;
    elsif kind in ('block_cancel','block_move','block_complete') then
      select * into current_block from public.work_blocks where id=item and owner_id=me;
      if not found or current_block.status <> 'planned'
        or current_block is distinct from jsonb_populate_record(null::public.work_blocks,proposal->'before') then
        raise sqlstate 'PT409' using message='工作時段已變動，請重新取得建議';
      end if;
      if kind='block_cancel' then
        update public.work_blocks set status='cancelled' where id=item and owner_id=me;
      else
        select * into current_task from public.tasks where id=current_block.task_id and owner_id=me;
        if not found or current_task.status not in ('planned','postponed')
          or current_task is distinct from jsonb_populate_record(null::public.tasks,proposal->'task_before') then
          raise sqlstate 'PT409' using message='原待辦已變動，請重新產生建議';
        end if;
        if kind='block_move' then
          movement := jsonb_populate_record(null::public.work_blocks,proposal->'values');
          if movement.start_at is null or movement.end_at is null or current_block.start_at<=clock_timestamp()
            or movement.start_at<=clock_timestamp() or movement.end_at>current_task.due_at
            or movement.end_at-movement.start_at<>current_block.end_at-current_block.start_at
            or private.conflicts(me,item,movement.start_at,movement.end_at) then
            raise sqlstate 'PT409' using message='新時段已不可用，請重新產生建議',detail='schedule_conflict';
          end if;
          update public.work_blocks set start_at=movement.start_at,end_at=movement.end_at where id=item and owner_id=me;
        else
          minutes := (proposal->>'worked_minutes')::integer;
          available_minutes := coalesce(current_task.remaining_minutes,current_task.estimated_minutes);
          if current_block.start_at>clock_timestamp() or minutes is null or available_minutes is null or minutes<1
            or minutes>least(available_minutes,extract(epoch from (current_block.end_at-current_block.start_at))/60) then
            raise sqlstate 'PT409' using message='實際完成工時不在有效範圍';
          end if;
          update public.work_blocks set status='completed',worked_minutes=minutes where id=item and owner_id=me;
          update public.tasks set remaining_minutes=available_minutes-minutes where id=current_task.id and owner_id=me;
        end if;
      end if;
    else
      raise sqlstate 'PT403' using message='未支援的操作';
    end if;
    result := jsonb_build_object('state','applied','kind',kind,'target_id',item,'block_ids',to_jsonb(slots));
  end if;
  update public.assistant_turns set outcome=result where id=p_id and owner_id=me returning * into turn;
  return turn;
end $$;

revoke all on function public.resolve_assistant_turn(uuid,boolean) from public,anon,authenticated;
grant execute on function public.resolve_assistant_turn(uuid,boolean) to authenticated;

create function public.assistant_decision_from_chat(p_id uuid,p_message text,p_confirm boolean)
returns public.assistant_turns language plpgsql security definer set search_path='' as $$
declare
  me uuid := private.viewer();
  turn public.assistant_turns;
  candidates uuid[];
begin
  perform pg_advisory_xact_lock(48231,1);
  select * into turn from public.assistant_turns where id=p_id and owner_id=me;
  if found then
    if turn.message is distinct from p_message then
      raise sqlstate 'PT409' using message='此訊息已用於其他操作';
    end if;
    return turn;
  end if;
  select array_agg(id) into candidates from (
    select id from public.assistant_turns
    where owner_id=me and state='pending' and created_at>=clock_timestamp()-interval '24 hours'
    order by created_at desc limit 2
  ) candidates_query;
  if coalesce(cardinality(candidates),0) <> 1 or candidates[1] is distinct from (
    select id from public.assistant_turns where owner_id=me order by created_at desc,id desc limit 1
  ) then
    raise sqlstate 'PT409' using message='沒有唯一待確認建議，請使用對應卡片的按鈕';
  end if;
  turn := public.resolve_assistant_turn(candidates[1],p_confirm);
  insert into public.assistant_turns(id,owner_id,message,reply,outcome)
    values(p_id,me,p_message,case when p_confirm then '已套用建議。' else '已取消建議。' end,turn.outcome)
    returning * into turn;
  return turn;
end $$;
revoke all on function public.assistant_decision_from_chat(uuid,text,boolean) from public,anon,authenticated;
grant execute on function public.assistant_decision_from_chat(uuid,text,boolean) to authenticated;
commit;
