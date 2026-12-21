import os
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Annotated
from uuid import UUID

import httpx
from fastapi import Depends, FastAPI, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import JSONResponse
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from fastapi.staticfiles import StaticFiles

from .assistant import ChatInput, Confirmation, GroqProvider, assistant_history, chat, rpc_row
from .database import ApiError, Store
from .lifestyle import lifestyle_router
from .year_review import review_router
from .models import Event, EventCreate, EventInvite, FriendCode, FriendRequest, FriendResponse, InviteResponse, Preferences, Task, TaskCreate


@asynccontextmanager
async def lifespan(app):
    async with httpx.AsyncClient(timeout=12) as client:
        app.state.http = client
        yield


app = FastAPI(title="DingDongGhost", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=[origin.strip() for origin in os.getenv("CORS_ORIGINS", "http://localhost:5173").split(",") if origin.strip()],
    allow_methods=["GET", "POST", "PUT", "DELETE"],
    allow_headers=["Authorization", "Content-Type"],
)
bearer = HTTPBearer(auto_error=False)


@app.middleware("http")
async def private_responses(request, call_next):
    response = await call_next(request)
    if os.getenv("FRONTEND_DIST") and request.url.path.startswith("/assets/") and response.status_code in (200, 304):
        response.headers["Cache-Control"] = "public, max-age=31536000, immutable"
    elif request.url.path != "/health":
        response.headers["Cache-Control"] = "no-store"
    return response


@app.exception_handler(ApiError)
async def api_error(_request, exc):
    headers = {"WWW-Authenticate": "Bearer"} if exc.status == 401 else None
    error = {"code":exc.code,"message":exc.message}
    if exc.retry_after is not None:
        error["retry_after"] = exc.retry_after
        headers = {**(headers or {}),"Retry-After":str(exc.retry_after)}
    return JSONResponse({"error":error},status_code=exc.status,headers=headers)


@app.exception_handler(RequestValidationError)
async def validation_error(_request, exc):
    fields = [".".join(str(part) for part in error["loc"]) for error in exc.errors()]
    return JSONResponse({"error": {"code": "invalid_input", "message": "請檢查輸入資料", "fields": fields}}, status_code=422)


async def authenticate(request: Request, credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)]):
    if not credentials:
        raise ApiError(401, "login_required", "請先登入")
    store = Store(request.app.state.http, credentials.credentials)
    return store, await store.identity()


Auth = Annotated[tuple[Store, UUID], Depends(authenticate)]


def eq(value):
    return f"eq.{value}"


def one(rows):
    if not rows:
        raise ApiError(404, "not_found", "找不到此資料")
    return rows[0]


@app.get("/health")
async def health():
    return {"status": "ok"}


@app.get("/me/profile")
async def profile(auth: Auth):
    store, user = auth
    return one(await store.rows("profiles", filters={"id": eq(user)}))


@app.get("/me/preferences")
async def preferences(auth: Auth):
    store, user = auth
    return one(await store.rows("user_preferences", filters={"user_id": eq(user)}))


@app.put("/me/preferences")
async def save_preferences(data: Preferences, auth: Auth):
    store, user = auth
    return await store.write("user_preferences", "PATCH", filters={"user_id": eq(user)}, body={**data.model_dump(mode="json"), "onboarded": True})


@app.get("/tasks")
async def tasks(auth: Auth):
    return await auth[0].rows("tasks", order="due_at.asc.nullslast,created_at.desc,id.asc")


@app.post("/tasks", status_code=201)
async def create_task(data: TaskCreate, auth: Auth):
    return await create_record("tasks",Task,data,auth)


async def create_record(table, schema, data, auth):
    store,user = auth
    body = data.model_dump(mode="json",exclude={"id"})
    if data.id is None:
        return await store.write(table,"POST",body=body)
    try:
        return await store.write(table,"POST",body={"id":str(data.id),**body})
    except ApiError as error:
        if error.code != "duplicate":
            raise
        existing = await store.rows(table,filters={"id":eq(data.id),"owner_id":eq(user)})
        if not existing:
            raise
        original = schema.model_validate({field:existing[0][field] for field in schema.model_fields})
        if original.model_dump() != data.model_dump(exclude={"id"}):
            raise
        return existing[0]


@app.put("/tasks/{item_id}")
async def edit_task(item_id: UUID, data: Task, auth: Auth):
    store, user = auth
    return await store.write("tasks", "PATCH", filters={"id": eq(item_id), "owner_id": eq(user)}, body=data.model_dump(mode="json"))


@app.delete("/tasks/{item_id}", status_code=204)
async def delete_task(item_id: UUID, auth: Auth):
    store, user = auth
    await store.write("tasks", "DELETE", filters={"id": eq(item_id), "owner_id": eq(user)})
    return Response(status_code=204)


@app.get("/events")
async def events(auth: Auth):
    return await auth[0].rows("events", order="start_at.asc,id.asc")


@app.post("/events", status_code=201)
async def create_event(data: EventCreate, auth: Auth):
    return await create_record("events",Event,data,auth)


@app.put("/events/{item_id}")
async def edit_event(item_id: UUID, data: Event, auth: Auth):
    store, user = auth
    return await store.write("events", "PATCH", filters={"id": eq(item_id), "owner_id": eq(user)}, body=data.model_dump(mode="json"))


@app.delete("/events/{item_id}", status_code=204)
async def delete_event(item_id: UUID, auth: Auth):
    store, user = auth
    await store.write("events", "DELETE", filters={"id": eq(item_id), "owner_id": eq(user)})
    return Response(status_code=204)


@app.get("/friends/search")
async def friend_search(code: FriendCode, auth: Auth):
    return one(await auth[0].rpc("find_friend", p_code=code))


@app.get("/friends")
async def friends(auth: Auth):
    return await auth[0].rpc("friend_list")


@app.get("/friends/requests")
async def friend_requests(auth: Auth):
    return await auth[0].rpc("friend_request_list")


@app.post("/friends/requests")
async def send_friend_request(data: FriendRequest, auth: Auth):
    return await auth[0].rpc("request_friend", p_code=data.friend_code)


@app.put("/friends/requests/{item_id}")
async def respond_friend_request(item_id: UUID, data: FriendResponse, auth: Auth):
    return await auth[0].rpc("respond_friend", p_id=str(item_id), p_accept=data.accept)


@app.post("/events/{item_id}/invitations")
async def share_event(item_id: UUID, data: EventInvite, auth: Auth):
    return await auth[0].rpc("invite_to_event", p_event=str(item_id), p_recipient=str(data.recipient_id))


@app.get("/invitations")
async def invitations(auth: Auth):
    return await auth[0].rpc("invitation_list")


@app.put("/invitations/{item_id}")
async def respond_invitation(item_id: UUID, data: InviteResponse, auth: Auth):
    return await auth[0].rpc("respond_invitation", p_id=str(item_id), p_action=data.action, p_allow_conflict=data.allow_conflict)


@app.get("/notifications")
async def notifications(auth: Auth):
    return await auth[0].rows("notifications", order="created_at.desc,id.asc")


@app.put("/notifications/{item_id}/read")
async def mark_read(item_id: UUID, auth: Auth):
    store, user = auth
    filters = {"id": eq(item_id), "recipient_id": eq(user)}
    row = one(await store.rows("notifications", filters=filters))
    if row["read_at"]:
        return row
    try:
        return await store.write("notifications", "PATCH", filters={**filters, "read_at": "is.null"}, body={"read_at": datetime.now(timezone.utc).isoformat()})
    except ApiError as exc:
        if exc.status != 404:
            raise
        return one(await store.rows("notifications", filters=filters))


@app.get("/activity")
async def activity(auth: Auth):
    return await auth[0].rows("activity_logs", order="occurred_at.desc,id.asc")


@app.get("/assistant/turns")
async def get_assistant_turns(auth: Auth):
    return await assistant_history(*auth)


@app.post("/assistant/turns")
async def send_assistant_message(data: ChatInput, auth: Auth):
    store, user = auth
    return await chat(store, user, data, GroqProvider(store.client))


@app.put("/assistant/turns/{item_id}")
async def resolve_assistant_message(item_id: UUID, data: Confirmation, auth: Auth):
    return rpc_row(await auth[0].rpc("resolve_assistant_turn", p_id=str(item_id), p_confirm=data.confirm))


@app.get("/work-blocks")
async def work_blocks(auth: Auth):
    store, user = auth
    return await store.rows("work_blocks", filters={"owner_id":eq(user),"status":"neq.cancelled"}, order="start_at.asc,id.asc")


app.include_router(lifestyle_router(Auth))
app.include_router(review_router(Auth))

if frontend_dist := os.getenv("FRONTEND_DIST"):
    # API routes take precedence. StaticFiles also prevents access outside the build.
    app.mount("/", GZipMiddleware(StaticFiles(directory=Path(frontend_dist), html=True), minimum_size=1024), name="frontend")

