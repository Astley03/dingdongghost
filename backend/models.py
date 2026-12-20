from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, StringConstraints, field_validator, model_validator

Title = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
Description = Annotated[str, StringConstraints(max_length=2000)]
Minutes = Annotated[int, Field(strict=True, ge=0, le=100000)]
FriendCode = Annotated[str, StringConstraints(strip_whitespace=True, to_upper=True, pattern=r"^[Dd][Gg]-[0-9A-Fa-f]{10}$")]
ClockTime = Annotated[str, StringConstraints(pattern=r"^(?:[01][0-9]|2[0-3]):[0-5][0-9]$")]


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Task(Input):
    title: Title
    description: Description = ""
    due_at: AwareDatetime | None = None
    priority: Literal["low", "normal", "high"] = "normal"
    status: Literal["planned", "completed", "cancelled", "postponed"] = "planned"
    estimated_minutes: Minutes | None = None
    remaining_minutes: Minutes | None = None


class TaskCreate(Task):
    id: UUID | None = None


class Event(Input):
    title: Title
    description: Description = ""
    start_at: AwareDatetime
    end_at: AwareDatetime
    status: Literal["planned", "cancelled"] = "planned"

    @field_validator("start_at", "end_at", mode="before")
    @classmethod
    def timestamp_format(cls, value):
        if not isinstance(value, (str, datetime)):
            raise ValueError("請使用含時區的日期時間")
        return value

    @model_validator(mode="after")
    def ordered(self):
        if self.end_at <= self.start_at:
            raise ValueError("結束時間必須晚於開始時間")
        return self


class EventCreate(Event):
    id: UUID | None = None


class Routine(Input):
    sleep_at: ClockTime | None = None
    wake_at: ClockTime | None = None
    notes: Annotated[str, StringConstraints(max_length=500)] = ""
    work_start: ClockTime = "09:00"
    work_end: ClockTime = "21:00"
    work_weekdays: list[Annotated[int, Field(ge=1, le=7)]] = Field(default_factory=lambda: list(range(1, 8)), min_length=1, max_length=7)
    focus_minutes: int = Field(default=50, ge=5, le=180)
    break_minutes: int = Field(default=10, ge=0, le=120)
    daily_minutes: int = Field(default=240, ge=5, le=720)
    buffer_minutes: int = Field(default=60, ge=0, le=10080)

    @model_validator(mode="after")
    def work_window(self):
        if self.work_start >= self.work_end or len(set(self.work_weekdays)) != len(self.work_weekdays):
            raise ValueError("工作起訖時間或星期設定有誤")
        return self


class Preferences(Input):
    assistant_name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=40)] = "DingDong"
    theme: Literal["cream", "lavender", "mint"] = "cream"
    personality: Literal["playful", "gentle", "concise"] = "gentle"
    timezone: Annotated[str, StringConstraints(max_length=100)] = "Asia/Taipei"
    routine_json: Routine = Field(default_factory=Routine)

    @field_validator("timezone")
    @classmethod
    def iana_timezone(cls, value):
        try:
            ZoneInfo(value)
        except (ZoneInfoNotFoundError, ValueError):
            raise ValueError("無效的 IANA 時區") from None
        return value


class FriendRequest(Input):
    friend_code: FriendCode


class FriendResponse(Input):
    accept: Annotated[bool, Field(strict=True)]


class EventInvite(Input):
    recipient_id: UUID


class InviteResponse(Input):
    action: Literal["accept", "decline", "leave", "withdraw"]
    allow_conflict: Annotated[bool, Field(strict=True)] = False

