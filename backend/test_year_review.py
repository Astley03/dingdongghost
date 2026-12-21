import asyncio
from pathlib import Path
from uuid import UUID
from zoneinfo import ZoneInfo

from fastapi.testclient import TestClient

from backend.database import ApiError
from backend.demo_2026 import PHOTO_NAMES, demo_fixture
from backend.main import app, authenticate
from backend.year_review import read_year, summarize
from backend.year_review_prompt import narration

ZONE = ZoneInfo("Asia/Taipei")


def test_demo_counts_history_and_photo_assets_are_reproducible():
    fixture = demo_fixture()
    assert fixture == demo_fixture()
    assert {key: len(fixture[key]) for key in
            ("tasks", "events", "work_blocks", "series", "journal", "goals", "activity")} == {
        "tasks": 67, "events": 35, "work_blocks": 20, "series": 8, "journal": 50, "goals": 5, "activity": 278
    }
    for kind in ("tasks", "events", "work_blocks", "goals"):
        for row in fixture[kind]:
            logs = [log for log in fixture["activity"] if log["entity_id"] == row["id"]]
            assert logs[0]["action"] == "insert"
            assert logs[-1]["details_json"]["after"] == {key: value for key, value in row.items()
                                                        if key not in {"title", "description"}}
    paths = {path for row in fixture["journal"] for path in row["photo_paths"]}
    assert paths == {f"/demo-photos/{name}.webp" for name in PHOTO_NAMES}
    for path in paths:
        assert (Path(__file__).parents[1] / "frontend/public" / path[1:]).is_file()
    review = summarize(fixture, 2026, ZONE, include_memories=True)
    assert review["stats"] == {"completed_tasks": 45, "cancelled_tasks": 4,
                               "postponements": 4, "created_events": 35, "work_blocks": 20,
                               "completed_blocks": 18, "worked_minutes": 900}
    assert review["mood"]["journal_days"] == 50
    assert review["mood"]["mood_days"] == 49
    assert review["mood"]["distribution"] == {"joyful": 7, "good": 14, "neutral": 13, "low": 7, "tired": 8}
    assert all(row["attendance"] == "unknown" for row in fixture["events"])
    assert not any(event["title"] in str(review["memories"]) for event in fixture["events"])
    assert all("attendance" not in row for row in review["memories"])
    assert len(review["memories"]) == 6


def test_empty_year_and_real_privacy_defaults():
    data = demo_fixture()
    result = summarize(data, 2025, ZONE)
    assert set(result["stats"].values()) == {0}
    assert result["mood"]["most_recorded"] == []
    assert result["mood"]["timeline"] == []
    assert summarize(data, 2026, ZONE)["memories"] == []


def test_private_review_scopes_all_reads_uses_audit_and_requires_opt_in_for_content():
    owner = UUID("53000000-0000-4000-8000-000000000001")

    class Store:
        async def rows(self, table, *, filters, order=None):
            field = {"profiles": "id", "activity_logs": "actor_id", "user_preferences": "user_id"}.get(table, "owner_id")
            assert filters[field] == f"eq.{owner}"
            if table == "journal_entries":
                assert filters["select"] == "entry_date,mood,skipped"
            if table == "activity_logs":
                return [{
                    "entity_id": "task", "entity_type": "tasks", "occurred_at": "2026-01-01T00:00:00+08:00",
                    "action": "rescheduled", "details_json": {
                        "before": {"due_at": "2026-01-02T00:00:00+08:00"},
                        "after": {"due_at": "2026-01-03T00:00:00+08:00"},
                    },
                }]
            return []

    result = asyncio.run(read_year(Store(), owner, 2026, False))
    assert result["stats"]["postponements"] == 1
    assert result["memories"] == []


def test_demo_http_reload_no_auth_or_business_mutations():
    async def forbid_real_auth():
        raise AssertionError("Demo contacted the real account dependency")

    app.dependency_overrides[authenticate] = forbid_real_auth
    try:
        with TestClient(app) as client:
            response = client.get("/demo/2026/workspace", headers={"Authorization": "Bearer a-real-account-token"})
            assert response.status_code == 200
            assert response.json() == client.get("/demo/2026/workspace").json()
            assert client.get("/demo/2026/review").json()["stats"]["completed_tasks"] == 45
            for method in ("post", "put", "delete"):
                assert getattr(client, method)("/demo/2026/workspace").status_code == 405
    finally:
        app.dependency_overrides.pop(authenticate, None)
    with TestClient(app) as client:
        assert client.get("/year-review/2026").status_code == 401
        assert client.post("/year-review/2026/narration").status_code == 401


def test_narration_rejects_ungrounded_ids_free_text_numbers_and_provider_failure():
    class Provider:
        def __init__(self, answer):
            self.answer = answer
            self.calls = 0

        async def complete(self, messages, tools):
            self.calls += 1
            assert tools == []
            assert "photo_paths" not in str(messages)
            assert "校園交通觀察" not in str(messages)
            if self.answer is None:
                raise ApiError(503, "model_busy", "provider unavailable")
            return {"content": self.answer}

    fixture = demo_fixture()
    populated = summarize(fixture, 2026, ZONE)
    empty = summarize(fixture, 2025, ZONE)

    def invoke(data, provider):
        return asyncio.run(narration(data["stats"], data["mood"], provider))

    unused = Provider('{"effort":"steps","mood":"variety"}')
    assert invoke(empty, unused)["source"] == "fallback"
    assert unused.calls == 0
    good = invoke(populated, Provider('{"effort":"changes","mood":"variety"}'))
    assert good["source"] == "ai"
    for unsupported in ('{"effort":"quiet","mood":"variety"}', '{"effort":"steps","mood":"開心地去了三次"}',
                        '{"effort":"steps","mood":"variety","tasks":999}', None):
        actual = invoke(populated, Provider(unsupported))
        assert actual["source"] == "fallback"
        assert "999" not in actual["effort"]
