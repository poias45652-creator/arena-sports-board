import asyncio
import base64
import json
import time
import unittest
from unittest.mock import AsyncMock, patch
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

    async def test_cancel_during_context_creation_keeps_capacity_until_closed(self):
        created = await self.create()
        session = self.app[SESSIONS][created["id"]]
        entered, release = asyncio.Event(), asyncio.Event()
        context = SimpleNamespace(close=AsyncMock())
        async def creating(**_kwargs):
            entered.set()
            await release.wait()
            return context
        browser = SimpleNamespace(new_context=creating)
        session.task(session.open(browser))
        await asyncio.wait_for(entered.wait(), 1)
        closing = asyncio.create_task(session.fail("cancelled_fixture"))
        await asyncio.sleep(0)
        self.assertIsNone(session.context)
        self.assertTrue(session.occupies_browser())
        blocked = await self.client.post("/sessions", headers=self.headers(),
            json={"username": "member1", "attemptId": "b" * 32, "exchangeSecret": EXCHANGE})
        self.assertEqual(blocked.status, 429)
        closing.cancel()
        await asyncio.gather(closing, return_exceptions=True)
        release.set()
        await session.close_browser()
        context.close.assert_awaited_once()
        self.assertFalse(session.occupies_browser())
        await self.create(attempt="b" * 32)

    async def test_viewer_disconnect_releases_browser_before_ttl(self):
        created = await self.create()
        session = self.app[SESSIONS][created["id"]]
        context = SimpleNamespace(close=AsyncMock())
        session.context = context
        ws = await self.client.ws_connect("/s/" + created["id"] + "/live", headers={"Origin": ORIGIN},
            protocols=("tz-login", created["viewToken"]))
        await ws.close()
        for _ in range(30):
            if session.close_task and session.close_task.done():
                break
            await asyncio.sleep(.01)
        self.assertEqual(session.state, "failed")
        self.assertEqual(session.error_code, "viewer_disconnected")
        context.close.assert_awaited_once()
        self.assertIsNone(session.context)

    async def test_live_stream_sends_one_frame_per_viewer_ack(self):
        created = await self.create()
        session = self.app[SESSIONS][created["id"]]
        session.context = SimpleNamespace(close=AsyncMock())
        session.cdp = SimpleNamespace(send=AsyncMock(return_value={"data": "aW1hZ2U="}), detach=AsyncMock())
        session.page_ready.set()
        cdp = session.cdp
        with patch("server.FRAME_INTERVAL", .03):
            ws = await self.client.ws_connect("/s/" + created["id"] + "/live", headers={"Origin": ORIGIN},
                protocols=("tz-login", created["viewToken"]))
            await ws.send_json({"type": "frame-ready"})
            self.assertEqual(await ws.receive_bytes(timeout=1), b"image")
            with self.assertRaises(asyncio.TimeoutError):
                await ws.receive(timeout=.05)
            self.assertEqual(cdp.send.await_count, 1)
            # A scroll/input burst must not consume the display control ACK.
            for _ in range(80):
                await ws.send_json({"type": "pointer", "action": "move", "x": .5, "y": .5})
            await ws.send_json({"type": "frame-ready"})
            self.assertEqual(await ws.receive_bytes(timeout=1), b"image")
            self.assertEqual(cdp.send.await_count, 2)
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
    def streaming_session(self, send=None):
        session = LoginSession("member1", ATTEMPT, EXCHANGE, capture=False)
        session.context = SimpleNamespace(close=AsyncMock())
        session.cdp = SimpleNamespace(send=send or AsyncMock(return_value={"data": "aW1hZ2U="}), detach=AsyncMock())
        session.page_ready.set()
        ws = SimpleNamespace(send_bytes=AsyncMock(), close=AsyncMock())
        session.viewer = ws
        return session, ws

    async def test_frames_wait_for_decoding_ack_and_ignore_ack_flood(self):
        session, ws = self.streaming_session()
        cdp = session.cdp
        times = []
        first, second = asyncio.Event(), asyncio.Event()
        async def sent(_image):
            times.append(time.monotonic())
            (first if len(times) == 1 else second).set()
        ws.send_bytes.side_effect = sent
        with patch("server.FRAME_INTERVAL", .08):
            stream = session.task(session.stream_frames(ws))
            for _ in range(100):
                session.acknowledge_frame()
            await asyncio.wait_for(first.wait(), 1)
            await asyncio.sleep(.02)
            self.assertEqual(cdp.send.await_count, 1)
            for _ in range(100):
                session.acknowledge_frame()
            await asyncio.wait_for(second.wait(), 1)
            self.assertGreaterEqual(times[1] - times[0], .07)
            await asyncio.sleep(.02)
            self.assertEqual(cdp.send.await_count, 2)
            await session.fail("test_complete")
            await asyncio.gather(stream, return_exceptions=True)

    async def test_capture_in_flight_does_not_accept_advance_credit(self):
        entered, release, sent = asyncio.Event(), asyncio.Event(), asyncio.Event()
        async def capture(*_args):
            entered.set()
            await release.wait()
            return {"data": "aW1hZ2U="}
        session, ws = self.streaming_session(AsyncMock(side_effect=capture))
        cdp = session.cdp
        ws.send_bytes.side_effect = lambda _image: sent.set()
        with patch("server.FRAME_INTERVAL", .01):
            stream = session.task(session.stream_frames(ws))
            session.acknowledge_frame()
            await asyncio.wait_for(entered.wait(), 1)
            for _ in range(100):
                session.acknowledge_frame()
            release.set()
            await asyncio.wait_for(sent.wait(), 1)
            await asyncio.sleep(.03)
            self.assertEqual(cdp.send.await_count, 1)
            await session.fail("test_complete")
            await asyncio.gather(stream, return_exceptions=True)

    async def test_ack_timeout_releases_context_without_capturing(self):
        session, ws = self.streaming_session()
        context, cdp = session.context, session.cdp
        with patch("server.FRAME_ACK_TIMEOUT", .01):
            await session.stream_frames(ws)
        self.assertEqual(session.state, "failed")
        cdp.send.assert_not_awaited()
        context.close.assert_awaited_once()
        cdp.detach.assert_awaited_once()

    async def test_capture_timeout_closes_instead_of_retrying(self):
        async def blocked_capture(*_args):
            await asyncio.Event().wait()
        session, ws = self.streaming_session(AsyncMock(side_effect=blocked_capture))
        context, cdp = session.context, session.cdp
        session.acknowledge_frame()
        with patch("server.FRAME_TIMEOUT", .01):
            await session.stream_frames(ws)
        self.assertEqual(session.state, "failed")
        self.assertEqual(cdp.send.await_count, 1)
        context.close.assert_awaited_once()
        ws.send_bytes.assert_not_awaited()

    async def test_cancelled_close_caller_does_not_abandon_cleanup(self):
        session, _ws = self.streaming_session()
        entered, release = asyncio.Event(), asyncio.Event()
        async def closing():
            entered.set()
            await release.wait()
        context = session.context
        context.close.side_effect = closing
        caller = asyncio.create_task(session.close_browser())
        await asyncio.wait_for(entered.wait(), 1)
        caller.cancel()
        await asyncio.gather(caller, return_exceptions=True)
        self.assertFalse(session.close_task.done())
        release.set()
        await session.close_browser()
        context.close.assert_awaited_once()
        self.assertIsNone(session.context)

    async def test_slow_context_cleanup_closes_owning_browser(self):
        session, _ws = self.streaming_session()
        async def never_closes():
            await asyncio.Event().wait()
        browser = SimpleNamespace(close=AsyncMock())
        session.context.browser = browser
        session.context.close.side_effect = never_closes
        with patch("server.CLEANUP_TIMEOUT", .01):
            await session.close_browser()
        browser.close.assert_awaited_once()
        self.assertFalse(session.cleanup_failed)
        self.assertIsNone(session.context)

    async def test_failed_browser_cleanup_keeps_capacity_reserved(self):
        session, _ws = self.streaming_session()
        session.state = "failed"
        context = session.context
        context.close.side_effect = RuntimeError("synthetic-close-failure")
        context.browser = SimpleNamespace(close=AsyncMock(side_effect=RuntimeError("synthetic-browser-failure")))
        await session.close_browser()
        self.assertTrue(session.cleanup_failed)
        self.assertTrue(session.occupies_browser())
        self.assertIs(session.context, context)

    async def test_viewer_failure_cannot_overwrite_verified_login(self):
        session, _ws = self.streaming_session()
        result = {"username": "member1", "token": "synthetic-source-token"}
        session.state, session.result = "ready", result
        await session.fail("viewer_disconnected")
        self.assertEqual(session.state, "ready")
        self.assertIs(session.result, result)
        await session.close_browser()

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
        commands = []
        class Cdp:
            def on(self, *_args): pass
            async def send(self, method, *_args):
                commands.append(method)
                return {}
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
        self.assertEqual(commands, [])
        self.assertEqual(session.state, "pending")
        await session.close_browser()


if __name__ == "__main__":
    unittest.main()
