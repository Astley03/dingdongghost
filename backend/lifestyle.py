import os
from datetime import date, datetime, time
from typing import Literal
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import APIRouter, Response
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from .assistant import GroqProvider, polish_journal, rpc_row
from .database import ApiError
from .push import allowed_push_endpoint

ReminderKind = Literal["task_due", "task_overdue", "event_start", "work_start", "manual", "social", "daily", "weekly", "journal"]


class Payload(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class ProfileName(Payload):
    display_name: str = Field(min_length=1, max_length=60)


class Series(Payload):
    title: str = Field(min_length=1, max_length=120)
    anchor_local: datetime
    timezone: str = Field(max_length=100)
    unit: Literal["day", "week", "month", "year"]
    every: int = Field(default=1, ge=1, le=365)
    active: bool = True

    @field_validator("anchor_local")
    @classmethod
    def local_wall_time(cls, value):
        if value.tzinfo is not None or not 1900 <= value.year <= 2300:
            raise ValueError("local date and time required")
        return value

    @field_validator("timezone")
    @classmethod
    def known_zone(cls, value):
        try:
            ZoneInfo(value)
        except (ZoneInfoNotFoundError, ValueError):
            raise ValueError("unknown timezone") from None
        return value


class SeriesCreate(Series):
    id: UUID = Field(default_factory=uuid4)


class Journal(Payload):
    mood: Literal["joyful", "good", "neutral", "low", "tired"] | None = None
    original_text: str = Field(default="", max_length=10000)
    final_text: str = Field(default="", max_length=10000)
    photo_paths: list[str] = Field(default_factory=list, max_length=8)
    skipped: bool = False

    @model_validator(mode="after")
    def meaningful_entry(self):
        populated = bool(self.mood or self.original_text or self.final_text or self.photo_paths)
        if self.skipped == populated or len(set(self.photo_paths)) != len(self.photo_paths):
            raise ValueError("journal must contain an entry or be marked skipped")
        return self


class DraftText(Payload):
    text: str = Field(min_length=1, max_length=10000)


class Goal(Payload):
    target_year: int = Field(ge=1900, le=2300)
    title: str = Field(min_length=1, max_length=120)
    description: str = Field(default="", max_length=2000)
    notes: str = Field(default="", max_length=2000)
    progress: int = Field(default=0, ge=0, le=100)


class ReminderSettings(Payload):
    kinds: list[ReminderKind] = Field(default_factory=lambda: list(ReminderKind.__args__), max_length=9)
    lead_minutes: int = Field(default=30, ge=0, le=10080)
    quiet_start: time | None = None
    quiet_end: time | None = None
    daily_at: time = time(22)
    weekly_day: int = Field(default=0, ge=0, le=6)
    weekly_at: time = time(20)
    journal_at: time = time(21, 30)

    @model_validator(mode="after")
    def valid_times(self):
        if (self.quiet_start is None) != (self.quiet_end is None) or (
            self.quiet_start is not None and self.quiet_start == self.quiet_end
        ) or any(value and value.tzinfo for value in (self.quiet_start,self.quiet_end,self.daily_at,self.weekly_at,self.journal_at)):
            raise ValueError("invalid times")
        return self


class ManualReminder(Payload):
    title: str = Field(min_length=1, max_length=120)
    remind_at: datetime
    active: bool = True

    @field_validator("remind_at")
    @classmethod
    def zoned(cls, value):
        if value.utcoffset() is None:
            raise ValueError("timezone required")
        return value


class Subscription(Payload):
    endpoint: str = Field(max_length=2048)
    p256dh: str = Field(pattern=r"^[A-Za-z0-9_-]{87}$")
    auth_secret: str = Field(pattern=r"^[A-Za-z0-9_-]{22}$")
    label: str = Field(min_length=1,max_length=60)

    @field_validator("endpoint")
    @classmethod
    def known_provider(cls, value):
        if not allowed_push_endpoint(value):
            raise ValueError("unsupported push service")
        return value


class Snooze(Payload):
    minutes: int = Field(ge=1, le=10080)


async def upsert(store, table, columns, data):
    rows = await store.fetch("POST",f"rest/v1/{table}",params={"on_conflict": columns},
        body=data,prefer="resolution=merge-duplicates,return=representation")
    return rows[0]


def lifestyle_router(Auth):
    router = APIRouter()

    def owner(user):
        return {"owner_id": f"eq.{user}"}

    def item(user, item_id):
        return {**owner(user), "id": f"eq.{item_id}"}

    @router.put("/me/profile")
    async def change_name(data: ProfileName, auth: Auth):
        return await auth[0].write("profiles","PATCH",filters={"id":f"eq.{auth[1]}"},body=data.model_dump())

    @router.get("/series")
    async def series(auth: Auth):
        return await auth[0].rows("task_series",filters=owner(auth[1]),order="created_at.desc,id.asc")

    @router.post("/series", status_code=201)
    async def add_series(data: SeriesCreate, auth: Auth):
        return await save_series(data.id,True,data,auth)

    @router.put("/series/{item_id}")
    async def edit_series(item_id: UUID, data: Series, auth: Auth):
        return await save_series(item_id,False,data,auth)

    async def save_series(item_id,data_is_new,data,auth):
        return rpc_row(await auth[0].rpc("save_task_series",p_id=str(item_id),p_create=data_is_new,
            p_title=data.title,p_anchor=data.anchor_local.isoformat(),p_zone=data.timezone,
            p_unit=data.unit,p_every=data.every,p_active=data.active))

    @router.get("/journal")
    async def entries(auth: Auth, start: date, end: date):
        if end < start or (end-start).days > 366:
            raise ApiError(422,"invalid_range","請選擇一年以內的日記範圍")
        return await auth[0].rows("journal_entries",filters={**owner(auth[1]),
            "and":f"(entry_date.gte.{start},entry_date.lte.{end})"},order="entry_date.desc")

    @router.put("/journal/{day}")
    async def save_entry(day: date, data: Journal, auth: Auth):
        current = await auth[0].rows("journal_entries",filters={**owner(auth[1]),"entry_date":f"eq.{day}"})
        if current:
            return await auth[0].write("journal_entries","PATCH",
                filters=item(auth[1],current[0]["id"]),body=data.model_dump(mode="json"))
        return await auth[0].write("journal_entries","POST",body={"entry_date":str(day),**data.model_dump(mode="json")})

    @router.delete("/journal/{day}",status_code=204)
    async def remove_entry(day: date, auth: Auth):
        await auth[0].write("journal_entries","DELETE",filters={**owner(auth[1]),"entry_date":f"eq.{day}"})
        return Response(status_code=204)

    @router.post("/journal-draft")
    async def draft(data: DraftText, auth: Auth):
        return {"text": await polish_journal(GroqProvider(auth[0].client),data.text)}

    @router.get("/annual-goals")
    async def goals(auth: Auth):
        return await auth[0].rows("annual_goals",filters=owner(auth[1]),order="target_year.desc,created_at.desc,id.asc")

    @router.post("/annual-goals",status_code=201)
    async def add_goal(data: Goal, auth: Auth):
        return await auth[0].write("annual_goals","POST",body=data.model_dump(mode="json"))

    @router.put("/annual-goals/{item_id}")
    async def update_goal(item_id: UUID, data: Goal, auth: Auth):
        return await auth[0].write("annual_goals","PATCH",filters=item(auth[1],item_id),body=data.model_dump(mode="json"))

    @router.delete("/annual-goals/{item_id}",status_code=204)
    async def delete_goal(item_id: UUID, auth: Auth):
        await auth[0].write("annual_goals","DELETE",filters=item(auth[1],item_id))
        return Response(status_code=204)

    @router.get("/reminder-settings")
    async def settings(auth: Auth):
        rows = await auth[0].rows("reminder_settings",filters=owner(auth[1]))
        return rows[0] if rows else ReminderSettings().model_dump(mode="json")

    @router.put("/reminder-settings")
    async def update_settings(data: ReminderSettings, auth: Auth):
        return await upsert(auth[0],"reminder_settings","owner_id",
            {"owner_id":str(auth[1]),**data.model_dump(mode="json")})

    @router.get("/reminders")
    async def reminders(auth: Auth):
        return await auth[0].rows("manual_reminders",filters=owner(auth[1]),order="remind_at.asc,id.asc")

    @router.post("/reminders",status_code=201)
    async def add_reminder(data: ManualReminder, auth: Auth):
        return await auth[0].write("manual_reminders","POST",body=data.model_dump(mode="json"))

    @router.put("/reminders/{item_id}")
    async def update_reminder(item_id: UUID, data: ManualReminder, auth: Auth):
        return await auth[0].write("manual_reminders","PATCH",filters=item(auth[1],item_id),body=data.model_dump(mode="json"))

    @router.delete("/reminders/{item_id}",status_code=204)
    async def remove_reminder(item_id: UUID, auth: Auth):
        await auth[0].write("manual_reminders","DELETE",filters=item(auth[1],item_id))
        return Response(status_code=204)

    @router.get("/reminder-history")
    async def history(auth: Auth):
        return await auth[0].fetch("GET","rest/v1/reminder_jobs",params={**owner(auth[1]),"order":"ready_at.desc,id.desc","limit":80})

    @router.put("/reminder-history/{item_id}/snooze")
    async def snooze(item_id: UUID, data: Snooze, auth: Auth):
        return await auth[0].rpc("snooze_reminder",p_id=str(item_id),p_minutes=data.minutes)

    @router.get("/push/config")
    async def push_config(auth: Auth):
        return {"public_key":os.getenv("VAPID_PUBLIC_KEY","")}

    @router.get("/push/devices")
    async def devices(auth: Auth):
        return await auth[0].fetch("GET","rest/v1/push_devices",params={**owner(auth[1]),
            "select":"id,label,created_at","order":"created_at.desc","limit":50})

    @router.post("/push/devices")
    async def register_device(data: Subscription, auth: Auth):
        if not os.getenv("VAPID_PUBLIC_KEY"):
            raise ApiError(503,"push_unconfigured","推播尚未設定")
        store,user = auth
        previous = await store.rows("push_devices",filters={**owner(user),"endpoint":f"eq.{data.endpoint}"})
        if previous:
            return {"id":previous[0]["id"]}
        created = await store.write("push_devices","POST",body=data.model_dump())
        return {"id":created["id"]}

    @router.delete("/push/devices/{item_id}",status_code=204)
    async def unregister_device(item_id: UUID, auth: Auth):
        try:
            await auth[0].write("push_devices","DELETE",filters=item(auth[1],item_id))
        except ApiError as error:
            if error.status != 404:
                raise
        return Response(status_code=204)

    @router.post("/push/test",status_code=202)
    async def test_push(auth: Auth):
        return {"id":await auth[0].rpc("request_test_push")}

    return router
