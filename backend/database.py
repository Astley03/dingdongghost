import os
from pathlib import Path
from uuid import UUID

import httpx
from dotenv import load_dotenv

load_dotenv(Path(__file__).with_name(".env"))
load_dotenv(Path(__file__).resolve().parents[1] / ".env")


class ApiError(Exception):
    def __init__(self, status: int, code: str, message: str, retry_after: int | None = None):
        self.status = status
        self.code = code
        self.message = message
        self.retry_after = retry_after


class Store:
    def __init__(self, client: httpx.AsyncClient, token: str | None, *, api_key: str | None = None):
        self.client = client
        self.url = os.getenv("SUPABASE_URL", "").rstrip("/")
        key = api_key if api_key is not None else os.getenv("SUPABASE_PUBLISHABLE_KEY", "")
        if not self.url or not key:
            raise ApiError(503, "unconfigured", "伺服器尚未設定 Supabase")
        self.headers = {"apikey": key}
        if token:
            self.headers["Authorization"] = f"Bearer {token}"

    async def fetch(self, method, path, *, params=None, body=None, prefer="return=representation"):
        try:
            response = await self.client.request(
                method, f"{self.url}/{path}", params=params, json=body,
                headers={**self.headers, "Prefer": prefer},
            )
        except httpx.RequestError:
            raise ApiError(503, "upstream_unavailable", "暫時無法連線，請稍後再試") from None
        if path == "auth/v1/user" and response.status_code in (400, 401, 403):
            raise ApiError(401, "invalid_session", "登入已失效，請重新登入")
        if response.is_error:
            try:
                payload = response.json()
            except ValueError:
                payload = {}
            code = payload.get("code")
            if code in {"PGRST202","PGRST205","42P01"} and ("assistant" in path or "work_blocks" in path):
                raise ApiError(503, "assistant_schema_pending", "請先套用第二批 A 資料庫 migration")
            if code in {"PT401", "PT403", "PT404", "PT409"}:
                error_code = "schedule_conflict" if payload.get("details") == "schedule_conflict" else "database_rule"
                raise ApiError(int(code[2:]), error_code, payload["message"])
            if response.status_code in (401, 403):
                raise ApiError(response.status_code, "forbidden", "沒有此操作的權限")
            if response.status_code == 409:
                raise ApiError(409, "duplicate", "資料已存在或目前狀態不允許此操作")
            if response.status_code == 400 and code in {"23514", "23502", "22P02"}:
                raise ApiError(422, "invalid_input", "資料未通過資料庫驗證")
            raise ApiError(503, "upstream_error", "資料服務暫時無法完成此操作")
        return response.json() if response.content else None

    async def identity(self) -> UUID:
        user = await self.fetch("GET", "auth/v1/user")
        try:
            return UUID(user["id"])
        except (TypeError, KeyError, ValueError):
            raise ApiError(401, "invalid_session", "登入已失效，請重新登入") from None

    async def rows(self, table, *, filters=None, order=None):
        params = dict(filters or {})
        if order:
            params["order"] = order
        page_size = 500
        offset = 0
        rows = []
        while True:
            page = await self.fetch("GET", f"rest/v1/{table}", params={**params, "limit": page_size, "offset": offset})
            rows.extend(page)
            if len(page) < page_size:
                return rows
            offset += len(page)

    async def write(self, table, method, *, filters=None, body=None):
        result = await self.fetch(method, f"rest/v1/{table}", params=filters, body=body)
        if not result:
            raise ApiError(404, "not_found", "找不到可操作的資料")
        return result[0]

    async def rpc(self, name, **params):
        return await self.fetch("POST", f"rest/v1/rpc/{name}", body=params)

