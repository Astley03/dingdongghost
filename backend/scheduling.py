"""Civil dates are interpreted in the account zone. Interval arithmetic uses UTC."""
import re
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

from pydantic import Field, model_validator

from .models import ClockTime, Input

UTC = timezone.utc
MINUTE = timedelta(minutes=1)
WEEKDAYS = "一二三四五六日"


@dataclass(frozen=True)
class Span:
    start: datetime
    end: datetime

    @property
    def minutes(self):
        return max(0, (self.end - self.start) // MINUTE)

    def overlaps(self, other):
        return self.start < other.end and other.start < self.end

    def as_dict(self):
        return {"start_at": self.start.isoformat(), "end_at": self.end.isoformat()}


class CivilTime(Input):
    day: str = Field(min_length=1, max_length=24)
    clock: ClockTime


class Restriction(Input):
    day: str = Field(min_length=1, max_length=24)
    start: ClockTime | None = None
    end: ClockTime | None = None

    @model_validator(mode="after")
    def both_times(self):
        if (self.start is None) != (self.end is None) or (self.start is not None and self.start == self.end):
            raise ValueError("請提供完整且不同的限制起訖時間，或選擇全天")
        return self


def resolve_date(value: str, today: date) -> date:
    relative = {"今天": 0, "明天": 1, "後天": 2, "昨天": -1}
    if value in relative:
        return today + timedelta(days=relative[value])
    if re.fullmatch(r"\d{4}-\d{2}-\d{2}", value):
        return date.fromisoformat(value)
    match = re.fullmatch(r"(本|這|下)?(?:週|周|星期)([一二三四五六日天])", value)
    if match:
        prefix, weekday = match.groups()
        target = WEEKDAYS.index(weekday.replace("天", "日"))
        delta = target - today.weekday()
        if prefix == "下":
            delta += 7
        elif not prefix and delta < 0:
            delta += 7
        return today + timedelta(days=delta)
    raise ValueError("請提供明確日期，例如明天、下週五或 YYYY-MM-DD")


def civil(day: date, clock: str, zone: ZoneInfo, *, boundary: str | None = None) -> datetime:
    wall = datetime.combine(day, time.fromisoformat(clock))
    candidates = set()
    # Planner boundaries advance over a DST gap. User-entered nonexistent times are rejected.
    for _ in range(181 if boundary else 1):
        for fold in (0, 1):
            instant = wall.replace(tzinfo=zone, fold=fold).astimezone(UTC)
            if instant.astimezone(zone).replace(tzinfo=None) == wall:
                candidates.add(instant)
        if candidates:
            if len(candidates) > 1 and boundary is None:
                raise ValueError("該時間遇到時鐘回撥，請選擇不重複的時間")
            return max(candidates) if boundary == "end" else min(candidates)
        wall += MINUTE
    raise ValueError("該時間在所選時區不存在")


def instant(value: str) -> datetime:
    return datetime.fromisoformat(value.replace("Z", "+00:00")).astimezone(UTC)


def row_span(row) -> Span:
    return Span(instant(row["start_at"]), instant(row["end_at"]))


def worked_span(row) -> Span:
    span = row_span(row)
    if row["status"] == "completed":
        return Span(span.start,min(span.end,span.start+timedelta(minutes=row["worked_minutes"])))
    return span


def civil_span(day, start, end, zone):
    end_day = day + timedelta(days=end <= start)
    return Span(civil(day, start, zone, boundary="start"), civil(end_day, end, zone, boundary="end"))


def resolve_civil(value: CivilTime, today: date, zone: ZoneInfo):
    return civil(resolve_date(value.day, today), value.clock, zone)


def restriction_spans(restrictions, today, zone):
    return [civil_span(resolve_date(entry.day, today), entry.start or "00:00", entry.end or "00:00", zone)
            for entry in restrictions]


def free_parts(window: Span, occupied: list[Span]):
    cursor = window.start
    for block in sorted(occupied, key=lambda interval: interval.start):
        if block.end <= cursor:
            continue
        if block.start >= window.end:
            break
        if cursor < block.start:
            yield Span(cursor, block.start)
        cursor = max(cursor, block.end)
    if cursor < window.end:
        yield Span(cursor, window.end)


def local_days(start, end, zone):
    day = start.astimezone(zone).date()
    last = end.astimezone(zone).date()
    for offset in range((last - day).days + 1):
        yield day + timedelta(days=offset)


def day_span(day, zone):
    return civil_span(day, "00:00", "00:00", zone)


def availability(start, end, zone, routine, occupied):
    sleeping = []
    result = []
    if end <= start:
        return result
    for day in local_days(start, end, zone):
        if day.isoweekday() not in routine.work_weekdays:
            continue
        window = civil_span(day, routine.work_start, routine.work_end, zone)
        if routine.sleep_at and routine.wake_at and routine.sleep_at != routine.wake_at:
            sleeping = [
                civil_span(day + timedelta(days=offset), routine.sleep_at, routine.wake_at, zone)
                for offset in (-1, 0)
            ]
        bounded = Span(max(start, window.start), min(end, window.end))
        if bounded.minutes:
            result.extend((day, span) for span in free_parts(bounded, occupied + sleeping) if span.minutes)
    return result


def schedule(start, deadline, minutes, zone, routine, fixed, work, restrictions, *, horizon=None):
    """Earliest-first focused blocks; daily budgets include existing work on that local day."""
    end = min(deadline - timedelta(minutes=routine.buffer_minutes), horizon or deadline)
    rest = timedelta(minutes=routine.break_minutes)
    padded_work = [Span(block.start - rest, block.end + rest) for block in work]
    windows = availability(start, end, zone, routine, fixed + padded_work + restrictions)
    remaining = minutes
    blocks = []
    planned_today = {}
    for day, gap in windows:
        if not remaining:
            break
        bounds = day_span(day, zone)
        used = sum(Span(max(bounds.start, block.start), min(bounds.end, block.end)).minutes
                   for block in work if block.overlaps(bounds))
        budget = routine.daily_minutes - used - planned_today.get(day, 0)
        cursor = gap.start
        if cursor.second or cursor.microsecond:
            cursor = cursor.replace(second=0, microsecond=0) + MINUTE
        while remaining > 0 and budget > 0 and cursor < gap.end and len(blocks) < 160:
            available = (gap.end - cursor) // MINUTE
            length = min(remaining, available, budget, routine.focus_minutes)
            if length <= 0:
                break
            stop = cursor + length * MINUTE
            blocks.append(Span(cursor, stop))
            remaining -= length
            budget -= length
            planned_today[day] = planned_today.get(day, 0) + length
            cursor = stop + rest
    return blocks, remaining


def remaining_work(task):
    value = task["remaining_minutes"]
    return task["estimated_minutes"] if value is None else value

