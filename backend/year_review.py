from asyncio import gather
from datetime import date, datetime
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import APIRouter, Path

from .assistant import GroqProvider
from .demo_2026 import demo_fixture
from .year_review_prompt import narration

MOODS = ("joyful", "good", "neutral", "low", "tired")
DEMO_YEAR = 2026


def _bounds(year, zone):
    return datetime(year, 1, 1, tzinfo=zone), datetime(year + 1, 1, 1, tzinfo=zone)


def _in_year(value, beginning, ending):
    return bool(value and beginning <= datetime.fromisoformat(value) < ending)


def _postponed(log):
    before = log["details_json"].get("before") or {}
    after = log["details_json"].get("after") or {}
    early, late = before.get("due_at"), after.get("due_at")
    return bool(early and late and datetime.fromisoformat(late) > datetime.fromisoformat(early)) or (
        after.get("status") == "postponed" and before.get("status") != "postponed"
    )


def summarize(data, year, zone, include_memories=False):
    beginning, ending = _bounds(year, zone)
    activity = [log for log in data["activity"] if _in_year(log["occurred_at"], beginning, ending)]
    task_activity = [log for log in activity if log["entity_type"] == "tasks"]
    status_ids = {"completed": set(), "cancelled": set()}
    for log in task_activity:
        before = log["details_json"].get("before") or {}
        after = log["details_json"].get("after") or {}
        status = after.get("status")
        if status in status_ids and before.get("status") != status:
            status_ids[status].add(log["entity_id"])
    event_ids = {row["id"] for row in data["events"] if _in_year(row["created_at"], beginning, ending)}
    event_ids.update(log["entity_id"] for log in activity
                     if log["entity_type"] == "events" and log["action"] == "insert")
    blocks = [row for row in data["work_blocks"] if _in_year(row["start_at"], beginning, ending)]
    completed = [row for row in blocks if row["status"] == "completed"]
    stats = {
        "completed_tasks": len(status_ids["completed"]),
        "cancelled_tasks": len(status_ids["cancelled"]),
        "postponements": sum(_postponed(log) for log in task_activity if log["action"] != "insert"),
        "created_events": len(event_ids),
        "work_blocks": len(blocks),
        "completed_blocks": len(completed),
        "worked_minutes": sum(row["worked_minutes"] for row in completed),
    }
    entries = sorted((row for row in data["journal"] if not row["skipped"]
                      and date.fromisoformat(row["entry_date"]).year == year), key=lambda row: row["entry_date"])
    distribution = dict.fromkeys(MOODS, 0)
    timeline = []
    for row in entries:
        if row["mood"] in distribution:
            distribution[row["mood"]] += 1
            timeline.append({"day": row["entry_date"], "mood": row["mood"]})
    changes = sum(before["mood"] != after["mood"] for before, after in zip(timeline, timeline[1:]))
    busiest = max(distribution.values())
    mood = {
        "journal_days": len(entries), "mood_days": len(timeline), "distribution": distribution,
        "timeline": timeline, "changes": changes,
        "most_recorded": [key for key, count in distribution.items() if count and count == busiest],
    }
    memories = []
    if include_memories:
        candidates = []
        for row in entries:
            paths = row.get("photo_paths") or []
            original = (row.get("final_text") or row.get("original_text") or "").strip()
            if paths or original:
                candidates.append({"id": row["entry_date"], "day": row["entry_date"], "excerpt": original[:180],
                                   "photo_paths": paths[:2], "kind": "journal"})
        tasks = {row["id"]: row["title"] for row in data.get("tasks", [])}
        task_highlights = {}
        for log in task_activity:
            identifier = log["entity_id"]
            if identifier in tasks and identifier in status_ids["completed"] and _completed_change(log):
                day = datetime.fromisoformat(log["occurred_at"]).astimezone(zone).date().isoformat()
                task_highlights[identifier] = {"id": identifier, "day": day, "excerpt": tasks[identifier],
                                               "photo_paths": [], "kind": "completed_task"}
        task_picks = sorted(task_highlights.values(), key=lambda row: row["day"], reverse=True)[:2]
        selected = sorted(candidates, key=lambda row: (bool(row["photo_paths"]), row["day"]), reverse=True)[:6 - len(task_picks)]
        selected.extend(task_picks)
        memories = sorted(selected, key=lambda row: row["day"])
    goals = [{key: row[key] for key in ("id", "target_year", "title", "progress")}
             for row in data["goals"] if row["target_year"] in {year, year + 1}]
    return {"year": year, "display_name": data["display_name"], "stats": stats, "mood": mood,
            "memories": memories, "goals": goals}


def _completed_change(log):
    details = log["details_json"]
    return ((details.get("after") or {}).get("status") == "completed"
            and (details.get("before") or {}).get("status") != "completed")


async def read_year(store, owner, year, memories):
    owner_filter = {"owner_id": f"eq.{owner}"}
    prefs, profiles = await gather(
        store.rows("user_preferences", filters={"user_id": f"eq.{owner}", "select": "timezone"}),
        store.rows("profiles", filters={"id": f"eq.{owner}", "select": "display_name"}),
    )
    try:
        zone = ZoneInfo(prefs[0]["timezone"] if prefs else "Asia/Taipei")
    except (ValueError, ZoneInfoNotFoundError):
        zone = ZoneInfo("Asia/Taipei")
    lower, upper = (value.isoformat() for value in _bounds(year, zone))
    def scoped(field):
        return {"and": f"({field}.gte.{lower},{field}.lt.{upper})"}
    journal_select = "entry_date,mood,skipped"
    if memories:
        journal_select += ",original_text,final_text,photo_paths"
    logs, events, blocks, journal, goals = await gather(
        store.rows("activity_logs", order="occurred_at.asc,id.asc", filters={
            "actor_id": f"eq.{owner}", "entity_type": "in.(tasks,events)", **scoped("occurred_at"),
            "select": "entity_id,entity_type,action,occurred_at,details_json",
        }),
        store.rows("events", order="created_at.asc,id.asc", filters={
            **owner_filter, **scoped("created_at"), "select": "id,created_at",
        }),
        store.rows("work_blocks", order="start_at.asc,id.asc", filters={
            **owner_filter, **scoped("start_at"), "select": "start_at,status,worked_minutes",
        }),
        store.rows("journal_entries", order="entry_date.asc", filters={
            **owner_filter, "and": f"(entry_date.gte.{year}-01-01,entry_date.lt.{year + 1}-01-01)",
            "select": journal_select,
        }),
        store.rows("annual_goals", order="target_year.asc,created_at.asc,id.asc", filters={
            **owner_filter, "target_year": f"in.({year},{year + 1})", "select": "id,target_year,title,progress",
        }),
    )
    tasks = []
    if memories:
        ids = list(dict.fromkeys(log["entity_id"] for log in reversed(logs)
                                 if log["entity_type"] == "tasks" and _completed_change(log)))[:12]
        if ids:
            tasks = await store.rows("tasks", filters={**owner_filter, "id": "in.(" + ",".join(ids) + ")",
                                                      "select": "id,title"})
    data = {"display_name": profiles[0]["display_name"] if profiles else "貼心鬼使用者",
            "activity": logs, "events": events, "work_blocks": blocks, "journal": journal, "goals": goals,
            "tasks": tasks}
    return summarize(data, year, zone, memories)


def review_router(auth_type):
    router = APIRouter()
    year_path = Path(ge=1900, le=2299)

    @router.get("/year-review/{year}")
    async def personal_review(auth: auth_type, year: int = year_path, memories: bool = False):
        review = await read_year(*auth, year, memories)
        review["narration"] = await narration(review["stats"], review["mood"])
        return review

    @router.post("/year-review/{year}/narration")
    async def review_narration(auth: auth_type, year: int = year_path):
        review = await read_year(*auth, year, False)
        return await narration(review["stats"], review["mood"], GroqProvider(auth[0].client))

    @router.get("/demo/2026/review")
    async def demo_review():
        result = summarize(demo_fixture(), DEMO_YEAR, ZoneInfo("Asia/Taipei"), True)
        result["narration"] = await narration(result["stats"], result["mood"])
        return result

    @router.get("/demo/2026/workspace")
    async def demo_workspace():
        return demo_fixture()

    return router
