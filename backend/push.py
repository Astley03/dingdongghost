from urllib.parse import urlsplit


def allowed_push_endpoint(endpoint: str) -> bool:
    try:
        url = urlsplit(endpoint)
        if url.scheme != "https" or url.username or url.password or url.port not in (None, 443):
            return False
    except ValueError:
        return False
    host = url.hostname or ""
    return bool(url.path and not url.fragment and (
        host in {"fcm.googleapis.com", "updates.push.services.mozilla.com", "web.push.apple.com"}
        or host.endswith(".push.apple.com")
        or host.endswith(".notify.windows.com")
    ))
