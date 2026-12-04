import asyncio
import json
import unittest
from unittest.mock import patch

from profile_probe import (PROFILE_BODY_LIMIT, PROFILE_URL, probe_tz_profile,
                           validate_profile_probe_input)

TOKEN = "e30.eyJleHAiOjQxMDI0NDQ4MDB9.c3ludGhldGlj"
ACCOUNT = "fixture-member"
PRIVATE = "synthetic-private-field-must-not-appear"


class FakeContent:
    def __init__(self, chunks, block=False):
        self.chunks, self.block, self.read_count = chunks, block, 0

    async def iter_chunked(self, _size):
        if self.block:
            await asyncio.Event().wait()
        for chunk in self.chunks:
            self.read_count += 1
            yield chunk


class FakeResponse:
    def __init__(self, status=200, payload=None, *, raw=None, headers=None, chunks=None, block=False):
        self.status = status
        self.headers = {"Content-Type": "application/json", **(headers or {})}
        content = raw if raw is not None else json.dumps(payload).encode()
        self.content = FakeContent(chunks if chunks is not None else [content], block)
        self.closed = False

    async def __aenter__(self):
        return self

    async def __aexit__(self, *_args):
        self.closed = True


class FakeFetch:
    def __init__(self, *responses):
        self.responses, self.calls = list(responses), []

    def __call__(self, url, **options):
        self.calls.append((url, {**options, "headers": dict(options["headers"])}))
        response = self.responses.pop(0)
        if isinstance(response, Exception):
            raise response
        return response


def profile(user_id="42", username=ACCOUNT):
    return {"code": 200, "message": PRIVATE, "data": {
        "user_id": user_id, "user_primary_account": username,
        "user_phone": PRIVATE, "token": TOKEN, "user_email": PRIVATE}}


class ProfileProbeTests(unittest.IsolatedAsyncioTestCase):
    async def run_probe(self, fetch):
        return await probe_tz_profile(TOKEN, ACCOUNT.upper(), 42, fetch=fetch)

    async def test_fixed_url_separate_bearer_and_anonymous_control_and_no_private_output(self):
        first, control = FakeResponse(payload=profile()), FakeResponse(401, {"code": 401, "data": None})
        fetch = FakeFetch(first, control)
        result = await self.run_probe(fetch)
        self.assertEqual(result, {"status": 200, "businessCode": 200, "accountMatches": True,
            "profileUserIdMatchesLoginId": True, "profileUserIdType": "string", "authenticated": True,
            "anonymousControl": {"status": 401, "businessCode": 401, "hasIdentity": False}})
        self.assertEqual(len(fetch.calls), 2)
        for index, (url, options) in enumerate(fetch.calls):
            self.assertEqual(url, PROFILE_URL)
            self.assertFalse(options["allow_redirects"])
            self.assertTrue(options["ssl"])
            self.assertEqual(options["timeout"].total, 10)
            self.assertEqual(options["headers"], {"Accept": "application/json", **({"Authorization": "Bearer " + TOKEN} if index == 0 else {})})
        self.assertTrue(first.closed and control.closed)
        rendered = json.dumps(result)
        for sensitive in (TOKEN, ACCOUNT, PRIVATE, "user_phone", "user_email"):
            self.assertNotIn(sensitive, rendered)

    async def test_different_profile_id_is_reported_without_replacing_or_rejecting_account(self):
        fetch = FakeFetch(FakeResponse(payload=profile(user_id="different-id")),
                          FakeResponse(200, {"code": "401", "data": None}))
        result = await self.run_probe(fetch)
        self.assertTrue(result["accountMatches"])
        self.assertFalse(result["profileUserIdMatchesLoginId"])
        self.assertTrue(result["authenticated"])
        self.assertNotIn("different-id", json.dumps(result))

    async def test_first_rejection_redirect_challenge_or_malformed_never_runs_control(self):
        cases = [FakeResponse(403, {"code": 40313, "message": PRIVATE}),
                 FakeResponse(401, {"code": 401}), FakeResponse(302, {"code": 200}),
                 FakeResponse(200, raw=b"<html>challenge</html>", headers={"Content-Type": "text/html"}),
                 FakeResponse(200, raw=b"not-json"), FakeResponse(200, raw=b"\xff"),
                 FakeResponse(200, payload=[]), FakeResponse(200, {"code": "private-error-" + PRIVATE}),
                 FakeResponse(payload=profile(), headers={"cf-mitigated": "challenge"}),
                 FakeResponse(payload=profile(username="different-member")),
                 FakeResponse(200, {"code": 403, "data": profile()["data"]})]
        for response in cases:
            with self.subTest(status=response.status):
                fetch = FakeFetch(response)
                result = await self.run_probe(fetch)
                self.assertEqual(len(fetch.calls), 1)
                self.assertFalse(result["authenticated"])
                self.assertIsNone(result["anonymousControl"])
                self.assertTrue(response.closed)
                self.assertNotIn(PRIVATE, json.dumps(result))

    async def test_timeout_and_transport_error_are_sanitized_without_retry(self):
        blocked = FakeResponse(payload=profile(), block=True)
        with patch("profile_probe.PROFILE_TIMEOUT", .01):
            fetch = FakeFetch(blocked)
            result = await self.run_probe(fetch)
        self.assertEqual(result["status"], "timeout")
        self.assertTrue(blocked.closed)
        self.assertEqual(len(fetch.calls), 1)
        fetch = FakeFetch(RuntimeError(PRIVATE))
        result = await self.run_probe(fetch)
        self.assertEqual(result["status"], "network_error")
        self.assertEqual(len(fetch.calls), 1)
        self.assertNotIn(PRIVATE, json.dumps(result))

    async def test_declared_and_streamed_body_limits_stop_without_control(self):
        declared = FakeResponse(payload=profile(), headers={"Content-Length": str(PROFILE_BODY_LIMIT + 1)})
        streamed = FakeResponse(chunks=[b"x" * PROFILE_BODY_LIMIT, b"x", b"not-read"])
        invalid_length = FakeResponse(payload=profile(), headers={"Content-Length": "invalid"})
        for response in (declared, streamed, invalid_length):
            fetch = FakeFetch(response)
            result = await self.run_probe(fetch)
            self.assertFalse(result["authenticated"])
            self.assertIsNone(result["anonymousControl"])
            self.assertEqual(len(fetch.calls), 1)
            self.assertTrue(response.closed)
        self.assertEqual(declared.content.read_count, 0)
        self.assertEqual(streamed.content.read_count, 2)

    async def test_anonymous_timeout_redirect_html_identity_or_unclear_denial_is_inconclusive(self):
        controls = [FakeResponse(payload=profile()), FakeResponse(302, {"code": 401}),
                    FakeResponse(403, raw=b"<html>challenge</html>", headers={"Content-Type": "text/html"}),
                    FakeResponse(401, {"code": 200}), FakeResponse(403, {}),
                    FakeResponse(403, {"code": 403}, headers={"cf-mitigated": "challenge"}),
                    FakeResponse(401, {"code": 401, "data": {"user_id": "unexpected-id"}}),
                    FakeResponse(401, {"code": 401, "data": {"user_primary_account": ACCOUNT}}),
                    FakeResponse(200, {"code": 200, "data": {}}),
                    FakeResponse(raw=b"bad-json"), FakeResponse(block=True), RuntimeError(PRIVATE)]
        with patch("profile_probe.PROFILE_TIMEOUT", .01):
            for control in controls:
                fetch = FakeFetch(FakeResponse(payload=profile()), control)
                result = await self.run_probe(fetch)
                self.assertFalse(result["authenticated"])
                self.assertEqual(len(fetch.calls), 2)
                self.assertNotIn("Authorization", fetch.calls[1][1]["headers"])
                self.assertNotIn(PRIVATE, json.dumps(result))

    async def test_missing_profile_id_cannot_establish_authenticated_identity(self):
        initial = profile(); initial["data"].pop("user_id")
        result = await self.run_probe(FakeFetch(FakeResponse(payload=initial), FakeResponse(401, {"code": 401})))
        self.assertFalse(result["authenticated"])
        self.assertEqual(result["profileUserIdType"], "missing")

    async def test_invalid_inputs_are_rejected_before_transport(self):
        good = {"token": TOKEN, "expectedUsername": ACCOUNT, "expectedLoginUserId": 42}
        variants = [None, [], {**good, "url": "https://other.invalid"}, {"token": TOKEN},
                    *({**good, "token": value} for value in ("", "a" * 3001, "a.b.c", TOKEN + "\r\n", 42)),
                    *({**good, "expectedUsername": value} for value in ("", " ", "a" * 129, "a\n", None)),
                    *({**good, "expectedLoginUserId": value} for value in (True, 1.5, -1, 9007199254740992, "", "a b", {}))]
        for data in variants:
            with self.assertRaises(ValueError):
                validate_profile_probe_input(data)
        fetch = FakeFetch()
        with self.assertRaises(ValueError):
            await probe_tz_profile(TOKEN + "\n", ACCOUNT, 42, fetch=fetch)
        self.assertEqual(fetch.calls, [])

    async def test_default_client_has_no_cookie_jar_or_environment_proxy(self):
        calls = []
        fetch = FakeFetch(FakeResponse(403, {"code": 403}))
        class Client:
            def __init__(self, **kwargs): calls.append(kwargs)
            async def __aenter__(self): return self
            async def __aexit__(self, *_args): pass
            get = staticmethod(fetch)
        with patch("profile_probe.aiohttp.ClientSession", Client):
            await probe_tz_profile(TOKEN, ACCOUNT, 42)
        self.assertFalse(calls[0]["trust_env"])
        self.assertEqual(type(calls[0]["cookie_jar"]).__name__, "DummyCookieJar")


if __name__ == "__main__":
    unittest.main()
