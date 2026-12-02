import asyncio
import time
import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock
from aiohttp import web
from aiohttp.test_utils import TestClient, TestServer
import screen

class GuestScreenTest(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.ip = "192.0.2.48"
        self.screen = screen.Screen(self.ip,time.monotonic()+15)
        self.screen.page = SimpleNamespace(mouse=SimpleNamespace(click=AsyncMock()))
        self.screen.jpeg = b"test pixels"
        screen.sessions[self.screen.id] = self.screen
        screen.origin = "https://screen.example"
        app=web.Application()
        app.router.add_get("/s/{id}",screen.view)
        app.router.add_get("/s/{id}/live",screen.live)
        app.router.add_post("/sessions",screen.start_session)
        self.client=TestClient(TestServer(app))
        await self.client.start_server()
    async def asyncTearDown(self):
        await self.client.close()
        await self.screen.close()
    async def test_only_bound_ip_can_open_or_control(self):
        path="/s/"+self.screen.id
        self.assertEqual((await self.client.get(path,headers={"cf-connecting-ip":"192.0.2.9"})).status,403)
        self.assertEqual((await self.client.post("/sessions",json={})).status,403)
        headers={"cf-connecting-ip":self.ip,"Origin":screen.origin}
        response=await self.client.get(path,headers=headers)
        self.assertEqual(response.status,200)
        self.assertNotIn("ofalive",await response.text())
        ws=await self.client.ws_connect(path+"/live",headers=headers)
        self.assertEqual(await ws.receive_bytes(),b"test pixels")
        await ws.send_json({"type":"click","x":.5,"y":.25})
        for _ in range(20):
            if self.screen.page.mouse.click.called:break
            await asyncio.sleep(.01)
        self.screen.page.mouse.click.assert_awaited_once()
        self.screen.end=time.monotonic()-.01
        await ws.send_json({"type":"click","x":.1,"y":.1})
        await asyncio.wait_for(ws.receive(),2)
        self.screen.page.mouse.click.assert_awaited_once()
        self.assertEqual((await self.client.get(path,headers=headers)).status,410)
        await ws.close()
    def test_upstream_allowlist(self):
        self.assertTrue(screen.allowed("https://gs1.ofalive99.net/?token=fixture"))
        for url in ["http://gs1.ofalive99.net/?token=a","https://gs1.ofalive99.net.evil.test/?token=a","https://gsa.ofalive99.net/"]:
            self.assertFalse(screen.allowed(url))


class BrowserStartupTest(unittest.IsolatedAsyncioTestCase):
    def make_driver(self, launch):
        from unittest.mock import MagicMock
        manager = MagicMock()
        manager.start = AsyncMock(return_value=SimpleNamespace(
            chromium=SimpleNamespace(launch=AsyncMock(side_effect=launch))))
        manager.__aexit__ = AsyncMock()
        return manager

    async def test_slots_respond_during_startup_and_browser_callers_share_one_launch(self):
        from unittest.mock import patch
        runtime = screen.BrowserRuntime()
        started, proceed = asyncio.Event(), asyncio.Event()
        browser = SimpleNamespace(is_connected=lambda: True, new_context=AsyncMock(), close=AsyncMock())

        async def launch(**kwargs):
            started.set()
            await proceed.wait()
            return browser

        manager = self.make_driver(launch)
        app = web.Application()
        screen.staging.install(app, screen.Screen, {}, screen.same_ip, screen.allowed)
        app.router.add_get("/", screen.health)
        app.cleanup_ctx.append(screen.lifecycle)
        key = "k" * 32
        with (patch.object(screen, "async_playwright", return_value=manager) as factory,
              patch.object(screen, "browser", runtime), patch.object(screen, "key", key),
              patch.object(screen.staging, "SCREEN_KEY", key),
              patch.object(screen.staging, "credentials", return_value={2: True})):
            async with TestClient(TestServer(app)) as client:
                await asyncio.wait_for(started.wait(), 1)
                self.assertFalse((await (await client.get("/")).json())["ready"])
                self.assertEqual((await client.get("/staging/slots")).status, 403)
                response = await client.get("/staging/slots", headers={"Authorization":"Bearer " + key})
                self.assertEqual(await response.json(), {"slots":[2]})
                cancelled = asyncio.create_task(runtime.new_context())
                first = asyncio.create_task(runtime.new_context(locale="zh-TW"))
                second = asyncio.create_task(runtime.new_context())
                await asyncio.sleep(0)
                cancelled.cancel()
                with self.assertRaises(asyncio.CancelledError):
                    await cancelled
                self.assertFalse(first.done())
                browser.new_context.assert_not_called()
                proceed.set()
                await asyncio.wait_for(asyncio.gather(first, second), 1)
                self.assertTrue((await (await client.get("/")).json())["ready"])
                factory.assert_called_once()
                self.assertEqual(browser.new_context.await_count, 2)
            manager.__aexit__.assert_awaited_once()
            browser.close.assert_awaited_once()
            self.assertFalse(runtime.ready)

    async def test_failed_start_releases_driver_and_next_call_recovers(self):
        from unittest.mock import patch
        browser = SimpleNamespace(is_connected=lambda: True, new_context=AsyncMock(), close=AsyncMock())

        async def fail(**kwargs):
            raise RuntimeError("fixture")

        async def succeed(**kwargs):
            return browser

        failed, healthy = self.make_driver(fail), self.make_driver(succeed)
        runtime = screen.BrowserRuntime()
        with patch.object(screen, "async_playwright", side_effect=[failed, healthy]) as create:
            with self.assertRaises(web.HTTPServiceUnavailable) as first:
                await runtime.new_context()
            self.assertEqual(first.exception.text, "browser_not_ready")
            failed.__aexit__.assert_awaited_once()
            self.assertFalse(runtime.ready)
            await runtime.new_context()
            self.assertTrue(runtime.ready)
            self.assertEqual(create.call_count, 2)
            await runtime.close()
            healthy.__aexit__.assert_awaited_once()
            browser.close.assert_awaited_once()

    async def test_stalled_launch_times_out_and_shutdown_releases_driver(self):
        from unittest.mock import patch
        started = asyncio.Event()

        async def stall(**kwargs):
            started.set()
            await asyncio.Event().wait()

        runtime = screen.BrowserRuntime()
        runtime.startup_timeout = .05
        manager = self.make_driver(stall)
        with patch.object(screen, "async_playwright", return_value=manager):
            runtime.warm()
            await asyncio.wait_for(started.wait(), 1)
            with self.assertRaises(web.HTTPServiceUnavailable) as failure:
                await asyncio.wait_for(runtime.new_context(), 1)
            self.assertEqual(failure.exception.text, "browser_not_ready")
            await runtime.close()
            manager.__aexit__.assert_awaited_once()
            self.assertFalse(runtime.ready)
