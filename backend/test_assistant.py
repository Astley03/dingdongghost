import asyncio
import json
from datetime import date, datetime, timedelta, timezone
from uuid import UUID
from zoneinfo import ZoneInfo

import httpx
import pytest

from backend.assistant import Assistant, ChatInput, GroqProvider, TaskDraft, chat, tool_specs
from backend.database import ApiError
from backend.models import Routine, Task
from backend.scheduling import Span, civil, resolve_date, schedule

USER = UUID("10000000-0000-4000-8000-000000000001")
OTHER = UUID("10000000-0000-4000-8000-000000000002")
TASK = "20000000-0000-4000-8000-000000000001"
NOW = datetime(2026,12,14,0,tzinfo=timezone.utc)
ZONE = ZoneInfo("Asia/Taipei")
PREFS = {"timezone":ZONE.key,"assistant_name":"小鈴","personality":"gentle",
         "routine_json":{"work_start":"09:00","work_end":"19:00","sleep_at":"22:00","wake_at":"07:00",
                         "focus_minutes":60,"daily_minutes":180,"break_minutes":15,"buffer_minutes":60}}


def record(title="報告",owner=USER,id=TASK,estimate=360,remaining=360):
    return {"id":id,"owner_id":str(owner),"created_at":NOW.isoformat(),**Task(
        title=title,due_at=datetime(2026,12,18,17,tzinfo=ZONE),
        estimated_minutes=estimate,remaining_minutes=remaining,
    ).model_dump(mode="json")}


class MemoryStore:
    def __init__(self):
        self.data = {"tasks":[record(),record("他人的待辦",OTHER,str(OTHER))],
                     "events":[],"work_blocks":[],"user_preferences":[PREFS],"assistant_turns":[]}
        self.writes = []
        self.decisions = []

    async def rows(self,table,*,filters=None,order=None):
        rows = self.data[table]
        for key, condition in (filters or {}).items():
            operator,value = condition.split(".",1)
            if operator=="eq":
                rows = [row for row in rows if str(row.get(key,value))==value]
        return rows

    async def fetch(self,method,path,params):
        assert method=="GET" and path=="rest/v1/assistant_turns"
        return list(reversed(self.data["assistant_turns"]))[:params["limit"]]

    async def write(self,table,method,body):
        assert table=="assistant_turns" and method=="POST"
        row = {**body,"owner_id":str(USER),"state":"pending" if body["proposal"] else "answered"}
        self.writes.append(row)
        self.data[table].append(row)
        return row

    async def rpc(self,name,**values):
        assert name=="assistant_decision_from_chat"
        self.decisions.append(values)
        return {"id":values["p_id"],"state":"applied" if values["p_confirm"] else "cancelled"}


class Scripted:
    def __init__(self,*responses):
        self.responses = iter(responses)
        self.requests = []

    async def complete(self,messages,tools):
        self.requests.append((list(messages),tools))
        response = next(self.responses)
        if isinstance(response,Exception):
            raise response
        return response


def call(name,**arguments):
    return {"content":None,"tool_calls":[{"id":"fixture-call","type":"function","function":{
        "name":name,"arguments":json.dumps(arguments,ensure_ascii=False)}}]}


def run(coro):
    return asyncio.run(coro)


def assistant(store=None,history=None):
    return Assistant(store or MemoryStore(),USER,PREFS,history or [],NOW)


def test_tool_loop_meeting_and_defaults():
    agent = assistant()
    model = Scripted(call("draft_event",title="開會",start={"day":"明天","clock":"14:00"}))
    text, tools = run(agent.converse(model,"明天下午兩點開會"))
    assert agent.proposal["kind"]=="event_create"
    assert agent.proposal["values"]["start_at"]=="2026-12-15T06:00:00Z"
    assert agent.proposal["values"]["end_at"]=="2026-12-15T07:00:00Z"
    assert "確認" in text and "已安排" not in text
    assert tools[0]["tool"]=="draft_event"
    assert len(model.requests)==1
    assert agent.store.writes==[]


def test_next_friday_due_uses_account_day():
    agent = assistant()
    run(agent.draft_task(TaskDraft(title="交報告",due_day="下週五")))
    assert agent.proposal["values"]["due_at"]=="2026-12-25T15:59:00Z"


def test_breakfast_is_a_fixed_event_even_during_sleep_time():
    prefs = {**PREFS,"routine_json":{**PREFS["routine_json"],"wake_at":"10:00"}}
    agent = Assistant(MemoryStore(),USER,prefs,[],NOW)
    model = Scripted(call("draft_event",title="吃早餐",start={"day":"今天","clock":"09:30"}))
    text,tools = run(agent.converse(model,"我9:30要吃早餐"))
    assert agent.proposal["values"]["start_at"] == "2026-12-14T01:30:00Z"
    assert agent.proposal["preview"]["note"] == "未指定結束時間，先以一小時預覽。"
    assert tools[0]["tool"] == "draft_event" and "確認" in text
    assert "wake_at" not in model.requests[0][0][0]["content"]
    assert agent.store.writes == []


def test_six_hours_and_wednesday_restriction():
    agent = assistant()
    # One accepted/shared meeting returned through the account's visibility policy.
    agent.store.data["events"] = [{"id":"event","owner_id":str(OTHER),"status":"planned",
        "start_at":"2026-12-14T03:00:00Z","end_at":"2026-12-14T09:00:00Z"}]
    result = run(agent.execute("draft_plan",json.dumps({"task":"報告","total_minutes":360,"start_day":"本週三",
        "restrictions":[{"day":"本週三","start":"18:00","end":"00:00"}]})))
    assert result["preview"]["minutes"]==360
    blocks = agent.proposal["blocks"]
    assert len(blocks)>=6
    for block in blocks:
        start,end = [datetime.fromisoformat(block[key]).astimezone(ZONE) for key in ("start_at","end_at")]
        assert start.weekday()!=2 or end.hour<=18
        assert end<=datetime(2026,12,18,16,tzinfo=ZONE)


def test_hypothetical_never_creates_proposal():
    agent = assistant()
    model = Scripted(call("what_if",task="報告",restrictions=[{"day":"下星期六"}]),{"content":"需要比較可用時段。"})
    text, summary = run(agent.converse(model,"如果下星期六出去玩會影響報告嗎？"))
    assert "唯讀" in summary[0]["summary"]
    assert agent.proposal is None and agent.store.writes==[]
    assert "missing_minutes" in model.requests[1][0][-1]["content"]
    assert text


def test_half_progress_and_ambiguous_identity():
    agent = assistant()
    run(agent.execute("draft_task",json.dumps({"target":"報告","fraction_done":0.5})))
    assert agent.proposal["values"]["remaining_minutes"]==180
    other = assistant()
    other.store.data["tasks"].append(record("報告",id="20000000-0000-4000-8000-000000000009"))
    response = run(other.execute("draft_task",json.dumps({"target":"報告","status":"cancelled"})))
    assert "多筆" in response["summary"] and other.proposal is None
    response = run(other.execute("draft_task",json.dumps({"target":str(OTHER),"status":"cancelled"})))
    assert "沒有符合" in response["summary"] and other.proposal is None


def test_recent_reference_is_resolved_within_account():
    previous = {"state":"applied","proposal":{"kind":"task_create"},"outcome":{"target_id":TASK}}
    agent = assistant(history=[previous])
    run(agent.execute("draft_task",json.dumps({"target":"最近那筆","due_day":"本週三"})))
    assert agent.proposal["target_id"]==TASK
    assert agent.proposal["values"]["due_at"]=="2026-12-16T15:59:00Z"


@pytest.mark.parametrize(("message","state"),[("可以，就這樣","applied"),("不要了","cancelled")])
def test_natural_confirmation_uses_deterministic_rpc(message,state):
    store = MemoryStore()
    result = run(chat(store,USER,ChatInput(id=USER,message=message),Scripted()))
    assert result["state"]==state and store.decisions[0]["p_confirm"]==(state=="applied")


def test_llm_failure_before_proposal_does_not_create_a_turn():
    store = MemoryStore()
    model = Scripted(ApiError(502,"model_unavailable","網路錯誤"))
    with pytest.raises(ApiError,match="網路錯誤"):
        run(chat(store,USER,ChatInput(id=USER,message="新增待辦"),model))
    assert store.writes==[]


def test_today_query_works_without_calling_groq():
    agent = assistant()
    agent.store.data["events"] = [{"id":"event","owner_id":str(USER),"title":"早會","status":"planned",
        "start_at":"2026-12-14T01:00:00Z","end_at":"2026-12-14T02:00:00Z"}]
    text,tools = run(agent.converse(Scripted(),"我今天有什麼活動嗎？"))
    assert "09:00 · 行程 · 早會" in text and tools[0]["reference"]=="event"
    assert agent.proposal is None


def test_provider_http_timeout_failure_and_payload(monkeypatch):
    monkeypatch.setenv("GROQ_API_KEY","test-key")
    monkeypatch.setenv("GROQ_MODEL","test-model")
    def upstream(request):
        assert request.url.host=="api.groq.com"
        assert request.headers["Authorization"]=="Bearer test-key"
        payload = json.loads(request.content)
        assert payload["model"]=="test-model" and payload["tools"]
        return httpx.Response(429,headers={"Retry-After":"12"})
    async def probe():
        async with httpx.AsyncClient(transport=httpx.MockTransport(upstream)) as client:
            await GroqProvider(client).complete([{"role":"user","content":"test"}],tool_specs())
    with pytest.raises(ApiError) as caught:
        run(probe())
    assert caught.value.code=="model_busy"
    assert caught.value.retry_after==12


def test_cross_week_dst_bad_civil_times_and_exact_deadline():
    assert resolve_date("下星期日",date(2026,12,27))==date(2027,1,3)
    west = ZoneInfo("America/Los_Angeles")
    with pytest.raises(ValueError):
        civil(date(2026,3,8),"02:30",west)
    with pytest.raises(ValueError):
        civil(date(2026,11,1),"01:30",west)
    routine = Routine(work_start="09:00",work_end="17:00",focus_minutes=60,break_minutes=15,
                      daily_minutes=120,buffer_minutes=30,sleep_at="12:00",wake_at="13:00")
    start = civil(date(2026,12,14),"10:00",ZONE)
    due = civil(date(2026,12,14),"14:00",ZONE)
    meeting = Span(start,start+timedelta(hours=1))
    result,remaining = schedule(start,due,120,ZONE,routine,[meeting],[],[])
    assert [slot.minutes for slot in result]==[60,30] and remaining==30
    assert result[-1].end==due-timedelta(minutes=30)

