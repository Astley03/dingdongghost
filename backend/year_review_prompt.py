"""Versioned, grounded narration for the annual review."""

import json
from typing import Literal

from pydantic import BaseModel, ConfigDict, ValidationError

from .database import ApiError

VERSION = "year_review_v1"
SYSTEM_PROMPT = """你是貼心鬼 DingDong 的年度回顧旁白編輯，版本 year_review_v1。
只用輸入的後端統計與允許的旁白選項。不要自行計算或補充數字、日期、關係、事件、情緒或心理判斷。
空白日記代表未知，行程經過不代表出席。資料缺少時選保守選項。語氣溫柔、俏皮、尊重當事人。
不可輸出私人文字、照片或分享文案。只輸出一個 JSON 物件，兩個欄位 effort 和 mood。
欄位值各自是該欄可用清單中的 id。不要新增欄位、數字或自由文字。"""

EFFORT = {
    "quiet": "今年還沒有足夠的努力紀錄。等你想記下來，貼心鬼就在這裡。",
    "steps": "每一次勾選都算數。貼心鬼的掌聲很小聲，但超認真。",
    "plans": "今年把一些想做的事放上了時間表。先寫下來，就有了可以回看的起點。",
    "changes": "有些計畫改了時間，紀錄也把這些轉彎留了下來。行事曆有時也需要伸個懶腰。",
}
MOOD = {
    "unknown": "今年沒有可統計的心情紀錄，心情小鬼先把這一頁留白。",
    "notes": "這些是你有留下記號的日子。每個小鬼，都替那天的心情留了一個位置。",
    "variety": "小鬼換過好幾種表情。還沒記下的日子，就留給那天的你。",
}


class Selection(BaseModel):
    model_config = ConfigDict(extra="forbid")
    effort: Literal["quiet", "steps", "plans", "changes"]
    mood: Literal["unknown", "notes", "variety"]


def options(stats, mood):
    effort = []
    if stats["completed_tasks"]:
        effort.append("steps")
    if stats["created_events"] or stats["work_blocks"]:
        effort.append("plans")
    if stats["postponements"]:
        effort.append("changes")
    feelings = ["notes"] if mood["mood_days"] else ["unknown"]
    if sum(count > 0 for count in mood["distribution"].values()) > 1:
        feelings.insert(0, "variety")
    return {"effort": effort or ["quiet"], "mood": feelings}


async def narration(stats, mood, provider=None):
    allowed = options(stats, mood)
    chosen = {section: choices[0] for section, choices in allowed.items()}
    source = "fallback"
    if provider and (allowed["effort"] != ["quiet"] or mood["mood_days"]):
        try:
            response = await provider.complete([
                {"role": "system", "content": SYSTEM_PROMPT},
                {"role": "user", "content": json.dumps({
                    "statistics": stats,
                    "mood_distribution": mood["distribution"],
                    "allowed": {section: {key: phrases[key] for key in allowed[section]}
                                for section, phrases in (("effort", EFFORT), ("mood", MOOD))},
                }, ensure_ascii=False)},
            ], [])
            result = Selection.model_validate_json(response.get("content")).model_dump()
            if all(value in allowed[section] for section, value in result.items()):
                chosen, source = result, "ai"
        except (ApiError, ValidationError, TypeError, AttributeError):
            pass
    return {"version": VERSION, "source": source, "effort": EFFORT[chosen["effort"]], "mood": MOOD[chosen["mood"]]}
