import asyncio
import json
import logging
import os
import sys
from datetime import datetime, timedelta, timezone
from urllib.parse import urlencode

import httpx

from .database import ApiError, Store
from .push import allowed_push_endpoint

logger = logging.getLogger("dingdong.worker")


def notification_link(job):
    kind = job["kind"]
    notice = job["notification_id"] or job["id"]
    if kind == "journal":
        return "/?" + urlencode({"view":"journal","day":job["calendar_date"],"notice":notice})
    if kind in {"task_due","task_overdue"}:
        return "/?" + urlencode({"view":"tasks","item":job["entity_id"],"notice":notice})
    if kind in {"event_start","work_start"}:
        return "/?" + urlencode({"view":"events","item":job["entity_id"],"notice":notice})
    return "/?" + urlencode({"view":"inbox","notice":notice})


class PushSender:
    def __init__(self):
        self.private_key = os.getenv("VAPID_PRIVATE_KEY", "").strip()
        self.subject = os.getenv("VAPID_SUBJECT", "").strip()
        if bool(self.private_key) != bool(self.subject):
            raise ValueError("VAPID_PRIVATE_KEY and VAPID_SUBJECT must be configured together")

    def send(self, job, device):
        if not allowed_push_endpoint(device["endpoint"]):
            return 400
        from requests import Session
        from pywebpush import WebPushException, webpush

        class NoRedirect(Session):
            def request(self, method, url, **kwargs):
                return super().request(method,url,**{**kwargs,"allow_redirects":False})

        # Keep personal titles and journal content out of the device lock screen.
        payload = {
            "title":"貼心鬼", "body":"你有一則新提醒。",
            "tag":f"{job['id']}-{job['generation']}", "url":notification_link(job),
        }
        try:
            with NoRedirect() as session:
                result = webpush(
                    subscription_info={"endpoint":device["endpoint"],"keys":{
                        "p256dh":device["p256dh"],"auth":device["auth_secret"]}},
                    data=json.dumps(payload,ensure_ascii=False),vapid_private_key=self.private_key,
                    vapid_claims={"sub":self.subject},ttl=900,timeout=8,requests_session=session,
                )
                return result.status_code
        except WebPushException as error:
            return error.response.status_code if error.response is not None else 0
        except (OSError,TypeError,ValueError):
            return 0


async def finish_job(store, job, state, *, error=None):
    now = datetime.now(timezone.utc)
    body = {"state":state,"lease":None,"lease_until":None,"last_error":error,"updated_at":now.isoformat()}
    if state == "pending":
        body["ready_at"] = (now + timedelta(minutes=2 ** job["attempts"])).isoformat()
    await store.fetch("PATCH","rest/v1/reminder_jobs",
        params={"id":f"eq.{job['id']}","lease":f"eq.{job['lease']}","state":"eq.sending"},
        body=body)


async def deliver_job(store, sender, job):
    devices = await store.rows("push_devices",filters={"owner_id":f"eq.{job['owner_id']}"},order="id.asc")
    if not devices:
        await finish_job(store,job,"no_device")
        return
    if not sender.private_key:
        await finish_job(store,job,"failed",error="vapid_unconfigured")
        return
    previous = await store.rows("push_deliveries",filters={
        "job_id":f"eq.{job['id']}","generation":f"eq.{job['generation']}"})
    outcomes = {row["device_id"]:row for row in previous}
    accepted = sum(bool(record["accepted_at"]) for record in previous)
    retryable = False
    for device in devices:
        prior = outcomes.get(device["id"],{})
        if prior.get("accepted_at") or prior.get("status_code") in {400,404,410}:
            continue
        try:
            status = await asyncio.to_thread(sender.send,job,device)
        except Exception:
            status = 0  # Provider details may contain an endpoint or key.
        now = datetime.now(timezone.utc).isoformat()
        success = 200 <= status < 300
        accepted += success
        retryable |= status in {0,408,425,429} or status>=500
        await store.fetch("POST","rest/v1/push_deliveries",
            params={"on_conflict":"job_id,generation,device_id"},
            prefer="resolution=merge-duplicates,return=representation",
            body={"job_id":job["id"],"generation":job["generation"],"device_id":device["id"],
                "device_label":device["label"],"accepted_at":now if success else None,
                "last_attempt_at":now,"attempt_count":prior.get("attempt_count",0)+1,"status_code":status})
        if status in {404,410}:
            await store.fetch("DELETE","rest/v1/push_devices",params={"id":f"eq.{device['id']}"})
    if retryable and job["attempts"] < 5:
        await finish_job(store,job,"pending",error="retryable_push_error")
    elif accepted:
        await finish_job(store,job,"accepted",error="partial_failure" if accepted < len(devices) else None)
    else:
        await finish_job(store,job,"failed",error="push_rejected")


async def run_once(store, sender):
    generated = await store.rpc("refresh_task_series")
    added = await store.rpc("enqueue_reminders")
    jobs = await store.rpc("claim_reminders",p_limit=12)
    failures = 0
    for job in jobs:
        try:
            await deliver_job(store,sender,job)
        except Exception:
            failures += 1
            logger.error("job %s will resume after its lease expires",job["id"])
    logger.info("recurrences=%s enqueued=%s processed=%s task_errors=%s",generated,added,len(jobs),failures)


async def main(once):
    secret = os.getenv("SUPABASE_SECRET_KEY","").strip()
    if not secret:
        raise ValueError("Configure SUPABASE_SECRET_KEY in the background service")
    sender = PushSender()
    async with httpx.AsyncClient(timeout=25) as client:
        store = Store(client,secret if secret.count(".")==2 else None,api_key=secret)
        while True:
            try:
                await run_once(store,sender)
            except ApiError as error:
                logger.error("scheduler API error: %s",error.code)
                if once:
                    return 1
            if once:
                return 0
            await asyncio.sleep(60)


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO,format="%(asctime)s %(levelname)s %(message)s")
    raise SystemExit(asyncio.run(main("--once" in sys.argv[1:])))
