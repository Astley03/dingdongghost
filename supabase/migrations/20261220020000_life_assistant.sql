begin;

alter function public.resolve_assistant_turn(uuid,boolean) set schema private;
revoke all on function private.resolve_assistant_turn(uuid,boolean) from public,anon,authenticated;

create function public.resolve_assistant_turn(p_id uuid,p_confirm boolean)
returns public.assistant_turns language plpgsql security definer set search_path='' as $$
declare
  me uuid := private.viewer();
  turn public.assistant_turns;
  fields jsonb;
  kind text;
  result jsonb;
  item uuid;
  reminder public.manual_reminders;
begin
  if p_confirm is null then raise sqlstate 'PT403' using message='請明確確認或取消'; end if;
  perform pg_advisory_xact_lock(48231,1);
  select * into turn from public.assistant_turns where id=p_id and owner_id=me for update;
  if not found then raise sqlstate 'PT404' using message='找不到此建議'; end if;
  if turn.outcome is not null then return turn; end if;
  kind := turn.proposal->>'kind';
  if kind is null or kind not in ('reminder_create','reminder_edit','series_create') then
    return private.resolve_assistant_turn(p_id,p_confirm);
  end if;
  if not p_confirm then
    result := jsonb_build_object('state','cancelled');
  else
    if turn.created_at < clock_timestamp()-interval '24 hours' then
      raise sqlstate 'PT409' using message='建議已過期，請重新產生';
    end if;
    fields := turn.proposal->'values';
    if kind='reminder_create' then
      if (fields->>'remind_at')::timestamptz <= clock_timestamp() then
        raise sqlstate 'PT409' using message='提醒時間已過，請重新設定';
      end if;
      insert into public.manual_reminders(owner_id,title,remind_at)
        values (me,fields->>'title',(fields->>'remind_at')::timestamptz) returning id into item;
    elsif kind='reminder_edit' then
      item := (turn.proposal->>'target_id')::uuid;
      select * into reminder from public.manual_reminders where id=item and owner_id=me for update;
      if not found or to_jsonb(reminder) is distinct from turn.proposal->'before' then
        raise sqlstate 'PT409' using message='提醒已變動，請重新產生建議';
      end if;
      if coalesce((fields->>'active')::boolean,reminder.active)
        and coalesce((fields->>'remind_at')::timestamptz,reminder.remind_at)<=clock_timestamp() then
        raise sqlstate 'PT409' using message='提醒時間已過，請重新設定';
      end if;
      update public.manual_reminders set title=coalesce(fields->>'title',title),
        remind_at=coalesce((fields->>'remind_at')::timestamptz,remind_at),
        active=coalesce((fields->>'active')::boolean,active) where id=item and owner_id=me;
    else
      insert into public.task_series(owner_id,title,anchor_local,timezone,unit,every)
        select me,fields->>'title',(fields->>'anchor_local')::timestamp,p.timezone,
          fields->>'unit',(fields->>'every')::integer
        from public.user_preferences p where p.user_id=me returning id into item;
      if not found then raise sqlstate 'PT409' using message='找不到時區設定'; end if;
      perform private.generate_series_tasks(me,now());
    end if;
    result := jsonb_build_object('state','applied','kind',kind,'target_id',item);
  end if;
  update public.assistant_turns set outcome=result where id=p_id and owner_id=me returning * into turn;
  return turn;
end $$;

revoke all on function public.resolve_assistant_turn(uuid,boolean) from public,anon,authenticated;
grant execute on function public.resolve_assistant_turn(uuid,boolean) to authenticated;
commit;
