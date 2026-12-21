"""Deterministic read-only fixture. No database credentials or writes are used."""

from datetime import datetime, timedelta
from uuid import NAMESPACE_URL, uuid5


AS_OF = "2026-12-21T18:00:00+08:00"
PHOTO_NAMES = (
    "library", "breakfast", "afternoon-rain", "report", "dinner",
    "coast", "campus", "tea", "walk", "year-end",
)
PHOTO_NOTES = (
    "去圖書館整理資料，把要讀的章節分開標記。",
    "留了時間吃早餐，今天的麵包烤得剛好。",
    "午後下雨，提早回家，讀了幾頁書。",
    "期末報告完成了。把檔案備份好之後，才發現忘記喝水。",
    "把晚餐的餐桌拍下來。想留一張今天的照片。",
    "在海邊散步，找了一顆圓圓的石頭。",
    "開學後第一次經過這個轉角，樹影很好看。",
    "下午泡了茶，寫下一件想完成的小事。",
    "走到河堤時天色開始變紫，慢慢走回家。",
    "寫下明年想讀的書，把今年的紙本筆記收好。",
)


def stamp(month, day, hour=9, minute=0):
    return f"2026-{month:02d}-{day:02d}T{hour:02d}:{minute:02d}:00+08:00"


def key(group, name):
    return str(uuid5(NAMESPACE_URL, f"dingdongghost/demo-2026/{group}/{name}"))


def demo_fixture():
    owner = key("profile", "qing")
    data = {"display_name": "小晴", "timezone": "Asia/Taipei", "as_of": AS_OF, "owner_id": owner,
            "tasks": [], "events": [], "work_blocks": [], "series": [], "journal": [], "goals": [], "activity": []}

    def log(kind, when, action, before, after):
        entity = (after if after is not None else before)["id"]
        strip = lambda row: {k: v for k, v in row.items() if k not in {"title", "description"}} if row else None
        data["activity"].append({
            "id": key("activity", len(data["activity"])), "actor_id": owner, "entity_type": kind, "entity_id": entity,
            "action": action, "occurred_at": when, "details_json": {"before": strip(before), "after": strip(after)},
        })

    def create(kind, name, title, when, **values):
        row = {"id": key(kind, name), "owner_id": owner, "title": title, "description": "", "created_at": when, **values}
        data[kind].append(row)
        log(kind, when, "insert", None, row)
        return row

    def change(kind, row, when, **values):
        before = row.copy()
        row.update(values)
        action = values.get("status") if before.get("status") != row.get("status") else None
        if action not in {"completed", "cancelled", "postponed"}:
            action = "rescheduled" if any(before.get(field) != row.get(field)
                                          for field in ("start_at", "end_at", "due_at")) else "updated"
        log(kind, when, action, before, row)

    def task(name, title, when, due, *, minutes=None, series_id=None):
        return create("tasks", name, title, when, due_at=due, status="planned", priority="normal",
                      estimated_minutes=minutes, remaining_minutes=minutes, series_id=series_id)

    def block(name, target, created, start, minutes, worked=0, *, cancelled=False):
        start_time = datetime.fromisoformat(start)
        end = start_time + timedelta(minutes=minutes)
        row = create("work_blocks", name, "AI 排程 · " + target["title"], created, task_id=target["id"],
                     start_at=start, end_at=end.isoformat(), status="planned", worked_minutes=0)
        if worked:
            change("work_blocks", row, end.isoformat(), status="completed", worked_minutes=worked)
            change("tasks", target, end.isoformat(), remaining_minutes=target["remaining_minutes"] - worked)
        if cancelled:
            change("work_blocks", row, (start_time - timedelta(days=1)).isoformat(), status="cancelled")

    report = task("report", "期末報告：整理校園交通觀察", stamp(6, 2), stamp(6, 22, 18), minutes=150)
    for n, (day, worked) in enumerate(((6, 45), (10, 55), (18, 50))):
        block(f"report-{n}", report, stamp(6, 4), stamp(6, day, 19), 60, worked)
    change("tasks", report, stamp(6, 19, 19), status="completed")
    delayed = task("delayed", "閱讀心得改期", stamp(9, 3), stamp(9, 11, 21), minutes=90)
    block("old-reading", delayed, stamp(9, 5), stamp(9, 11, 18), 90, cancelled=True)
    change("tasks", delayed, stamp(9, 10, 12), status="postponed", due_at=stamp(9, 19, 21))
    block("new-reading", delayed, stamp(9, 10, 13), stamp(9, 17, 18), 90, 90)
    change("tasks", delayed, stamp(9, 18, 19), status="completed")
    task("overdue", "歸還借閱資料（逾期未完成）", stamp(12, 4), stamp(12, 14, 18))
    cancelled = task("cancelled", "取消校外採訪", stamp(6, 1), stamp(6, 28))
    change("tasks", cancelled, stamp(6, 16), status="cancelled")

    projects = ("閱讀課程筆記", "整理書桌照片", "練習簡報", "準備課堂討論", "收集學期資料")
    for month in range(1, 13):
        for index in range(3):
            when = stamp(month, 2 + 2 * index)
            row = task(f"{month}-{index}", projects[(month + index) % len(projects)],
                       when, stamp(month, 16 + index, 21), minutes=60 if index == 0 else None)
            if index == 0:
                block(f"monthly-{month}", row, stamp(month, 4), stamp(month, 9, 16), 60, 45)
            if index == 1 and month in {3, 7, 11}:
                change("tasks", row, stamp(month, 12), due_at=stamp(month, 22, 21))
            if index == 2 and month in {2, 8, 12}:
                change("tasks", row, stamp(month, 13), status="cancelled")
            elif index != 2 or month % 2 == 0:
                change("tasks", row, stamp(month, 16), status="completed")

    for index, title in enumerate(("繳房租", "繳電信帳單", "更新圖書借閱", "備份課堂檔案",
                                    "核對生活費", "檢查通勤卡", "整理課程資料", "清點文具")):
        month = 1 + index
        series = create("series", index, title, stamp(month, 1), every=1, unit="month",
                        anchor_local=stamp(month, 7, 12)[:19], until_local=stamp(month + 2, 7, 12)[:19],
                        timezone="Asia/Taipei", active=True)
        for occurrence_month in range(month, month + 3):
            row = task(f"series-{index}-{occurrence_month}", title, stamp(occurrence_month, 1, 10),
                       stamp(occurrence_month, 7, 12), series_id=series["id"])
            if occurrence_month != month + 1:
                change("tasks", row, stamp(occurrence_month, 6), status="completed")

    for month in (3, 8, 12):
        target = task(f"work-extra-{month}", "整理學期閱讀清單", stamp(month, 2), stamp(month, 29), minutes=75)
        block(f"extra-{month}", target, stamp(month, 3), stamp(month, 25, 15), 75,
              60 if month != 12 else 0)

    event_types = ("學校小組會議", "校園課程", "朋友聚餐", "週末散步")
    for index in range(35):
        month, slot = divmod(index, 3)
        month += 1
        day = 8 + slot * 5
        start = datetime.fromisoformat(stamp(month, day, 22 if index == 17 else 13))
        end = start + timedelta(hours=5 if index == 17 else 2)
        create("events", index, "跨日行程：週末校外活動" if index == 17 else event_types[index % 4],
               stamp(month, 2 + slot), status="planned", start_at=start.isoformat(), end_at=end.isoformat(),
               location="", attendance="unknown")

    moods = ("joyful", "good", "neutral", "low", "tired", "good", "neutral")
    photo_months = {month: index for index, month in enumerate((1, 2, 4, 6, 7, 8, 9, 10, 11, 12))}
    for month in range(1, 13):
        days = (4, 10, 19, 21, 26) if month in {3, 10} else (4, 10, 19, 21)
        for slot, day in enumerate(days):
            photo = photo_months.get(month) if slot == 3 else None
            notes = PHOTO_NOTES[photo] if photo is not None else ""
            if (month, day) in {(2, 10), (8, 4), (10, 26)}:
                notes = "忙完手邊的事，留了半小時整理筆記。"
            mood = None if (month, day) == (10, 26) else moods[(month + slot * 2) % len(moods)]
            row = {"id": key("journal", f"{month}-{day}"), "owner_id": owner,
                   "entry_date": stamp(month, day)[:10], "mood": mood, "original_text": notes, "final_text": "",
                   "photo_paths": [f"/demo-photos/{PHOTO_NAMES[photo]}.webp"] if photo is not None else [],
                   "skipped": False, "created_at": stamp(month, day, 17)}
            data["journal"].append(row)
            log("journal_entries", row["created_at"], "insert", None, row)

    for index, (title, year, progress, notes) in enumerate((
        ("完成期末報告", 2026, 100, "整理完資料，也留下最後的版本。"),
        ("記下 60 天生活", 2026, 80, "感到疲憊時，只選一個小鬼也可以。"),
        ("讀完 6 本書", 2026, 50, "目前讀完三本。"),
        ("開始練習攝影", 2027, 0, "給未來的自己：先從拍下每天的一束光開始。"),
        ("每月去一次圖書館", 2027, 0, "讀得慢也沒關係。"),
    )):
        when = stamp(1, 5) if year == 2026 else stamp(12, 20)
        goal = create("goals", index, title, when, target_year=year, progress=0, notes=notes)
        if progress:
            change("goals", goal, stamp(12, 20), progress=progress)

    data["activity"].sort(key=lambda entry: entry["occurred_at"])
    return data
