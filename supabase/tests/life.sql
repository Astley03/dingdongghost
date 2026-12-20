begin;

create function pg_temp.assert_life(ok boolean,label text) returns void language plpgsql as $$
begin if ok is distinct from true then raise exception 'Life test failed: %',label; end if; end $$;

insert into auth.users(id) values ('53000000-0000-4000-8000-000000000001'),('53000000-0000-4000-8000-000000000002');
select pg_temp.assert_life((select not public from storage.buckets where id='journal-photos'),'private photo bucket');
select pg_temp.assert_life(private.quiet_until('2026-12-20T15:15Z','Asia/Taipei','22:00','07:00')='2026-12-20T23:00Z',
  'overnight quiet time follows account timezone');
select pg_temp.assert_life(private.quiet_until('2026-12-20T16:30Z','Asia/Taipei','22:00','07:00')='2026-12-20T23:00Z',
  'overnight quiet time handles next-day morning');

set local role authenticated;
select set_config('request.jwt.claim.sub','53000000-0000-4000-8000-000000000001',true);
update public.user_preferences set onboarded=true where user_id=auth.uid();
select pg_temp.assert_life((select count(*)=1 from public.reminder_settings),'onboarding creates defaults');
update public.reminder_settings set kinds=array['manual','task_due','task_overdue','event_start','daily','weekly','journal'],
  lead_minutes=30,quiet_start=null,quiet_end=null where owner_id=auth.uid();
insert into public.task_series(id,title,anchor_local,timezone,unit) values
 ('54000000-0000-4000-8000-000000000001','每月房租',(now() at time zone 'Asia/Taipei') + interval '1 day','Asia/Taipei','month');
select pg_temp.assert_life(public.generate_my_series()=1,'first recurring task generated');
select pg_temp.assert_life(public.generate_my_series()=0,'repeated generation idempotent');
update public.tasks set status='completed' where series_id='54000000-0000-4000-8000-000000000001';
insert into public.tasks(id,title,due_at) values ('55000000-0000-4000-8000-000000000001','到期待辦',now() - interval '15 minutes');
insert into public.manual_reminders(id,title,remind_at) values ('56000000-0000-4000-8000-000000000001','取包裹',now()-interval '1 minute');
insert into public.events(id,title,start_at,end_at)
  values ('56000000-0000-4000-8000-000000000002','測試行程',now()+interval '29 minutes',now()+interval '1 hour');
insert into public.journal_entries(entry_date,mood) values (current_date,'good');
insert into public.journal_entries(entry_date,original_text,final_text,photo_paths)
values (current_date-1,'原文','整理稿',array[auth.uid()::text || '/dc17429d-67a1-4662-92ce-87c08af27efe.jpg']);
insert into storage.objects(bucket_id,name) values
 ('journal-photos',auth.uid()::text || '/dc17429d-67a1-4662-92ce-87c08af27efe.jpg');
insert into public.annual_goals(target_year,title,progress) values (2027,'學攝影',25);
update public.annual_goals set progress=50 where owner_id=auth.uid();
insert into public.push_devices(endpoint,p256dh,auth_secret,label) values
 ('https://fcm.googleapis.com/test-device-1',repeat('a',87),repeat('b',22),'測試 iPhone'),
 ('https://fcm.googleapis.com/test-device-2',repeat('c',87),repeat('d',22),'測試 Android');
select public.request_test_push();
do $$ begin
  perform public.request_test_push();
  raise exception 'test push rate limit failed';
exception when sqlstate 'PT409' then null; end $$;

insert into public.assistant_turns(id,message,reply,proposal) values
 ('57000000-0000-4000-8000-000000000001','測試確認','先預覽',
    jsonb_build_object('kind','reminder_create','values',jsonb_build_object('title','AI 提醒','remind_at',now()+interval '1 hour'))),
 ('57000000-0000-4000-8000-000000000002','測試取消','先預覽',
    jsonb_build_object('kind','reminder_create','values',jsonb_build_object('title','不儲存','remind_at',now()+interval '2 hours')));
select public.resolve_assistant_turn('57000000-0000-4000-8000-000000000001',true);
select public.resolve_assistant_turn('57000000-0000-4000-8000-000000000001',true);
select public.resolve_assistant_turn('57000000-0000-4000-8000-000000000002',false);
select pg_temp.assert_life((select count(*)=1 from public.manual_reminders where title='AI 提醒'),'assistant exactly one insertion after repeated confirmation');
select pg_temp.assert_life((select count(*)=0 from public.manual_reminders where title='不儲存'),'assistant cancellation does not insert');

reset role;
set local role service_role;
select set_config('request.jwt.claim.sub','',true);
select pg_temp.assert_life(public.refresh_task_series(now()+interval '65 days')>=2,'later series periods materialize');
select pg_temp.assert_life(public.refresh_task_series(now()+interval '65 days')=0,'worker recurring generation idempotent');
select pg_temp.assert_life(public.enqueue_reminders()>0,'worker enqueues due reminders');
select pg_temp.assert_life(public.enqueue_reminders()=0,'same tick does not duplicate');
select pg_temp.assert_life((select count(*)>=3 from public.claim_reminders(50)),'scheduler claims ready jobs');
select pg_temp.assert_life(exists(select 1 from public.reminder_jobs
  where kind='event_start' and entity_id='56000000-0000-4000-8000-000000000002'
    and state='sending' and ready_at=now()-interval '1 minute'),'event push is claimed 30 minutes before the event');
select pg_temp.assert_life((select count(*)=0 from public.claim_reminders(50)),'active lease prevents second worker claim');
reset role;

set local role authenticated;
select set_config('request.jwt.claim.sub','53000000-0000-4000-8000-000000000001',true);
select pg_temp.assert_life((select count(*)=1 from public.tasks where series_id is not null and status='completed'),'one recurrence independently completed');
select pg_temp.assert_life((select count(*)>=2 from public.tasks where series_id is not null and status='planned'),'other recurrences still planned');
select pg_temp.assert_life((select status='planned' from public.tasks where id='55000000-0000-4000-8000-000000000001'),'notification does not complete task');
select pg_temp.assert_life((select count(*)>=3 from public.notifications where type='reminder'),'inbox rows created');
select pg_temp.assert_life((select original_text='原文' and final_text='整理稿' from public.journal_entries where entry_date=current_date-1),'journal preserves original');
select pg_temp.assert_life((select count(*)=2 from public.activity_logs where entity_type='annual_goals'),'goal history');
select set_config('request.jwt.claim.sub','53000000-0000-4000-8000-000000000002',true);
select pg_temp.assert_life((select count(*)=0 from public.journal_entries),'cross-account journal denied');
select pg_temp.assert_life((select count(*)=0 from storage.objects),'cross-account photo denied');
select pg_temp.assert_life((select count(*)=0 from public.annual_goals),'cross-account goals denied');
select pg_temp.assert_life((select count(*)=0 from public.reminder_jobs),'cross-account reminder jobs denied');
select pg_temp.assert_life((select count(*)=0 from public.push_devices),'cross-account devices denied');
do $$ begin
  perform public.enqueue_reminders();
  raise exception 'authenticated user invoked worker RPC';
exception when insufficient_privilege then null; end $$;

rollback;
