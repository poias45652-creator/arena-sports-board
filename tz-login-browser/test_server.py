import asyncio
import base64
import json
import time
import unittest
from unittest.mock import AsyncMock
from types import SimpleNamespace

from aiohttp import WSServerHandshakeError
from aiohttp.test_utils import TestClient, TestServer

from server import create_app, LoginSession, verified_identity, allowed_url, public_hostname, RESPONSE_LIMIT, LOGIN, SESSIONS

KEY = "k" * 48
ORIGIN = "https://login.test"
EXCHANGE = "a" * 64
ATTEMPT = "22222222-2222-4222-8222-222222222222"


def identity(username="member1", expiry=None):
    expiry = int(time.time()) + 3600 if expiry is None else expiry
    payload = base64.urlsafe_b64encode(json.dumps({"exp": expiry}).encode()).rstrip(b"=").decode()
    return {"code": 200, "data": {"username": username, "user_id": 42, "token": "e30." + payload + ".c2ln"}}


class ValidationTests(unittest.TestCase):
    def test_diagnostics_keep_only_public_host_resource_kind_and_numeric_code(self):
        session = LoginSession("member1", ATTEMPT, EXCHANGE, capture=False)
        sensitive = "synthetic-secret-must-not-appear"
        session.note_blocked("https://static.cloudflare.com/path/" + sensitive + "?token=" + sensitive, "script")
        session.note_blocked("https://static.cloudflare.com/another", "script")
        session.note_blocked("https://127.0.0.1/" + sensitive, "fetch")
        session.note_blocked("http://metadata.google.internal/" + sensitive, "fetch")
        session.note_blocked("https://static.cloudflare.com/", sensitive)
        session.note_console(SimpleNamespace(location={"url": "https://challenges.cloudflare.com/sdk?" + sensitive}, text="[Cloudflare Turnstile] Error: 600010. " + sensitive))
        session.note_console(SimpleNamespace(location={"url": "https://www.tz6868.com/"}, text="[Cloudflare Turnstile] Error: 110200."))
        session.note_console(SimpleNamespace(location={"url": "https://challenges.cloudflare.com/sdk"}, text=sensitive))
        result = session.diagnostics()
        self.assertEqual(result["captchaErrorCodes"], ["600010"])
        self.assertEqual(result["blockedResources"], [{"hostname": "static.cloudflare.com", "resourceType": "other", "count": 1}, {"hostname": "static.cloudflare.com", "resourceType": "script", "count": 2}])
        self.assertNotIn(sensitive, json.dumps(result))
        self.assertIsNone(public_hostname("https://service.local/private"))
        self.assertIsNone(public_hostname("https://[::1]/private"))

    def test_diagnostics_are_bounded_and_disabled_for_real_login(self):
        session = LoginSession("member1", ATTEMPT, EXCHANGE, capture=False)
        for count in range(100):
            session.note_blocked(f"https://host{count}.cloudflare.com/", "script")
        self.assertEqual(len(session.diagnostics()["blockedResources"]), 32)
        real = LoginSession("member1", ATTEMPT, EXCHANGE, capture=True)
        real.note_blocked("https://static.cloudflare.com/", "script")
        real.note_console(SimpleNamespace(location={"url": "https://challenges.cloudflare.com/sdk"}, text="[Cloudflare Turnstile] Error: 600010."))
        self.assertEqual(real.diagnostics(), {"mainDocumentStatus": None, "blockedResources": [], "captchaErrorCodes": []})

    def test_only_fixed_https_hosts(self):
        self.assertTrue(allowed_url("https://www.tz6868.com/login?id=login", True))
        self.assertTrue(allowed_url("https://challenges.cloudflare.com/turnstile/", False))
        for value in ("http://www.tz6868.com", "https://evil.test", "https://127.0.0.1", "https://www.tz6868.com:8443", "https://name@www.tz6868.com", "https://www.tz6868.com.evil.test"):
            self.assertFalse(allowed_url(value))
        self.assertFalse(allowed_url("https://challenges.cloudflare.com/", True))

    def test_identity_matches_official_shape_and_expected_name(self):
        result = verified_identity(json.dumps(identity()).encode(), "MEMBER1", "d" * 32)
        self.assertEqual(result["userId"], "42")
        self.assertEqual(result["username"], "member1")
        self.assertEqual(result["deviceId"], "d" * 32)

    def test_official_verification_hosts_are_resources_not_navigation_destinations(self):
        for host in ("hagen.challenges.cloudflare.com", "brunhild.challenges.cloudflare.com"):
            with self.subTest(host=host):
                self.assertTrue(allowed_url(f"https://{host}/cdn-cgi/challenge-platform/check"))
                self.assertFalse(allowed_url(f"https://{host}/", main=True))
                for url in (f"http://{host}/", f"https://{host}:8443/", f"https://user@{host}/",
                            f"https://{host}.evil.test/", f"https://extra.{host}/"):
                    self.assertFalse(allowed_url(url))
        self.assertFalse(allowed_url("https://unreviewed.challenges.cloudflare.com/"))

    def test_identity_failure_does_not_accept_unverified_claims(self):
        variants = [identity("other"), identity(expiry=int(time.time()) - 1), {"code": 422, "data": identity()["data"]}]
        bad_id = identity(); bad_id["data"]["user_id"] = True; variants.append(bad_id)
        malformed = identity(); malformed["data"]["token"] = "client-says-success"; variants.append(malformed)
        for value in variants:
            with self.subTest(value=value), self.assertRaises(ValueError):
                verified_identity(json.dumps(value).encode(), "member1", "d" * 32)
        with self.assertRaises(ValueError):
            verified_identity(b"x" * (RESPONSE_LIMIT + 1), "member1", "d" * 32)


class ApiTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.app = create_app(KEY, ORIGIN, start_browser=False)
        self.client = TestClient(TestServer(self.app))
        await self.client.start_server()

    async def asyncTearDown(self):
        await self.client.close()

    async def create(self, attempt=ATTEMPT, exchange=EXCHANGE):
        response = await self.client.post("/sessions", headers={"Authorization": "Bearer " + KEY},
            json={"username": "member1", "attemptId": attempt, "exchangeSecret": exchange})
        self.assertEqual(response.status, 201)
        return await response.json()

    def headers(self, exchange=EXCHANGE):
        return {"Authorization": "Bearer " + KEY, "X-Exchange-Secret": exchange}

    async def test_creation_requires_service_key_and_strong_exchange_secret(self):
        response = await self.client.post("/sessions", json={})
        self.assertEqual(response.status, 401)
        response = await self.client.post("/sessions", headers=self.headers(),
            json={"username": "member1", "attemptId": ATTEMPT, "exchangeSecret": "short"})
        self.assertEqual(response.status, 400)

    async def test_one_active_session_and_public_html_has_no_secrets(self):
        created = await self.create()
        self.assertRegex(created["id"], r"^[a-f0-9]{48}$")
        self.assertRegex(created["viewToken"], r"^[a-f0-9]{64}$")
        self.assertLessEqual(created["expiresAt"], time.time() * 1000 + 180000)
        response = await self.client.post("/sessions", headers=self.headers(),
            json={"username": "member1", "attemptId": "b" * 32, "exchangeSecret": EXCHANGE})
        self.assertEqual(response.status, 429)
        page = await self.client.get("/s/" + created["id"])
        html = await page.text()
        for secret in (KEY, EXCHANGE, created["viewToken"]):
            self.assertNotIn(secret, html)

    async def test_status_and_consume_need_both_service_and_exchange_secrets(self):
        created = await self.create()
        path = "/sessions/" + created["id"]
        response = await self.client.get(path, headers=self.headers("b" * 64))
        self.assertEqual(response.status, 404)
        response = await self.client.get(path, headers={"X-Exchange-Secret": EXCHANGE})
        self.assertEqual(response.status, 401)
        session = self.app[SESSIONS][created["id"]]
        session.state, session.result = "ready", {"token": "synthetic-source-secret"}
        response = await self.client.get(path, headers=self.headers())
        result = await response.json()
        self.assertEqual(result["status"], "ready")
        self.assertEqual(set(result), {"status", "diagnostics"})
        self.assertNotIn("synthetic-source-secret", await response.text())

    async def test_consume_is_atomic_one_time_and_not_bound_to_view_token(self):
        created = await self.create()
        session = self.app[SESSIONS][created["id"]]
        session.state, session.result = "ready", {"username": "member1", "token": "synthetic-source-secret"}
        path = "/sessions/" + created["id"] + "/consume"
        rejected = await self.client.post(path, headers=self.headers(created["viewToken"]))
        self.assertEqual(rejected.status, 404)
        first, second = await asyncio.gather(*(self.client.post(path, headers=self.headers()) for _ in range(2)))
        self.assertIn(sorted([first.status, second.status]), ([200, 404], [200, 409]))
        winner = first if first.status == 200 else second
        self.assertEqual((await winner.json())["username"], "member1")
        self.assertIsNone(session.result)

    async def test_expiry_rejects_ready_result_and_clears_it(self):
        created = await self.create()
        session = self.app[SESSIONS][created["id"]]
        session.state, session.result, session.end = "ready", {"token": "expired-fixture"}, time.monotonic() - 1
        response = await self.client.post("/sessions/" + created["id"] + "/consume", headers=self.headers())
        self.assertEqual(response.status, 410)
        self.assertIsNone(session.result)

    async def test_cancellation_prevents_future_exchange(self):
        created = await self.create()
        path = "/sessions/" + created["id"]
        response = await self.client.delete(path, headers=self.headers())
        self.assertEqual(response.status, 204)
        response = await self.client.get(path, headers=self.headers())
        self.assertEqual(response.status, 404)

    async def test_new_browser_waits_until_old_context_really_closes(self):
        created = await self.create()
        session = self.app[SESSIONS][created["id"]]
        entered, release = asyncio.Event(), asyncio.Event()
        async def close():
            entered.set()
            await release.wait()
        session.context = SimpleNamespace(close=close)
        session.state, session.result = "ready", {"username": "member1", "token": "synthetic-fixture"}
        consuming = asyncio.create_task(self.client.post("/sessions/" + created["id"] + "/consume", headers=self.headers()))
        await entered.wait()
        blocked = await self.client.post("/sessions", headers=self.headers(),
            json={"username": "member1", "attemptId": "b" * 32, "exchangeSecret": EXCHANGE})
        self.assertEqual(blocked.status, 429)
        release.set()
        self.assertEqual((await consuming).status, 200)
        await self.create(attempt="b" * 32)

    async def test_websocket_origin_and_token_are_required_and_token_not_echoed(self):
        created = await self.create()
        path = "/s/" + created["id"] + "/live"
        for origin, token, code in (("https://evil.test", created["viewToken"], 403), (ORIGIN, "b" * 64, 401)):
            with self.assertRaises(WSServerHandshakeError) as caught:
                await self.client.ws_connect(path, headers={"Origin": origin}, protocols=("tz-login", token))
            self.assertEqual(caught.exception.status, code)
        ws = await self.client.ws_connect(path, headers={"Origin": ORIGIN}, protocols=("tz-login", created["viewToken"]))
        self.assertEqual(ws.protocol, "tz-login")
        await ws.close()

    async def test_failure_is_scoped_to_one_exchange(self):
        one = await self.create()
        session = self.app[SESSIONS][one["id"]]
        await session.fail("source_identity_mismatch")
        two = await self.create(attempt="b" * 32, exchange="c" * 64)
        rejected = await self.client.get("/sessions/" + two["id"], headers=self.headers())
        self.assertEqual(rejected.status, 404)
        own = await self.client.get("/sessions/" + two["id"], headers=self.headers("c" * 64))
        self.assertEqual((await own.json())["status"], "pending")


class BrowserTests(unittest.IsolatedAsyncioTestCase):
    def source_response(self, session, *, username="member1", origin="https://www.tz6868.com", frame=None, worker=False):
        session.context = SimpleNamespace(close=AsyncMock())
        main_frame = object()
        session.page = SimpleNamespace(main_frame=main_frame)
        request = SimpleNamespace(url=LOGIN, method="POST", frame=main_frame if frame is None else frame,
            redirected_from=None, all_headers=AsyncMock(return_value={"origin": origin, "referer": "https://www.tz6868.com/login?id=login", "sec-fetch-site": "same-origin"}),
            post_data_json={"username": username, "password": "synthetic-password", "device_id": "d" * 32})
        return SimpleNamespace(url=LOGIN, request=request, status=200, from_service_worker=worker,
            all_headers=AsyncMock(return_value={"content-type": "application/json"}),
            body=AsyncMock(return_value=json.dumps(identity(username)).encode()))

    async def test_success_is_taken_only_from_the_owned_official_response(self):
        session = LoginSession("member1", ATTEMPT, EXCHANGE, capture=True)
        response = self.source_response(session)
        context = session.context
        await session.capture_response(response)
        self.assertEqual(session.state, "ready")
        self.assertEqual(session.result["username"], "member1")
        self.assertIsNone(session.context)
        context.close.assert_awaited_once()
        self.assertEqual(response.request.post_data_json, {})

    async def test_unrelated_frame_and_service_worker_never_supply_identity(self):
        for frame, worker in ((object(), False), (None, True)):
            session = LoginSession("member1", ATTEMPT, EXCHANGE, capture=True)
            response = self.source_response(session, frame=frame, worker=worker)
            await session.capture_response(response)
            self.assertEqual(session.state, "pending")
            response.body.assert_not_awaited()
            await session.close_browser()

    async def test_bad_origin_and_wrong_identity_fail_without_ready_result(self):
        for username, origin in (("member1", "https://evil.test"), ("different", "https://www.tz6868.com")):
            session = LoginSession("member1", ATTEMPT, EXCHANGE, capture=True)
            response = self.source_response(session, username=username, origin=origin)
            await session.capture_response(response)
            self.assertEqual(session.state, "failed")
            self.assertIsNone(session.result)
            response.body.assert_not_awaited()

    async def test_response_size_precheck_and_probe_mode_do_not_read_body(self):
        session = LoginSession("member1", ATTEMPT, EXCHANGE, capture=True)
        response = self.source_response(session)
        response.all_headers.return_value = {"content-type": "application/json", "content-length": str(RESPONSE_LIMIT + 1)}
        await session.capture_response(response)
        self.assertEqual(session.error_code, "source_response_too_large")
        response.body.assert_not_awaited()
        probe = LoginSession("member1", ATTEMPT, EXCHANGE, capture=False)
        response = self.source_response(probe)
        await probe.capture_response(response)
        self.assertEqual(probe.state, "pending")
        response.body.assert_not_awaited()
        await probe.close_browser()

    async def test_probe_never_registers_login_response_capture(self):
        events = []
        class Cdp:
            def on(self, *_args): pass
            async def send(self, method, *_args): return {"data": "aW1hZ2U="} if method == "Page.captureScreenshot" else {}
        class Page:
            main_frame = object()
            def on(self, event, _handler): events.append(event)
            async def goto(self, *_args, **_kwargs): pass
        class Context:
            async def new_page(self): return Page()
            async def route(self, *_args): pass
            async def route_web_socket(self, *_args): pass
            def on(self, *_args): pass
            async def new_cdp_session(self, _page): return Cdp()
            async def close(self): pass
        browser = type("Browser", (), {"new_context": AsyncMock(return_value=Context())})()
        session = LoginSession("member1", ATTEMPT, EXCHANGE, capture=False)
        await session.open(browser)
        self.assertNotIn("response", events)
        self.assertEqual(session.state, "pending")
        await session.close_browser()


if __name__ == "__main__":
    unittest.main()
