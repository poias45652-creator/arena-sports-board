"""Isolated, human-operated official TZ login. No automated credential entry."""
import asyncio
import base64
import hashlib
import hmac
import ipaddress
import json
import math
import os
import re
import secrets
import time
from pathlib import Path
from urllib.parse import urlsplit

from aiohttp import web, WSMsgType

ENTRY = "https://www.tz6868.com/login?id=login"
LOGIN = "https://www.tz6868.com/api/v2/login"
# Cloudflare's 2026-07-22 Turnstile changelog requires these two additional
# verification hosts. Keep them explicit; do not allow arbitrary subdomains.
HOSTS = frozenset(("www.tz6868.com", "tz6868.com", "challenges.cloudflare.com",
                   "hagen.challenges.cloudflare.com", "brunhild.challenges.cloudflare.com"))
WIDTH, HEIGHT = 1100, 820
TTL, RESULT_TTL, MAX_SESSIONS, MAX_RECORDS = 180, 30, 1, 16
RESPONSE_LIMIT = 128 * 1024
SAFE_ID = re.compile(r"[A-Za-z0-9_-]{16,128}\Z")
SESSION_ID = re.compile(r"[a-f0-9]{48}\Z")
KEYS = frozenset(("Backspace", "Delete", "Tab", "Enter", "Escape", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"))
HTML = Path(__file__).with_name("player.html").read_text()
SESSIONS = web.AppKey("tz-login-sessions", dict)
RESOURCE_TYPES = frozenset(("document", "stylesheet", "image", "media", "font", "script", "texttrack", "xhr", "fetch", "eventsource", "websocket", "manifest", "other"))


def public_hostname(url):
    """Return only a bounded public hostname, never a path, query or credentials."""
    try:
        host = urlsplit(url).hostname
        if not host or len(host) > 253:
            return None
        try:
            address = ipaddress.ip_address(host)
            return str(address) if address.is_global else None
        except ValueError:
            pass
        if host.endswith((".local", ".internal", ".localhost", ".test", ".invalid", ".example")):
            return None
        if not re.fullmatch(r"(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}", host):
            return None
        return host
    except (ValueError, TypeError):
        return None


def digest(value):
    return hashlib.sha256(value.encode()).digest()


def same_secret(value, expected):
    return isinstance(value, str) and len(value) <= 256 and hmac.compare_digest(digest(value), expected)


def allowed_url(url, main=False):
    try:
        value = urlsplit(url)
        return (value.scheme == "https" and value.hostname in HOSTS and value.port in (None, 443)
                and not value.username and not value.password
                and (not main or value.hostname == "www.tz6868.com"))
    except (ValueError, TypeError):
        return False


def verified_identity(raw, expected_username, device_id, now=None):
    """Only call for a response obtained directly from the allowlisted TZ request."""
    now = time.time() if now is None else now
    if not isinstance(raw, bytes) or len(raw) > RESPONSE_LIMIT:
        raise ValueError("source_response_too_large")
    if not isinstance(device_id, str) or not SAFE_ID.fullmatch(device_id):
        raise ValueError("source_response_invalid")
    try:
        result = json.loads(raw)
        if not isinstance(result, dict) or str(result.get("code")) != "200":
            raise ValueError()
        user = result["data"]
        username, user_id, token = user["username"], user["user_id"], user["token"]
        if not isinstance(username, str) or username.strip().lower() != expected_username.lower() or len(username) > 128:
            raise ValueError()
        if not ((type(user_id) is int and 0 <= user_id <= 9007199254740991)
                or (isinstance(user_id, str) and 0 < len(user_id) <= 128 and all(32 < ord(c) < 127 for c in user_id))):
            raise ValueError()
        if not isinstance(token, str) or len(token) > 16384 or not re.fullmatch(r"[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+", token):
            raise ValueError()
        payload = token.split(".")[1]
        claims = json.loads(base64.urlsafe_b64decode(payload + "=" * (-len(payload) % 4)))
        expires = claims["exp"]
        if type(expires) is not int or expires * 1000 > 9007199254740991 or expires <= now + 30:
            raise ValueError()
        return {"username": username, "userId": str(user_id), "token": token,
                "deviceId": device_id, "expiresAt": expires * 1000}
    except (ValueError, TypeError, KeyError, UnicodeError, AttributeError):
        raise ValueError("source_response_invalid") from None


class LoginSession:
    def __init__(self, username, attempt_id, exchange_secret, capture=False):
        self.id = secrets.token_hex(24)
        view_token = secrets.token_hex(32)
        self.view_hash = digest(view_token)
        self.exchange_hash = digest(exchange_secret)
        self.username, self.attempt_id, self.capture = username, attempt_id, capture
        self.end = time.monotonic() + TTL
        self.expires_at = int(time.time() * 1000) + TTL * 1000
        self.state, self.error_code, self.result = "pending", None, None
        self.lock = asyncio.Lock()
        self.close_lock = asyncio.Lock()
        self.context = self.page = self.cdp = self.viewer = None
        self.tasks = set()
        self.jpeg = None
        self.frame_event = asyncio.Event()
        self.closed = False
        self.pointer_down = False
        self.initial_view_token = view_token
        self.main_document_status = None
        self.blocked_resources = {}
        self.captcha_error_codes = set()

    def note_blocked(self, url, resource_type):
        if self.capture:
            return
        host = public_hostname(url)
        if not host:
            return
        kind = resource_type if resource_type in RESOURCE_TYPES else "other"
        key = (host, kind)
        if key not in self.blocked_resources and len(self.blocked_resources) >= 32:
            return
        self.blocked_resources[key] = min(1000, self.blocked_resources.get(key, 0) + 1)

    def note_console(self, message):
        if self.capture or len(self.captcha_error_codes) >= 16:
            return
        try:
            # Only the public official Turnstile SDK's own numeric error format.
            # Do not retain console text, arguments, stack traces or script URLs.
            if public_hostname(message.location.get("url", "")) != "challenges.cloudflare.com":
                return
            match = re.match(r"^\[Cloudflare Turnstile\]\s+Error:\s*(\d{6})(?:\b|[.])", message.text)
            if match:
                self.captcha_error_codes.add(match.group(1))
        except (AttributeError, TypeError, ValueError):
            pass

    def diagnostics(self):
        return {"mainDocumentStatus": self.main_document_status,
            "blockedResources": [{"hostname": host, "resourceType": kind, "count": count}
                for (host, kind), count in sorted(self.blocked_resources.items())],
            "captchaErrorCodes": sorted(self.captcha_error_codes)}

    def alive(self):
        return time.monotonic() < self.end

    def task(self, coroutine):
        task = asyncio.create_task(coroutine)
        self.tasks.add(task)
        def finished(done):
            self.tasks.discard(done)
            if not done.cancelled():
                # Consume errors without printing upstream URLs or response details.
                done.exception()
        task.add_done_callback(finished)
        return task

    async def close_browser(self):
        async with self.close_lock:
            await self._close_browser()

    async def _close_browser(self):
        if self.closed:
            return
        self.closed = True
        current = asyncio.current_task()
        others = [task for task in self.tasks if task is not current]
        for task in others:
            task.cancel()
        if others:
            await asyncio.gather(*others, return_exceptions=True)
        if self.context:
            try:
                await self.context.close()
            except Exception:
                # A failed close must not leave an authenticated orphan context.
                try:
                    if self.context.browser:
                        await self.context.browser.close()
                except Exception:
                    pass
        self.context = self.page = self.cdp = None
        self.jpeg = None
        self.frame_event.set()
        if self.viewer:
            try:
                await self.viewer.close(code=1000)
            except Exception:
                pass
            self.viewer = None

    async def fail(self, code):
        async with self.lock:
            if self.state != "pending":
                return
            self.state, self.error_code, self.result = "failed", code, None
            self.end = min(self.end, time.monotonic() + RESULT_TTL)
        await self.close_browser()

    async def capture_response(self, response):
        if not self.capture or self.state != "pending" or not self.alive() or self.closed:
            return
        try:
            request = response.request
            if (response.url != LOGIN or request.url != LOGIN or request.method != "POST"
                    or request.frame != self.page.main_frame or request.redirected_from is not None
                    or response.from_service_worker):
                return
            request_headers = await request.all_headers()
            referer = request_headers.get("referer", "")
            if (request_headers.get("origin") != "https://www.tz6868.com"
                    or request_headers.get("sec-fetch-site") != "same-origin"
                    or not allowed_url(referer, main=True)):
                await self.fail("source_request_invalid")
                return
            request_headers.clear()
            if response.status != 200:
                await self.fail("source_login_rejected")
                return
            headers = await response.all_headers()
            if "application/json" not in headers.get("content-type", "").lower():
                await self.fail("source_response_invalid")
                return
            length = headers.get("content-length")
            if length is not None and (not length.isdigit() or int(length) > RESPONSE_LIMIT):
                await self.fail("source_response_too_large")
                return
            supplied = request.post_data_json
            if not isinstance(supplied, dict):
                await self.fail("source_response_invalid")
                return
            device_id = supplied.get("device_id")
            requested_name = supplied.get("username")
            # Discard the local copy immediately; never retain or log passwords.
            supplied.clear()
            if not isinstance(requested_name, str) or requested_name.strip().lower() != self.username.lower():
                await self.fail("source_identity_mismatch")
                return
            raw = await asyncio.wait_for(response.body(), 5)
            identity = verified_identity(raw, self.username, device_id)
            raw = b""
            async with self.lock:
                if self.state != "pending" or not self.alive():
                    return
                self.result, self.state = identity, "ready"
                self.end = min(self.end, time.monotonic() + RESULT_TTL)
            await self.close_browser()
        except asyncio.CancelledError:
            raise
        except Exception:
            await self.fail("source_response_invalid")

    async def open(self, browser):
        try:
            self.context = await browser.new_context(viewport={"width": WIDTH, "height": HEIGHT},
                locale="zh-TW", accept_downloads=False, service_workers="block")
            if not self.alive() or self.closed:
                await self.context.close()
                return
            self.page = await self.context.new_page()
            async def route(route):
                request = route.request
                main = request.is_navigation_request() and request.frame == self.page.main_frame
                if not allowed_url(request.url, main):
                    self.note_blocked(request.url, request.resource_type)
                    await route.abort()
                else:
                    await route.continue_()
            await self.context.route("**/*", route)
            # HTTP routing does not cover WebSocket connections. Login needs none.
            async def block_socket(socket):
                self.note_blocked(socket.url, "websocket")
                await socket.close()
            await self.context.route_web_socket("**/*", block_socket)
            self.context.on("page", lambda page: self.task(page.close()) if page != self.page else None)
            self.page.on("download", lambda download: self.task(download.cancel()))
            if self.capture:
                self.page.on("response", lambda response: self.task(self.capture_response(response)))
            else:
                self.page.on("console", self.note_console)
            self.cdp = await self.context.new_cdp_session(self.page)
            async def frame(event):
                try:
                    if not self.closed and self.alive():
                        self.jpeg = base64.b64decode(event["data"])
                        self.frame_event.set()
                    await self.cdp.send("Page.screencastFrameAck", {"sessionId": event["sessionId"]})
                except Exception:
                    pass
            self.cdp.on("Page.screencastFrame", lambda event: self.task(frame(event)))
            navigation = await self.page.goto(ENTRY, wait_until="domcontentloaded", timeout=30000)
            if not self.capture and navigation and allowed_url(navigation.url, main=True) and type(navigation.status) is int and 100 <= navigation.status <= 599:
                self.main_document_status = navigation.status
            await self.cdp.send("Page.startScreencast", {"format": "jpeg", "quality": 78,
                "maxWidth": WIDTH, "maxHeight": HEIGHT, "everyNthFrame": 2})
            image = await self.cdp.send("Page.captureScreenshot", {"format": "jpeg", "quality": 78})
            self.jpeg = base64.b64decode(image["data"])
            self.frame_event.set()
        except asyncio.CancelledError:
            raise
        except Exception:
            await self.fail("browser_unavailable")


def create_app(key, origin, *, capture=False, browser=None, start_browser=True):
    if not isinstance(key, str) or len(key) < 32:
        raise ValueError("TZ_BROWSER_KEY must contain at least 32 characters")
    parsed = urlsplit(origin)
    if parsed.scheme != "https" or not parsed.hostname or parsed.path not in ("", "/") or parsed.query or parsed.fragment:
        raise ValueError("APP_ORIGIN must be the exact HTTPS service origin")
    origin = origin.rstrip("/")
    key_hash = digest(key)
    sessions, registry_lock = {}, asyncio.Lock()
    runtime = {"browser": browser, "ready": browser is not None or not start_browser}

    @web.middleware
    async def errors(request, handler):
        try:
            return await handler(request)
        except web.HTTPException:
            raise
        except Exception:
            return web.json_response({"errorCode": "service_unavailable"}, status=503)

    app = web.Application(middlewares=[errors], client_max_size=4096)
    app[SESSIONS] = sessions

    def server_auth(request):
        auth = request.headers.get("Authorization", "")
        if not auth.startswith("Bearer ") or not same_secret(auth[7:], key_hash):
            raise web.HTTPUnauthorized()

    def session_for(request):
        server_auth(request)
        session = sessions.get(request.match_info["id"])
        if not session or not same_secret(request.headers.get("X-Exchange-Secret", ""), session.exchange_hash):
            raise web.HTTPNotFound()
        return session

    async def headers(request, response):
        response.headers.update({"Cache-Control": "no-store", "Referrer-Policy": "no-referrer",
            "X-Content-Type-Options": "nosniff",
            "Content-Security-Policy": "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src blob:; connect-src 'self' wss://" + parsed.netloc + "; frame-ancestors https://arena-sports-board.onrender.com; base-uri 'none'; form-action 'none'"})
    app.on_response_prepare.append(headers)

    async def health(_request):
        connected = not start_browser or bool(runtime["browser"] and runtime["browser"].is_connected())
        ready = runtime["ready"] and connected
        return web.json_response({"ready": ready, "mode": "official-login" if capture else "verification-probe"}, status=200 if ready else 503)

    async def create(request):
        server_auth(request)
        if not runtime["ready"]:
            raise web.HTTPServiceUnavailable()
        data = await request.json()
        username, attempt, exchange = data.get("username"), data.get("attemptId"), data.get("exchangeSecret")
        if (not isinstance(username, str) or not username.strip() or len(username) > 128
                or any(ord(char) < 32 for char in username)
                or not isinstance(attempt, str) or not SAFE_ID.fullmatch(attempt)
                or not isinstance(exchange, str) or not SAFE_ID.fullmatch(exchange) or len(exchange) < 32):
            raise web.HTTPBadRequest()
        async with registry_lock:
            if len(sessions) >= MAX_RECORDS or sum(s.state == "pending" or s.context is not None for s in sessions.values()) >= MAX_SESSIONS:
                raise web.HTTPTooManyRequests(headers={"Retry-After": "15"})
            if any(s.attempt_id == attempt for s in sessions.values()):
                raise web.HTTPConflict()
            session = LoginSession(username.strip(), attempt, exchange, capture)
            sessions[session.id] = session
        token = session.initial_view_token
        session.initial_view_token = None
        if runtime["browser"]:
            session.task(session.open(runtime["browser"]))
        return web.json_response({"id": session.id, "viewToken": token, "expiresAt": session.expires_at}, status=201)

    async def status(request):
        session = session_for(request)
        if session.state in ("consumed", "cancelled", "expired"):
            raise web.HTTPGone()
        if not session.alive():
            await session.fail("expired")
            raise web.HTTPGone()
        return web.json_response({"status": session.state, **({"errorCode": session.error_code} if session.error_code else {}),
            **({"diagnostics": session.diagnostics()} if not capture else {})})

    async def consume(request):
        session = session_for(request)
        async with session.lock:
            if not session.alive():
                session.result = None
                raise web.HTTPGone()
            if session.state != "ready" or not session.result:
                raise web.HTTPConflict()
            result, session.result, session.state = session.result, None, "consumed"
        await session.close_browser()
        sessions.pop(session.id, None)
        return web.json_response(result)

    async def delete(request):
        session = session_for(request)
        async with session.lock:
            session.result, session.state = None, "cancelled"
        await session.close_browser()
        sessions.pop(session.id, None)
        return web.Response(status=204)

    async def view(request):
        return web.Response(text=HTML.replace("__CAPTURE_ENABLED__", "true" if capture else "false"), content_type="text/html")

    async def live(request):
        if request.headers.get("Origin") != origin:
            raise web.HTTPForbidden()
        protocols = [item.strip() for item in request.headers.get("Sec-WebSocket-Protocol", "").split(",")]
        session = sessions.get(request.match_info["id"])
        if (len(protocols) != 2 or protocols[0] != "tz-login" or not session or not session.alive()
                or session.state != "pending" or not same_secret(protocols[1], session.view_hash)):
            raise web.HTTPUnauthorized()
        async with session.lock:
            if session.viewer:
                raise web.HTTPConflict()
            ws = web.WebSocketResponse(protocols=("tz-login",), max_msg_size=4096, heartbeat=20)
            session.viewer = ws
        try:
            await ws.prepare(request)
            async def frames():
                while session.alive() and session.state == "pending" and not session.closed:
                    try:
                        await asyncio.wait_for(session.frame_event.wait(), 1)
                    except asyncio.TimeoutError:
                        continue
                    session.frame_event.clear()
                    if session.jpeg:
                        await ws.send_bytes(session.jpeg)
                    await asyncio.sleep(.08)
            async def inputs():
                window, count = time.monotonic(), 0
                async for message in ws:
                    if not session.alive() or session.state != "pending" or session.closed:
                        return
                    if message.type != WSMsgType.TEXT:
                        continue
                    now = time.monotonic()
                    if now - window >= 1:
                        window, count = now, 0
                    count += 1
                    if count > 60:
                        continue
                    try:
                        data = json.loads(message.data)
                        kind = data.get("type")
                        page = session.page
                        if not page:
                            continue
                        if kind == "text":
                            value = data.get("text")
                            if capture and isinstance(value, str) and 0 < len(value) <= 256 and not any(ord(char) < 32 for char in value):
                                await page.keyboard.insert_text(value)
                        elif kind == "key" and capture:
                            if data.get("key") in KEYS:
                                await page.keyboard.press(data["key"])
                        elif kind in ("pointer", "wheel"):
                            x, y = data.get("x"), data.get("y")
                            if type(x) not in (int, float) or type(y) not in (int, float) or not 0 <= x <= 1 or not 0 <= y <= 1:
                                continue
                            await page.mouse.move(x * (WIDTH - 1), y * (HEIGHT - 1))
                            if kind == "wheel":
                                delta = data.get("delta")
                                if type(delta) in (int, float) and math.isfinite(delta):
                                    await page.mouse.wheel(0, max(-640, min(640, delta)))
                            elif data.get("action") == "down" and not session.pointer_down:
                                await page.mouse.down()
                                session.pointer_down = True
                            elif data.get("action") in ("up", "cancel") and session.pointer_down:
                                await page.mouse.up()
                                session.pointer_down = False
                    except (ValueError, TypeError, AttributeError):
                        continue
            tasks = [asyncio.create_task(frames()), asyncio.create_task(inputs())]
            try:
                await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
            finally:
                for task in tasks:
                    task.cancel()
                await asyncio.gather(*tasks, return_exceptions=True)
        finally:
            if session.pointer_down and session.page:
                try:
                    await session.page.mouse.up()
                except Exception:
                    pass
                session.pointer_down = False
            if session.viewer is ws:
                session.viewer = None
            await ws.close()
        return ws

    async def lifecycle(_app):
        playwright = None
        if start_browser:
            from playwright.async_api import async_playwright
            playwright = await async_playwright().start()
            runtime["browser"] = await playwright.chromium.launch(executable_path="/usr/bin/chromium", headless=False,
                args=["--disable-dev-shm-usage"])
            runtime["ready"] = True
        async def expire():
            while True:
                await asyncio.sleep(.5)
                for sid, session in list(sessions.items()):
                    if not session.alive():
                        session.result, session.state = None, "expired"
                        await session.close_browser()
                        sessions.pop(sid, None)
        task = asyncio.create_task(expire())
        try:
            yield
        finally:
            runtime["ready"] = False
            task.cancel()
            await asyncio.gather(task, return_exceptions=True)
            await asyncio.gather(*(session.close_browser() for session in sessions.values()), return_exceptions=True)
            sessions.clear()
            if runtime["browser"]:
                await runtime["browser"].close()
            if playwright:
                await playwright.stop()
    app.cleanup_ctx.append(lifecycle)
    app.router.add_get("/health", health)
    app.router.add_post("/sessions", create)
    app.router.add_get(r"/sessions/{id:[a-f0-9]{48}}", status)
    app.router.add_post(r"/sessions/{id:[a-f0-9]{48}}/consume", consume)
    app.router.add_delete(r"/sessions/{id:[a-f0-9]{48}}", delete)
    app.router.add_get(r"/s/{id:[a-f0-9]{48}}", view)
    app.router.add_get(r"/s/{id:[a-f0-9]{48}}/live", live)
    return app


if __name__ == "__main__":
    app = create_app(os.environ.get("TZ_BROWSER_KEY", ""), os.environ.get("APP_ORIGIN") or os.environ.get("RENDER_EXTERNAL_URL", ""),
                     capture=os.environ.get("TZ_BROWSER_CAPTURE_LOGIN", "false").lower() == "true")
    web.run_app(app, host="0.0.0.0", port=int(os.environ.get("PORT", "10000")), access_log=None, print=None)
