import asyncio

from backend.push import allowed_push_endpoint
from backend.worker import deliver_job, notification_link


class RecordingStore:
    def __init__(self, previous=()):
        self.previous = previous
        self.requests = []

    async def rows(self, table, **kwargs):
        if table == "push_deliveries":
            return list(self.previous)
        return [{"id":"apple","label":"iPhone"},{"id":"android","label":"Android"}]

    async def fetch(self, method, path, **kwargs):
        self.requests.append((method,path,kwargs))


class FakeSender:
    private_key = "configured"

    def __init__(self, results):
        self.results = results
        self.devices = []

    def send(self, job, device):
        self.devices.append(device["id"])
        return self.results[device["id"]]


JOB = {"id":"job","owner_id":"owner","attempts":1,"generation":0,"lease":"lease",
    "kind":"task_overdue","entity_id":"task","notification_id":"notice"}


def test_retry_only_failed_device_and_expired_cleanup():
    first = RecordingStore()
    sender = FakeSender({"apple":201,"android":503})
    asyncio.run(deliver_job(first,sender,JOB))
    assert sender.devices == ["apple","android"]
    assert first.requests[-1][2]["body"]["state"] == "pending"
    assert first.requests[-1][2]["params"]["lease"] == "eq.lease"
    accepted = next(row[2]["body"] for row in first.requests if row[2]["body"].get("device_id") == "apple")

    second = RecordingStore([accepted])
    sender = FakeSender({"android":410})
    asyncio.run(deliver_job(second,sender,{**JOB,"attempts":2}))
    assert sender.devices == ["android"]
    assert ("DELETE","rest/v1/push_devices",{"params":{"id":"eq.android"}}) in second.requests
    assert second.requests[-1][2]["body"]["state"] == "accepted"


def test_push_only_uses_supported_https_origins():
    assert allowed_push_endpoint("https://web.push.apple.com/some-subscription")
    assert allowed_push_endpoint("https://fcm.googleapis.com/fcm/send/some-subscription")
    assert not allowed_push_endpoint("http://fcm.googleapis.com/push")
    assert not allowed_push_endpoint("https://fcm.googleapis.com@elsewhere.invalid/push")
    assert not allowed_push_endpoint("https://elsewhere.invalid/push")


def test_related_item_notifications():
    assert notification_link(JOB) == "/?view=tasks&item=task&notice=notice"
    assert notification_link({**JOB,"kind":"journal","calendar_date":"2026-12-20"}) == "/?view=journal&day=2026-12-20&notice=notice"
