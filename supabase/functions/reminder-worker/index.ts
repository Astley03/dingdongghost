import { timingSafeEqual } from "node:crypto";
import webPush from "npm:web-push@3.6.7";

type Job = {
  id: string;
  owner_id: string;
  notification_id: string | null;
  entity_id: string | null;
  calendar_date: string | null;
  kind: string;
  generation: number;
  attempts: number;
  lease: string;
};

type Device = { id: string; endpoint: string; p256dh: string; auth_secret: string; label: string };
type Delivery = { device_id: string; accepted_at: string | null; status_code: number; attempt_count: number };
type Filters = Record<string, string>;

const encoder = new TextEncoder();
const terminal = new Set([400, 404, 410]);
const retryable = new Set([0, 408, 425, 429]);

function notificationLink(job: Job) {
  const params = new URLSearchParams();
  switch (job.kind) {
    case "journal":
      params.set("view", "journal");
      if (job.calendar_date) params.set("day", job.calendar_date);
      break;
    case "task_due":
    case "task_overdue":
      params.set("view", "tasks");
      if (job.entity_id) params.set("item", job.entity_id);
      break;
    case "event_start":
    case "work_start":
      params.set("view", "events");
      if (job.entity_id) params.set("item", job.entity_id);
      break;
    default:
      params.set("view", "inbox");
  }
  params.set("notice", job.notification_id ?? job.id);
  return `/?${params}`;
}

function allowedEndpoint(endpoint: string) {
  try {
    const url = new URL(endpoint);
    return url.protocol === "https:" && !url.username && !url.password && !url.port && !url.hash &&
      (["fcm.googleapis.com", "updates.push.services.mozilla.com", "web.push.apple.com"].includes(url.hostname) ||
        url.hostname.endsWith(".push.apple.com") || url.hostname.endsWith(".notify.windows.com"));
  } catch {
    return false;
  }
}

function response(status: number, body: Record<string, unknown>) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

Deno.serve(async (request) => {
  if (request.method !== "POST") return response(405, { error: "method_not_allowed" });
  const expected = encoder.encode(Deno.env.get("REMINDER_CRON_TOKEN") ?? "");
  const supplied = encoder.encode(request.headers.get("X-Reminder-Token") ?? "");
  if (expected.length < 32) return response(503, { error: "worker_unconfigured" });
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
    return response(401, { error: "unauthorized" });
  }

  const projectUrl = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const subject = Deno.env.get("VAPID_SUBJECT");
  const publicKey = Deno.env.get("VAPID_PUBLIC_KEY");
  const privateKey = Deno.env.get("VAPID_PRIVATE_KEY");
  if (!projectUrl || !key || !subject || !publicKey || !privateKey) {
    return response(503, { error: "worker_unconfigured" });
  }
  const vapidDetails = { subject, publicKey, privateKey };

  async function db<T>(method: string, path: string, filters: Filters = {}, body?: object, prefer = "return=minimal") {
    const url = new URL(`/rest/v1/${path}`, projectUrl);
    url.search = new URLSearchParams(filters).toString();
    const result = await fetch(url, {
      method,
      headers: {
        apikey: key!,
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
        Prefer: prefer,
      },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
      redirect: "error",
    });
    if (!result.ok) {
      await result.body?.cancel();
      throw new Error(`database_http_${result.status}`);
    }
    const payload = await result.text();
    return (payload ? JSON.parse(payload) : null) as T;
  }

  async function send(job: Job, device: Device) {
    if (!allowedEndpoint(device.endpoint)) return 400;
    try {
      // Keep private calendar and diary details off the lock screen.
      const payload = JSON.stringify({
        title: "貼心鬼",
        body: "你有一則新提醒。",
        tag: `${job.id}-${job.generation}`,
        url: notificationLink(job),
      });
      const push = webPush.generateRequestDetails(
        { endpoint: device.endpoint, keys: { p256dh: device.p256dh, auth: device.auth_secret } },
        payload,
        { TTL: 900, vapidDetails },
      );
      const headers = new Headers(push.headers as Record<string, string>);
      headers.delete("Content-Length");
      const result = await fetch(push.endpoint, {
        method: "POST",
        headers,
        body: new Uint8Array(push.body),
        redirect: "manual",
        signal: AbortSignal.timeout(8_000),
      });
      await result.body?.cancel();
      return result.status;
    } catch {
      return 0;
    }
  }

  async function finish(job: Job, state: string, error: string | null = null) {
    const now = Date.now();
    await db("PATCH", "reminder_jobs", { id: `eq.${job.id}`, lease: `eq.${job.lease}`, state: "eq.sending" }, {
      state, lease: null, lease_until: null, last_error: error, updated_at: new Date(now).toISOString(),
      ...(state === "pending" && { ready_at: new Date(now + 60_000 * 2 ** job.attempts).toISOString() }),
    });
  }

  async function deliver(job: Job) {
    const owner = { owner_id: `eq.${job.owner_id}` };
    const devices = await db<Device[]>("GET", "push_devices", { ...owner, order: "id.asc" });
    if (!devices.length) return finish(job, "no_device");
    const previous = await db<Delivery[]>("GET", "push_deliveries", {
      job_id: `eq.${job.id}`, generation: `eq.${job.generation}`,
    });
    const outcomes = new Map(previous.map((row) => [row.device_id, row]));
    const statuses = await Promise.all(devices.map(async (device) => {
      const prior = outcomes.get(device.id);
      if (prior?.accepted_at || (prior && terminal.has(prior.status_code))) return prior.status_code;
      const status = await send(job, device);
      const now = new Date().toISOString();
      await db("POST", "push_deliveries", { on_conflict: "job_id,generation,device_id" }, {
        job_id: job.id, generation: job.generation, device_id: device.id, device_label: device.label,
        accepted_at: status >= 200 && status < 300 ? now : null, last_attempt_at: now,
        attempt_count: (prior?.attempt_count ?? 0) + 1, status_code: status,
      }, "resolution=merge-duplicates,return=minimal");
      if (status === 404 || status === 410) {
        await db("DELETE", "push_devices", { ...owner, id: `eq.${device.id}`, endpoint: `eq.${device.endpoint}` });
      }
      return status;
    }));
    if (job.attempts < 5 && statuses.some((status) => retryable.has(status) || status >= 500)) {
      return finish(job, "pending", "retryable_push_error");
    }
    const accepted = statuses.filter((status) => status >= 200 && status < 300).length;
    if (accepted || previous.some((row) => row.accepted_at)) {
      return finish(job, "accepted", accepted < devices.length ? "partial_failure" : null);
    }
    return finish(job, "failed", "push_rejected");
  }

  try {
    const recurrences = await db<number>("POST", "rpc/refresh_task_series", {}, {}, "return=representation");
    const enqueued = await db<number>("POST", "rpc/enqueue_reminders", {}, {}, "return=representation");
    const jobs = await db<Job[]>("POST", "rpc/claim_reminders", {}, { p_limit: 4 }, "return=representation");
    const outcomes = await Promise.allSettled(jobs.map(deliver));
    const taskErrors = outcomes.filter((result) => result.status === "rejected").length;
    const summary = { recurrences, enqueued, processed: jobs.length, task_errors: taskErrors };
    console.info(JSON.stringify(summary));
    return response(taskErrors ? 503 : 200, summary);
  } catch (error) {
    const code = error instanceof Error && /^database_http_\d{3}$/.test(error.message)
      ? error.message : "worker_error";
    console.error(code);
    return response(503, { error: code });
  }
});
