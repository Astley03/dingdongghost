-- Run as the migration owner in a disposable database. All fixtures roll back.
begin;

create function pg_temp.expect(ok boolean, scenario text) returns void language plpgsql as $$
begin
  if ok is distinct from true then raise exception 'Failed: %', scenario; end if;
end $$;
insert into auth.users(id) values
 ('10000000-0000-4000-8000-000000000001'),
 ('10000000-0000-4000-8000-000000000002'),
 ('10000000-0000-4000-8000-000000000003');

-- Capture public codes as fixture variables before switching roles.
select set_config('test.a_code',friend_code,true) from public.profiles where id='10000000-0000-4000-8000-000000000001';
select set_config('test.b_code',friend_code,true) from public.profiles where id='10000000-0000-4000-8000-000000000002';
select set_config('test.c_code',friend_code,true) from public.profiles where id='10000000-0000-4000-8000-000000000003';
set local role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',true);
select pg_temp.expect((select count(*)=1 from public.profiles), 'only own profile');
select pg_temp.expect((select assistant_name='DingDong' and not onboarded from public.user_preferences), 'onboarding defaults');
update public.user_preferences set assistant_name='小鈴',theme='mint',personality='concise',onboarded=true;
select pg_temp.expect((select assistant_name='小鈴' and theme='mint' and personality='concise' and onboarded from public.user_preferences), 'preferences persist');

insert into public.tasks(id,title) values('20000000-0000-4000-8000-000000000001','A private task');
update public.tasks set title='A updated task',status='completed' where id='20000000-0000-4000-8000-000000000001';
select pg_temp.expect((select status='completed' and title='A updated task' from public.tasks), 'task completion persists');
insert into public.events(id,title,description,start_at,end_at) values
 ('30000000-0000-4000-8000-000000000001','A shared','Hidden before acceptance',now()+interval '2 days',now()+interval '2 days 1 hour'),
 ('30000000-0000-4000-8000-000000000002','A private','Private',now()+interval '3 days',now()+interval '3 days 1 hour'),
 ('30000000-0000-4000-8000-000000000003','Declined event','',now()+interval '4 days',now()+interval '4 days 1 hour'),
 ('30000000-0000-4000-8000-000000000004','Expiring event','',now()+interval '5 days',now()+interval '5 days 1 hour');
select pg_temp.expect((select count(*)=1 from public.find_friend(current_setting('test.b_code'))), 'code lookup');
select set_config('test.friend_request',(public.request_friend(current_setting('test.b_code'))).id::text,true);
select pg_temp.expect((public.request_friend(current_setting('test.b_code'))).id::text=current_setting('test.friend_request'), 'friend send idempotent');
select set_config('test.declined_request',(public.request_friend(current_setting('test.c_code'))).id::text,true);
do $$
begin
  perform public.invite_to_event('30000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002');
  raise exception 'non-friend invite succeeded';
exception when sqlstate 'PT403' then null;
end $$;

select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000002',true);
select pg_temp.expect((select count(*)=0 from public.tasks), 'B cannot read A tasks');
select pg_temp.expect((select count(*)=0 from public.events), 'B cannot read A events');
select pg_temp.expect((select count(*)=0 from public.activity_logs), 'B cannot read A activity');
select pg_temp.expect((select count(*)=1 from public.notifications where type='friend_request'), 'one friend notification');
with changed as (update public.tasks set title='forged' where id='20000000-0000-4000-8000-000000000001' returning id)
select pg_temp.expect((select count(*)=0 from changed), 'B cannot update A task');
with changed as (delete from public.events where id='30000000-0000-4000-8000-000000000002' returning id)
select pg_temp.expect((select count(*)=0 from changed), 'B cannot delete A event');
do $$
begin
  insert into public.tasks(owner_id,title) values('10000000-0000-4000-8000-000000000001','forged owner');
  raise exception 'owner spoof succeeded';
exception when insufficient_privilege then null;
end $$;
select pg_temp.expect((public.respond_friend(current_setting('test.friend_request')::uuid,true)).status='accepted', 'B accepts');
select pg_temp.expect((public.respond_friend(current_setting('test.friend_request')::uuid,true)).status='accepted', 'B repeats accept');
select pg_temp.expect((select count(*)=1 from public.friend_list()), 'B has one friend');
insert into public.events(id,title,start_at,end_at) values
 ('30000000-0000-4000-8000-000000000005','B conflict',now()+interval '2 days 15 minutes',now()+interval '2 days 30 minutes');

select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000003',true);
select pg_temp.expect((public.respond_friend(current_setting('test.declined_request')::uuid,false)).status='declined','C rejects friend request');
select pg_temp.expect((select count(*)=0 from public.friend_list()),'C has no friendship');
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',true);
select pg_temp.expect((select count(*)=1 from public.notifications where type='friend_accepted'), 'one friend acceptance notification');
select set_config('test.invite',(public.invite_to_event('30000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002')).id::text,true);
select pg_temp.expect((public.invite_to_event('30000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002')).id::text=current_setting('test.invite'), 'event send idempotent');
select set_config('test.declined',(public.invite_to_event('30000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000002')).id::text,true);
select set_config('test.expired',(public.invite_to_event('30000000-0000-4000-8000-000000000004','10000000-0000-4000-8000-000000000002')).id::text,true);
reset role;
update public.event_invitations set expires_at=now()-interval '1 second' where id=current_setting('test.expired')::uuid;
set local role authenticated;

select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000003',true);
do $$
begin
  perform public.respond_invitation(current_setting('test.invite')::uuid,'accept');
  raise exception 'unrelated user accepted';
exception when sqlstate 'PT404' then null;
end $$;
select pg_temp.expect((select count(*)=0 from public.invitation_list()), 'C sees no invitations');

select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000002',true);
select pg_temp.expect((select count(*)=1 from public.events), 'pending events absent from B calendar');
select pg_temp.expect((select count(*)=3 from public.notifications where type='event_invitation'), 'one notification per event invite');
select pg_temp.expect((select title='A shared' and conflict from public.invitation_list() where id=current_setting('test.invite')::uuid), 'pending preview checks overlap');
select pg_temp.expect((select status='expired' and title is null from public.invitation_list() where id=current_setting('test.expired')::uuid), 'expired preview');
do $$
begin
  perform public.respond_invitation(current_setting('test.expired')::uuid,'accept');
  raise exception 'expired invitation accepted';
exception when sqlstate 'PT409' then null;
end $$;
do $$
declare v_detail text;
begin
  perform public.respond_invitation(current_setting('test.invite')::uuid,'accept');
  raise exception 'unconfirmed conflict accepted';
exception when sqlstate 'PT409' then
  get stacked diagnostics v_detail = pg_exception_detail;
  perform pg_temp.expect(v_detail='schedule_conflict','conflict error detail');
end $$;
do $$
begin
  update public.event_invitations set status='accepted' where id=current_setting('test.invite')::uuid;
  raise exception 'direct invitation update succeeded';
exception when insufficient_privilege then null;
end $$;
select pg_temp.expect((public.respond_invitation(current_setting('test.invite')::uuid,'accept',true)).status='accepted','explicit conflict acceptance');
select pg_temp.expect((public.respond_invitation(current_setting('test.invite')::uuid,'accept',true)).status='accepted','repeat share acceptance');
select pg_temp.expect((public.respond_invitation(current_setting('test.declined')::uuid,'decline')).status='declined','share decline');
select pg_temp.expect((select count(*)=2 from public.events), 'only own and accepted original event visible');
select pg_temp.expect((select description='Hidden before acceptance' from public.events where id='30000000-0000-4000-8000-000000000001'), 'accepted shared row');
with changed as (update public.events set title='forged' where id='30000000-0000-4000-8000-000000000001' returning id)
select pg_temp.expect((select count(*)=0 from changed), 'B cannot modify accepted event');
select pg_temp.expect((select start_at=now()+interval '2 days 15 minutes' from public.events where title='B conflict'), 'existing event was not moved');
update public.notifications set read_at=now() where type='event_invitation';
select pg_temp.expect((select count(*)=3 from public.notifications where read_at is not null), 'mark own notifications read');

select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',true);
update public.events set title='A rescheduled', start_at=start_at+interval '1 hour', end_at=end_at+interval '1 hour'
 where id='30000000-0000-4000-8000-000000000001';
select pg_temp.expect((select count(*)=1 from public.activity_logs where action='rescheduled'), 'audit reschedule');
select pg_temp.expect((select count(*)=1 from public.activity_logs where action='completed'), 'audit completion');
select pg_temp.expect((select count(*)=1 from public.notifications where type='event_accepted'), 'one acceptance notification');
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000002',true);
select pg_temp.expect((select title='A rescheduled' from public.events where id='30000000-0000-4000-8000-000000000001'), 'same shared event after edit');
select pg_temp.expect((select count(*)=1 from public.notifications where type='event_updated'), 'share update notification');

select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',true);
update public.events set status='cancelled' where id='30000000-0000-4000-8000-000000000001';
delete from public.events where id='30000000-0000-4000-8000-000000000003';
update public.tasks set status='cancelled';
delete from public.tasks where id='20000000-0000-4000-8000-000000000001';
select pg_temp.expect((select count(*)=2 from public.activity_logs where action='cancelled'), 'audit cancellations');
select pg_temp.expect((select count(*)=2 from public.activity_logs where action='delete'), 'audit deletions');
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000002',true);
select pg_temp.expect((select count(*)=1 from public.events), 'cancelled share removed');
select pg_temp.expect((select count(*)=1 from public.notifications where type='event_cancelled'), 'share cancellation notification');

-- Exercise both ways to end a relationship, plus deletion of an accepted original.
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',true);
insert into public.events(id,title,start_at,end_at) values
 ('30000000-0000-4000-8000-000000000006','Leave',now()+interval '2 days 30 minutes',now()+interval '2 days 40 minutes'),
 ('30000000-0000-4000-8000-000000000007','Withdraw',now()+interval '8 days',now()+interval '8 days 1 hour'),
 ('30000000-0000-4000-8000-000000000008','Delete',now()+interval '9 days',now()+interval '9 days 1 hour');
select set_config('test.leave',(public.invite_to_event('30000000-0000-4000-8000-000000000006','10000000-0000-4000-8000-000000000002')).id::text,true);
select set_config('test.withdraw',(public.invite_to_event('30000000-0000-4000-8000-000000000007','10000000-0000-4000-8000-000000000002')).id::text,true);
select set_config('test.delete_share',(public.invite_to_event('30000000-0000-4000-8000-000000000008','10000000-0000-4000-8000-000000000002')).id::text,true);
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000002',true);
select pg_temp.expect((select not conflict from public.invitation_list() where id=current_setting('test.leave')::uuid), 'adjacent events do not conflict');
select pg_temp.expect((public.respond_invitation(current_setting('test.leave')::uuid,'accept')).status='accepted', 'accept adjacent event');
select pg_temp.expect((public.respond_invitation(current_setting('test.withdraw')::uuid,'accept')).status='accepted', 'accept before withdrawal');
select pg_temp.expect((public.respond_invitation(current_setting('test.delete_share')::uuid,'accept')).status='accepted', 'accept before deletion');
select pg_temp.expect((public.respond_invitation(current_setting('test.leave')::uuid,'leave')).status='left', 'recipient can leave');
select pg_temp.expect((select count(*)=3 from public.events), 'left event disappears');
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',true);
select pg_temp.expect((public.respond_invitation(current_setting('test.withdraw')::uuid,'withdraw')).status='withdrawn', 'owner can withdraw');
delete from public.events where id='30000000-0000-4000-8000-000000000008';
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000002',true);
select pg_temp.expect((select count(*)=1 from public.events), 'withdrawn and deleted shares disappear');
select pg_temp.expect((select count(*)=1 from public.notifications where type='event_cancelled' and entity_id=current_setting('test.delete_share')::uuid), 'deletion notification retained');

reset role;
set local role anon;
do $$
begin
  perform 1 from public.events;
  raise exception 'anonymous read succeeded';
exception when insufficient_privilege then null;
end $$;
do $$
begin
  perform * from public.find_friend(current_setting('test.a_code'));
  raise exception 'anonymous RPC succeeded';
exception when insufficient_privilege then null;
end $$;
rollback;

