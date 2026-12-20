begin;

create function pg_temp.check_a(ok boolean,label text) returns void language plpgsql as $$
begin
  if ok is distinct from true then raise exception 'Assistant test failed: %', label; end if;
end $$;
insert into auth.users(id) values ('10000000-0000-4000-8000-000000000001'),('10000000-0000-4000-8000-000000000002');
set local role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',true);

insert into public.tasks(id,title,due_at,estimated_minutes,remaining_minutes) values
 ('20000000-0000-4000-8000-000000000001','Report',now()+interval '5 days',360,360);
create function pg_temp.plan_for(replace_existing boolean default false) returns jsonb language sql as $$
  select jsonb_build_object(
    'kind','plan','target_id',t.id,'before',to_jsonb(t),'timezone',p.timezone,'routine',p.routine_json,
    'replace',replace_existing,
    'replace_ids',case when replace_existing then coalesce((select jsonb_agg(id) from public.work_blocks where task_id=t.id and status='planned' and start_at>now()),'[]') else '[]' end,
    'snapshot_start',now(),'snapshot_end',now()+interval '5 days',
    'block_snapshot',coalesce((select jsonb_agg(jsonb_build_object('id',id,'start_at',start_at,'end_at',end_at,'status',status))
      from public.work_blocks where end_at>now() and start_at<now()+interval '5 days' and status<>'cancelled'),'[]'),
    'blocks',jsonb_build_array(
      jsonb_build_object('start_at',now()+interval '2 days','end_at',now()+interval '2 days 30 minutes'),
      jsonb_build_object('start_at',now()+interval '3 days','end_at',now()+interval '3 days 30 minutes')
    ))
  from public.tasks t join public.user_preferences p on p.user_id=t.owner_id
  where t.id='20000000-0000-4000-8000-000000000001';
$$;

insert into public.assistant_turns(id,message,reply,proposal) values
 ('40000000-0000-4000-8000-000000000001','Preview','Draft',pg_temp.plan_for());
select pg_temp.check_a((select count(*)=0 from public.work_blocks),'pending plan does not reserve time');

select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000002',true);
select pg_temp.check_a((select count(*)=0 from public.assistant_turns),'B cannot see A conversation');
do $$
begin
  perform public.resolve_assistant_turn('40000000-0000-4000-8000-000000000001',true);
  raise exception 'B resolved A preview';
exception when sqlstate 'PT404' then null;
end $$;
do $$
begin
  insert into public.work_blocks(owner_id,task_id,start_at,end_at)
    values('10000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000001',now(),now()+interval '15 minutes');
  raise exception 'B wrote work blocks directly';
exception when insufficient_privilege then null;
end $$;
insert into public.assistant_turns(id,message,reply,proposal) values
 ('40000000-0000-4000-8000-000000000009','Forged','Draft',
  '{"kind":"task_edit","target_id":"20000000-0000-4000-8000-000000000001","before":{},"values":{"title":"stolen"}}');
do $$
begin
  perform public.resolve_assistant_turn('40000000-0000-4000-8000-000000000009',true);
  raise exception 'cross-account target was modified';
exception when sqlstate 'PT409' then null;
end $$;

select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',true);
select pg_temp.check_a((public.resolve_assistant_turn('40000000-0000-4000-8000-000000000001',false)).state='cancelled','cancel draft');
select pg_temp.check_a((public.resolve_assistant_turn('40000000-0000-4000-8000-000000000001',true)).state='cancelled','cancel cannot be reapplied');
select pg_temp.check_a((select count(*)=0 from public.work_blocks),'no blocks after cancellation');

insert into public.assistant_turns(id,message,reply,proposal) values
 ('40000000-0000-4000-8000-000000000002','Try again','Draft',pg_temp.plan_for());
insert into public.events(id,title,start_at,end_at) values
 ('30000000-0000-4000-8000-000000000001','Late conflict',now()+interval '3 days',now()+interval '3 days 25 minutes');
do $$
declare detail text;
begin
  perform public.resolve_assistant_turn('40000000-0000-4000-8000-000000000002',true);
  raise exception 'changed calendar did not invalidate plan';
exception when sqlstate 'PT409' then
  get stacked diagnostics detail = pg_exception_detail;
  perform pg_temp.check_a(detail='schedule_conflict','stale calendar reports conflict');
end $$;
select pg_temp.check_a((select count(*)=0 from public.work_blocks),'failed second insert rolls back first insert');
delete from public.events where id='30000000-0000-4000-8000-000000000001';

select pg_temp.check_a((public.assistant_decision_from_chat('40000000-0000-4000-8000-000000000003','可以，就這樣',true)).state='applied','confirm by chat');
select pg_temp.check_a((public.assistant_decision_from_chat('40000000-0000-4000-8000-000000000003','可以，就這樣',true)).state='applied','retry chat id');
select pg_temp.check_a(jsonb_array_length((public.resolve_assistant_turn('40000000-0000-4000-8000-000000000002',true)).outcome->'block_ids')=2,'repeat same confirmed turn');
select pg_temp.check_a((select count(*)=2 from public.work_blocks),'exactly two blocks');
select pg_temp.check_a((select count(*)=0 from public.events),'work blocks do not duplicate events');

insert into public.assistant_turns(id,message,reply,proposal) values
 ('40000000-0000-4000-8000-000000000004','Replan','Draft',pg_temp.plan_for(true));
select pg_temp.check_a((public.resolve_assistant_turn('40000000-0000-4000-8000-000000000004',true)).state='applied','replace future slots atomically');
select pg_temp.check_a((select count(*)=2 from public.work_blocks where status='planned'),'replacement has no duplicate live slots');
select pg_temp.check_a((select count(*)=2 from public.work_blocks where status='cancelled'),'replaced slots retained as cancelled');
select pg_temp.check_a((select remaining_minutes=360 from public.tasks),'planning does not advance progress');

select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000002',true);
select pg_temp.check_a((select count(*)=0 from public.work_blocks),'B cannot see A work blocks');
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',true);
update public.tasks set status='completed' where id='20000000-0000-4000-8000-000000000001';
select pg_temp.check_a((select count(*)=0 from public.work_blocks where status='planned'),'manual completion releases future blocks');

insert into public.assistant_turns(id,message,reply,proposal) values
 ('40000000-0000-4000-8000-000000000005','Meeting','Draft',
  jsonb_build_object('kind','event_create','values',jsonb_build_object('title','Next meeting','description','','status','planned',
    'start_at',now()+interval '1 day','end_at',now()+interval '1 day 1 hour')));
select pg_temp.check_a((public.resolve_assistant_turn('40000000-0000-4000-8000-000000000005',true)).state='applied','event draft applies');
select pg_temp.check_a((select count(*)=1 from public.events where title='Next meeting'),'event persists once');
insert into public.assistant_turns(id,message,reply,proposal) values
 ('40000000-0000-4000-8000-000000000006','Next Friday submit report','Draft',
  jsonb_build_object('kind','task_create','values',jsonb_build_object('title','Submit','description','','status','planned',
    'priority','normal','due_at',now()+interval '8 days')));
select pg_temp.check_a((public.resolve_assistant_turn('40000000-0000-4000-8000-000000000006',true)).state='applied','task draft applies');
select pg_temp.check_a((select due_at=now()+interval '8 days' from public.tasks where title='Submit'),'task deadline persists');

-- Only test fixtures may seed past work directly. The app records progress through confirmation.
reset role;
insert into public.work_blocks(id,owner_id,task_id,start_at,end_at) select
 '50000000-0000-4000-8000-000000000001',owner_id,id,now()-interval '2 hours',now()-interval '1 hour'
 from public.tasks where title='Submit';
update public.tasks set estimated_minutes=360, remaining_minutes=360 where title='Submit';
set local role authenticated;
insert into public.assistant_turns(id,message,reply,proposal)
select '40000000-0000-4000-8000-000000000007','Did 30 minutes','Draft',
  jsonb_build_object('kind','block_complete','target_id',b.id,'before',to_jsonb(b),'task_before',to_jsonb(t),'worked_minutes',30)
  from public.work_blocks b join public.tasks t on b.task_id=t.id where b.id='50000000-0000-4000-8000-000000000001';
select pg_temp.check_a((public.resolve_assistant_turn('40000000-0000-4000-8000-000000000007',true)).state='applied','record partial actual work');
select pg_temp.check_a((select status='completed' and worked_minutes=30 from public.work_blocks where id='50000000-0000-4000-8000-000000000001'),'completed block retains actual minutes');
select pg_temp.check_a((select estimated_minutes=360 and remaining_minutes=330 from public.tasks where title='Submit'),'actual work preserves estimate and updates remaining');

-- Change a future block and confirm its ID and the completed record survive.
reset role;
insert into public.work_blocks(id,owner_id,task_id,start_at,end_at) select
 '50000000-0000-4000-8000-000000000002',owner_id,id,now()+interval '4 days',now()+interval '4 days 1 hour'
 from public.tasks where title='Submit';
set local role authenticated;
insert into public.assistant_turns(id,message,reply,proposal)
select '40000000-0000-4000-8000-000000000008','Move future work','Draft',
  jsonb_build_object('kind','block_move','target_id',b.id,'before',to_jsonb(b),'task_before',to_jsonb(t),
    'timezone',p.timezone,'routine',p.routine_json,'snapshot_start',now()+interval '5 days','snapshot_end',now()+interval '6 days',
    'block_snapshot','[]'::jsonb,'values',jsonb_build_object('start_at',now()+interval '5 days','end_at',now()+interval '5 days 1 hour'))
  from public.work_blocks b join public.tasks t on b.task_id=t.id join public.user_preferences p on p.user_id=t.owner_id
  where b.id='50000000-0000-4000-8000-000000000002';
select pg_temp.check_a((public.resolve_assistant_turn('40000000-0000-4000-8000-000000000008',true)).state='applied','move future slot');
select pg_temp.check_a((select start_at=now()+interval '5 days' from public.work_blocks where id='50000000-0000-4000-8000-000000000002'),'future slot moved in place');
select pg_temp.check_a((select worked_minutes=30 from public.work_blocks where id='50000000-0000-4000-8000-000000000001'),'moving preserves completed work');
rollback;

