import json

import httpx
import pytest
from fastapi.testclient import TestClient

from backend.main import app

A = "10000000-0000-4000-8000-000000000001"
B = "10000000-0000-4000-8000-000000000002"
ITEM = "20000000-0000-4000-8000-000000000001"
AUTH = {"Authorization": "Bearer token-a"}


@pytest.fixture
def api_client(monkeypatch):
    monkeypatch.setenv("SUPABASE_URL", "https://local-test.invalid")
    monkeypatch.setenv("SUPABASE_PUBLISHABLE_KEY", "test-publishable")
    calls = []
    results = []

    def upstream(request):
        assert request.headers["apikey"] == "test-publishable"
        calls.append(request)
        if request.url.path == "/auth/v1/user":
            if request.headers["Authorization"] == "Bearer token-a":
                return httpx.Response(200, json={"id": A})
            return httpx.Response(401, json={"message": "invalid token"})
        assert request.headers["Authorization"] == "Bearer token-a"
        return results.pop(0)

    with TestClient(app) as client:
        original = app.state.http
        app.state.http = httpx.AsyncClient(transport=httpx.MockTransport(upstream))
        try:
            yield client, calls, results
        finally:
            client.portal.call(app.state.http.aclose)
            app.state.http = original


def test_health(api_client):
    client, calls, _ = api_client
    assert client.get("/health").json() == {"status": "ok"}
    assert calls == []


@pytest.mark.parametrize("path", ["/tasks", "/events", "/notifications", "/me/preferences", "/invitations", "/activity",
                                  "/assistant/turns", "/work-blocks", "/journal", "/reminders", "/series",
                                  "/push/devices", "/annual-goals"])
def test_unauthenticated(api_client, path):
    client, calls, _ = api_client
    response = client.get(path)
    assert response.status_code == 401
    assert response.headers["cache-control"] == "no-store"
    assert calls == []


def test_invalid_token_never_queries_data(api_client):
    client, calls, _ = api_client
    response = client.get("/events", headers={"Authorization": "Bearer invalid"})
    assert response.status_code == 401
    assert [req.url.path for req in calls] == ["/auth/v1/user"]


@pytest.mark.parametrize(("path", "payload"), [
    ("/tasks", {"title": "工作", "owner_id": B}),
    ("/tasks", {"title": "  "}),
    ("/tasks", {"title": "工作", "remaining_minutes": -1}),
    ("/events", {"title": "會議", "start_at": "2030-01-01T10:00", "end_at": "2030-01-01T11:00"}),
    ("/events", {"title": "會議", "start_at": "2030-01-01T11:00+08:00", "end_at": "2030-01-01T10:00+08:00"}),
])
def test_bad_input_never_writes(api_client, path, payload):
    client, calls, _ = api_client
    response = client.post(path, headers=AUTH, json=payload)
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "invalid_input"
    assert [req.url.path for req in calls] == ["/auth/v1/user"]


@pytest.mark.parametrize("resource", ["events", "tasks"])
def test_write_is_scoped_to_identity(api_client, resource):
    client, calls, results = api_client
    results.append(httpx.Response(200, json=[]))
    response = client.delete(f"/{resource}/{ITEM}", headers=AUTH)
    assert response.status_code == 404
    assert calls[-1].url.params["owner_id"] == f"eq.{A}"
    assert calls[-1].url.params["id"] == f"eq.{ITEM}"


def test_task_success_returns_database_representation(api_client):
    client, calls, results = api_client
    stored = {"id": ITEM, "owner_id": A, "title": "報告", "status": "planned"}
    results.append(httpx.Response(201, json=[stored]))
    response = client.post("/tasks", headers=AUTH, json={"title": " 報告 "})
    assert response.status_code == 201
    assert response.json() == stored
    assert b"owner_id" not in calls[-1].content


def test_same_task_create_can_be_retried_after_lost_response(api_client):
    client,calls,results = api_client
    stored = {"id":ITEM,"owner_id":A,"title":"測試報告","description":"","priority":"normal",
              "status":"planned","due_at":"2026-12-19T17:00:00+00:00","estimated_minutes":None,"remaining_minutes":None}
    results.extend([httpx.Response(409,json={"code":"23505"}),httpx.Response(200,json=[stored])])
    response = client.post("/tasks",headers=AUTH,json={"id":ITEM,"title":"測試報告","due_at":"2026-12-20T01:00:00+08:00"})
    assert response.status_code == 201
    assert response.json() == stored
    assert calls[-1].url.params["owner_id"] == f"eq.{A}"


def test_retry_never_overwrites_a_different_task(api_client):
    client,_,results = api_client
    results.extend([httpx.Response(409,json={"code":"23505"}),httpx.Response(200,json=[{
        "id":ITEM,"owner_id":A,"title":"已修改的待辦","description":"","priority":"normal","status":"planned",
        "due_at":None,"estimated_minutes":None,"remaining_minutes":None}])])
    response = client.post("/tasks",headers=AUTH,json={"id":ITEM,"title":"舊的標題"})
    assert response.status_code == 409


def test_journal_mood_only_is_saved_as_authenticated_owner(api_client):
    client,calls,results = api_client
    results.extend([httpx.Response(200,json=[]),httpx.Response(201,json=[{"id":ITEM,"mood":"good"}])])
    response = client.put("/journal/2026-12-20",headers=AUTH,json={"mood":"good"})
    assert response.status_code == 200
    assert response.json()["mood"] == "good"
    assert "owner_id" not in json.loads(calls[-1].content)
    assert calls[-2].url.params["owner_id"] == f"eq.{A}"


def test_conflict_is_actionable_and_never_succeeds_silently(api_client):
    client, calls, results = api_client
    results.append(httpx.Response(409, json={"code": "PT409", "message": "時間衝突", "details": "schedule_conflict"}))
    response = client.put(f"/invitations/{ITEM}", headers=AUTH, json={"action": "accept"})
    assert response.status_code == 409
    assert response.json()["error"]["code"] == "schedule_conflict"
    assert calls[-1].url.path == "/rest/v1/rpc/respond_invitation"
    assert b'"p_allow_conflict":false' in calls[-1].content


def test_database_failure_surfaces_error(api_client):
    client, _, results = api_client
    results.append(httpx.Response(502, text="Bad Gateway"))
    response = client.get("/events", headers=AUTH)
    assert response.status_code == 503
    assert response.json()["error"]["code"] == "upstream_error"


def test_notification_read_retries_are_idempotent(api_client):
    client, calls, results = api_client
    stored = {"id": ITEM, "recipient_id": A, "read_at": "2030-01-01T00:00:00+00:00"}
    results.append(httpx.Response(200, json=[stored]))
    response = client.put(f"/notifications/{ITEM}/read", headers=AUTH)
    assert response.json() == stored
    assert calls[-1].method == "GET"


def test_assistant_confirmation_passes_only_explicit_id_and_intent(api_client):
    client, calls, results = api_client
    results.append(httpx.Response(200, json={"id": ITEM, "state": "applied"}))
    response = client.put(f"/assistant/turns/{ITEM}", headers=AUTH, json={"confirm": True})
    assert response.json()["state"] == "applied"
    assert calls[-1].url.path == "/rest/v1/rpc/resolve_assistant_turn"
    assert json.loads(calls[-1].content) == {"p_id": ITEM, "p_confirm": True}


def test_assistant_schema_error_is_distinct_from_connection_errors(api_client):
    client, _, results = api_client
    results.append(httpx.Response(404, json={"code": "PGRST205"}))
    response = client.get("/work-blocks", headers=AUTH)
    assert response.status_code == 503
    assert response.json()["error"]["code"] == "assistant_schema_pending"

