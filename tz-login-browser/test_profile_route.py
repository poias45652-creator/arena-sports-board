"""HTTP boundary tests; all TZ calls are replaced with synthetic responses."""
import asyncio
import base64
import json
import time
import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

from aiohttp.test_utils import TestClient, TestServer

from server import create_app, SESSIONS


KEY = "profile-route-test-key-" + "k" * 32
ORIGIN = "https://login.test"
PATH = "/diagnostics/tz-profile"
SAFE_RESULT = {
    "status": 200, "businessCode": 200, "accountMatches": True,
    "profileUserIdMatchesLoginId": False, "profileUserIdType": "string",
    "authenticated": True,
    "anonymousControl": {"status": 200, "businessCode": 401, "hasIdentity": False},
}


def request_body():
    payload = base64.urlsafe_b64encode(json.dumps({"exp": int(time.time()) + 3600}).encode()).rstrip(b"=").decode()
    return {"token": "e30." + payload + ".c3ludGhldGlj", "expectedUsername": "member1", "expectedLoginUserId": 42}


class ProfileRouteTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.probe = AsyncMock(return_value=SAFE_RESULT)
        self.probe_patch = patch("server.probe_tz_profile", self.probe)
        self.probe_patch.start()
        self.clock = 1000.0
        self.clock_patch = patch("server.time", SimpleNamespace(monotonic=lambda: self.clock, time=time.time))
        self.clock_patch.start()
        self.clients = []
        self.app, self.client = await self.new_client()

    async def new_client(self, capture=False):
        app = create_app(KEY, ORIGIN, capture=capture, start_browser=False)
        client = TestClient(TestServer(app))
        self.clients.append(client)
        await client.start_server()
        return app, client

    async def asyncTearDown(self):
        for client in self.clients:
            await client.close()
        self.clock_patch.stop()
        self.probe_patch.stop()

    def headers(self, **extra):
        return {"Authorization": "Bearer " + KEY, **extra}

    async def test_service_auth_is_required_before_upstream_call(self):
        for headers in ({}, {"Authorization": "Bearer wrong-key"}):
            response = await self.client.post(PATH, headers=headers, json=request_body())
            self.assertEqual(response.status, 401)
        self.probe.assert_not_awaited()

    async def test_browser_origins_are_rejected_including_empty_origin(self):
        for origin in (ORIGIN, "https://arena-sports-board.onrender.com", "", "null"):
            response = await self.client.post(PATH, headers=self.headers(Origin=origin), json=request_body())
            self.assertEqual(response.status, 403)
        self.probe.assert_not_awaited()

    async def test_capture_mode_hides_diagnostic(self):
        _, client = await self.new_client(capture=True)
        response = await client.post(PATH, headers=self.headers(), json=request_body())
        self.assertEqual(response.status, 404)
        self.probe.assert_not_awaited()

    async def test_only_json_post_is_accepted(self):
        response = await self.client.get(PATH, headers=self.headers())
        self.assertEqual(response.status, 405)
        response = await self.client.post(PATH, headers=self.headers(), data="ignored")
        self.assertEqual(response.status, 415)
        response = await self.client.post(PATH, headers=self.headers(**{"Content-Type": "application/json"}), data="{")
        self.assertEqual(response.status, 400)
        self.probe.assert_not_awaited()

    async def test_invalid_schema_never_contacts_upstream_or_consumes_capacity(self):
        variants = [[], {}, {**request_body(), "url": "https://untrusted.test/"}]
        for field, value in (("token", "bad"), ("token", "a" * 3001), ("token", True),
                             ("expectedUsername", ""), ("expectedUsername", "member\n1"),
                             ("expectedUsername", "a" * 129), ("expectedLoginUserId", True),
                             ("expectedLoginUserId", -1), ("expectedLoginUserId", "x" * 129)):
            variants.append({**request_body(), field: value})
        for body in variants:
            response = await self.client.post(PATH, headers=self.headers(), json=body)
            self.assertEqual(response.status, 400)
        self.probe.assert_not_awaited()
        response = await self.client.post(PATH, headers=self.headers(), json=request_body())
        self.assertEqual(response.status, 200)
        self.assertEqual(self.probe.await_count, 1)

    async def test_request_size_limit_is_preserved(self):
        response = await self.client.post(PATH, headers=self.headers(), json={"token": "x" * 5000})
        self.assertEqual(response.status, 413)
        self.probe.assert_not_awaited()

    async def test_success_is_metadata_only_and_creates_no_session(self):
        body = request_body()
        response = await self.client.post(PATH, headers=self.headers(), json=body)
        self.assertEqual(response.status, 200)
        self.assertEqual(await response.json(), SAFE_RESULT)
        raw = await response.text()
        for sensitive in (body["token"], body["expectedUsername"], KEY):
            self.assertNotIn(sensitive, raw)
        self.assertEqual(response.headers.get("Cache-Control"), "no-store")
        self.assertNotIn("Set-Cookie", response.headers)
        self.assertEqual(self.app[SESSIONS], {})
        self.probe.assert_awaited_once_with(body["token"], body["expectedUsername"], "42")

    async def test_thirty_second_cooldown_prevents_repeated_upstream_calls(self):
        response = await self.client.post(PATH, headers=self.headers(), json=request_body())
        self.assertEqual(response.status, 200)
        self.clock += 29
        response = await self.client.post(PATH, headers=self.headers(), json=request_body())
        self.assertEqual(response.status, 429)
        self.assertEqual(self.probe.await_count, 1)
        self.clock += 1
        response = await self.client.post(PATH, headers=self.headers(), json=request_body())
        self.assertEqual(response.status, 200)
        self.assertEqual(self.probe.await_count, 2)

    async def test_single_inflight_remains_enforced_after_cooldown(self):
        entered, release = asyncio.Event(), asyncio.Event()

        async def blocked_probe(*args):
            entered.set()
            await release.wait()
            return SAFE_RESULT

        self.probe.side_effect = blocked_probe

        async def post():
            return await self.client.post(PATH, headers=self.headers(), json=request_body())

        first = asyncio.create_task(post())
        try:
            await asyncio.wait_for(entered.wait(), timeout=2)
            self.clock += 31
            second = await post()
            self.assertEqual(second.status, 429)
            self.assertEqual(self.probe.await_count, 1)
        finally:
            release.set()
            response = await first
        self.assertEqual(response.status, 200)

    async def test_upstream_exception_is_redacted_and_releases_inflight(self):
        self.probe.side_effect = RuntimeError("synthetic-upstream-secret")
        response = await self.client.post(PATH, headers=self.headers(), json=request_body())
        self.assertEqual(response.status, 503)
        self.assertNotIn("synthetic-upstream-secret", await response.text())
        self.clock += 31
        self.probe.side_effect = None
        response = await self.client.post(PATH, headers=self.headers(), json=request_body())
        self.assertEqual(response.status, 200)


if __name__ == "__main__":
    unittest.main()
