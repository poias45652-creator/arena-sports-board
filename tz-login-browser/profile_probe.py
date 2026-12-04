"""Read-only TZ profile diagnostic. Never creates or changes a login session."""
import asyncio
import json
import re

import aiohttp

PROFILE_URL = "https://www.tz6868.com/api/v1/user"
PROFILE_TIMEOUT = 10.0
PROFILE_BODY_LIMIT = 128 * 1024
TOKEN_PATTERN = re.compile(r"[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\Z")


def validate_profile_probe_input(data):
    if not isinstance(data, dict) or set(data) != {"token", "expectedUsername", "expectedLoginUserId"}:
        raise ValueError("invalid_request")
    token, username, user_id = data["token"], data["expectedUsername"], data["expectedLoginUserId"]
    if not isinstance(token, str) or not 16 <= len(token) <= 3000 or not TOKEN_PATTERN.fullmatch(token):
        raise ValueError("invalid_request")
    if (not isinstance(username, str) or not username.strip() or len(username) > 128
            or any(ord(char) < 32 or ord(char) == 127 for char in username)):
        raise ValueError("invalid_request")
    if not ((type(user_id) is int and 0 <= user_id <= 9007199254740991)
            or (isinstance(user_id, str) and 0 < len(user_id) <= 128
                and all(32 < ord(char) < 127 for char in user_id))):
        raise ValueError("invalid_request")
    return token, username.strip(), str(user_id)


def business_code(value):
    if type(value) is int and 0 <= value <= 999999:
        return value
    if isinstance(value, str) and re.fullmatch(r"[0-9]{1,6}", value):
        return int(value)
    return None


async def read_profile(fetch, token=None):
    headers = {"Accept": "application/json"}
    if token is not None:
        headers["Authorization"] = "Bearer " + token
    try:
        # The explicit timeout also bounds injected transports and body streaming.
        async with asyncio.timeout(PROFILE_TIMEOUT):
            async with fetch(PROFILE_URL, headers=headers, allow_redirects=False,
                             timeout=aiohttp.ClientTimeout(total=PROFILE_TIMEOUT), ssl=True) as response:
                status = response.status
                if type(status) is not int or not 100 <= status <= 599:
                    return "invalid_response", None
                if 300 <= status < 400:
                    return status, None
                if response.headers.get("cf-mitigated", "").strip().lower() == "challenge":
                    return status, None
                content_type = response.headers.get("Content-Type", "").split(";", 1)[0].strip().lower()
                if content_type != "application/json":
                    return status, None
                declared = response.headers.get("Content-Length")
                if declared is not None and (not declared.isdigit() or int(declared) > PROFILE_BODY_LIMIT):
                    return status, None
                raw = bytearray()
                async for chunk in response.content.iter_chunked(16384):
                    if len(raw) + len(chunk) > PROFILE_BODY_LIMIT:
                        return status, None
                    raw.extend(chunk)
                try:
                    payload = json.loads(raw.decode("utf-8"))
                    return status, payload if isinstance(payload, dict) else None
                except (ValueError, UnicodeError):
                    return status, None
                finally:
                    raw.clear()
    except TimeoutError:
        return "timeout", None
    except Exception:
        # Do not return exception strings, upstream bodies, URLs, or headers.
        return "network_error", None
    finally:
        headers.clear()


def profile_details(payload):
    data = payload.get("data") if isinstance(payload, dict) else None
    data = data if isinstance(data, dict) else {}
    user_id, account = data.get("user_id"), data.get("user_primary_account")
    id_type = "number" if type(user_id) is int else "string" if isinstance(user_id, str) else "missing" if user_id is None else "invalid"
    valid_id = ((type(user_id) is int and 0 <= user_id <= 9007199254740991)
                or (isinstance(user_id, str) and 0 < len(user_id) <= 128
                    and all(32 < ord(char) < 127 for char in user_id)))
    valid_account = (isinstance(account, str) and 0 < len(account.strip()) <= 128
                     and not any(ord(char) < 32 or ord(char) == 127 for char in account))
    # Any identity-shaped value makes an anonymous response inconclusive, even
    # if the API simultaneously labels it as denied or omits another field.
    has_identity = any(value is not None and value != "" for key, value in data.items()
                       if key in {"user_id", "user_primary_account", "user_secondary_account", "user_name", "username", "id"})
    return user_id, account, id_type, valid_id and valid_account, has_identity


async def _probe(token, expected_username, expected_login_user_id, fetch):
    status, payload = await read_profile(fetch, token)
    code = business_code(payload.get("code")) if isinstance(payload, dict) else None
    user_id, account, id_type, valid_identity, _ = profile_details(payload)
    account_matches = isinstance(account, str) and account.strip().lower() == expected_username.lower()
    id_matches = user_id is not None and str(user_id) == expected_login_user_id
    result = {"status": status, "businessCode": code, "accountMatches": account_matches,
              "profileUserIdMatchesLoginId": id_matches, "profileUserIdType": id_type,
              "authenticated": False, "anonymousControl": None}
    if isinstance(payload, dict):
        payload.clear()
    if status != 200 or code != 200 or not account_matches:
        return result
    anonymous_status, anonymous = await read_profile(fetch)
    anonymous_code = business_code(anonymous.get("code")) if isinstance(anonymous, dict) else None
    _, _, _, _, has_identity = profile_details(anonymous)
    result["anonymousControl"] = {"status": anonymous_status, "businessCode": anonymous_code,
                                  "hasIdentity": has_identity}
    # An HTML challenge, redirect, timeout, or contradictory success is never
    # evidence that the API authenticated the first request.
    denied = (isinstance(anonymous, dict) and not has_identity
              and anonymous_status in (200, 401, 403) and anonymous_code in (401, 403))
    result["authenticated"] = bool(valid_identity and denied)
    if isinstance(anonymous, dict):
        anonymous.clear()
    return result


async def probe_tz_profile(token, expected_username, expected_login_user_id, *, fetch=None):
    token, expected_username, expected_login_user_id = validate_profile_probe_input({
        "token": token, "expectedUsername": expected_username, "expectedLoginUserId": expected_login_user_id})
    if fetch is not None:
        return await _probe(token, expected_username, expected_login_user_id, fetch)
    # Do not read proxy configuration or keep/send cookies between requests.
    async with aiohttp.ClientSession(cookie_jar=aiohttp.DummyCookieJar(), trust_env=False) as client:
        return await _probe(token, expected_username, expected_login_user_id, client.get)
