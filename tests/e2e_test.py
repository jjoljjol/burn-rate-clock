#!/usr/bin/env python3
"""Burn-Rate Clock E2E 테스트 (Playwright, Chromium headless).

- 데스크톱 1280×800 / 모바일 390×844
- 시작·일시정지·재개·종료·영수증 복사·새로고침 유지·목표 초과 경고
- 간편/상세 모드, 인원·연봉 칩, 가중치 토글, 두 단계 초기화
- console error / pageerror 0건, 가로 오버플로 0
- PWA: manifest·아이콘·서비스 워커, beforeinstallprompt preventDefault 없음
- 최종 스크린샷: downloads/burn-rate-clock-desktop.png, downloads/burn-rate-clock-mobile.png

사용법: python3 tests/e2e_test.py [-v]
"""
from __future__ import annotations

import base64
import functools
import http.server
import json
import re
import socketserver
import threading
import time
import unittest
from pathlib import Path
from urllib.request import urlopen

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
DOWNLOAD_DIR = ROOT.parents[1] / "downloads"
DOWNLOAD_DIR.mkdir(parents=True, exist_ok=True)

DESKTOP = {"width": 1280, "height": 800}
MOBILE = {"width": 390, "height": 844}

# 개인정보 검사어는 파일에 그대로 남기지 않는다.
# (검사가 지키려는 그 값을 저장소·배포본에 공개해서는 안 된다.)
ENCODED_NEEDLES = ("67CV7KKF67SJ", "Sm9uZ2Jvbmc=", "amJwYXJrMTEyMQ==")


class Server:
    def __init__(self) -> None:
        class QuietHandler(http.server.SimpleHTTPRequestHandler):
            def log_message(self, *args, **kwargs):
                pass

        handler = functools.partial(QuietHandler, directory=str(ROOT))
        self.httpd = socketserver.ThreadingTCPServer(("127.0.0.1", 0), handler)
        self.httpd.daemon_threads = True
        self.port = self.httpd.server_address[1]
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)

    def __enter__(self) -> "Server":
        self.thread.start()
        return self

    def __exit__(self, *exc) -> None:
        self.httpd.shutdown()
        self.httpd.server_close()

    @property
    def url(self) -> str:
        return f"http://127.0.0.1:{self.port}/index.html"

    @property
    def base(self) -> str:
        return f"http://127.0.0.1:{self.port}/"


class Base(unittest.TestCase):
    server: Server
    browser = None
    playwright = None

    @classmethod
    def setUpClass(cls) -> None:
        # 클래스마다 브라우저를 새로 띄운다. 오래된 렌더러가 쌓여 생기는
        # "Target crashed"를 막고, 한 클래스의 실패가 다음 클래스로 번지지 않게 한다.
        cls.browser = cls.playwright.chromium.launch(headless=True)

    @classmethod
    def tearDownClass(cls) -> None:
        if cls.browser:
            cls.browser.close()
            cls.browser = None

    def new_context(self, viewport: dict, mobile: bool = False):
        context = self.browser.new_context(
            viewport=viewport,
            device_scale_factor=2,
            is_mobile=mobile,
            has_touch=mobile,
            locale="ko-KR",
            timezone_id="Asia/Seoul",
        )
        # 광고 스크립트는 테스트 환경에서 네트워크를 타지 않게 빈 JS로 대체한다.
        context.route(
            "**/pagead2.googlesyndication.com/**",
            lambda route: route.fulfill(status=200, content_type="application/javascript", body=""),
        )
        context.grant_permissions(["clipboard-read", "clipboard-write"], origin=self.server.base.rstrip("/"))
        return context

    def new_page(self, viewport: dict, mobile: bool = False):
        context = self.new_context(viewport, mobile)
        page = context.new_page()
        errors: list[str] = []
        page.on("console", lambda msg: errors.append(f"console.{msg.type}: {msg.text}") if msg.type == "error" else None)
        page.on("pageerror", lambda err: errors.append(f"pageerror: {err}"))
        page.goto(self.server.url, wait_until="load")
        page.wait_for_selector('html[data-ready="true"]', timeout=15000)
        return context, page, errors

    def no_overflow(self, page) -> int:
        return page.evaluate(
            "() => document.documentElement.scrollWidth - document.documentElement.clientWidth"
        )

    def seed(self, page, payload: dict) -> None:
        # 앱이 pagehide에서 현재 상태를 저장하므로, 앱 밖 문서에서 값을 심은 뒤 들어간다.
        page.goto(self.server.base + "robots.txt", wait_until="load")
        page.evaluate(
            "([key, value]) => localStorage.setItem(key, value)",
            ["brc.v1", json.dumps(payload, ensure_ascii=False)],
        )
        page.goto(self.server.url, wait_until="load")
        page.wait_for_selector('html[data-ready="true"]', timeout=15000)

    def wait_cost(self, page, minimum: int = 1, timeout: int = 6000) -> int:
        page.wait_for_function(
            "(min) => Number(document.getElementById('cost').textContent.replace(/[^0-9]/g, '')) >= min",
            arg=minimum,
            timeout=timeout,
        )
        return self.cost(page)

    @staticmethod
    def cost(page) -> int:
        return int(page.inner_text("#cost").replace(",", "") or 0)


# ---------------------------------------------------------------- 데스크톱

class DesktopTests(Base):
    def setUp(self) -> None:
        self.context, self.page, self.errors = self.new_page(DESKTOP)
        self.addCleanup(self.context.close)

    def test_01_loads_with_expected_defaults(self):
        page = self.page
        self.assertIn("Burn-Rate Clock", page.title())
        self.assertTrue(page.is_visible("#clock"))
        self.assertEqual(page.inner_text("#cost"), "0")
        self.assertEqual(page.inner_text("#status"), "대기")
        self.assertEqual(page.inner_text("#headcount"), "5명")
        self.assertEqual(page.inner_text("#rate-hour"), "₩171,875")
        self.assertEqual(page.inner_text("#rate-min"), "₩2,865")
        self.assertEqual(page.inner_text("#target-label"), "목표 30분")
        self.assertEqual(len(page.query_selector_all(".items .item")), 6)
        self.assertEqual(self.no_overflow(page), 0)
        self.assertEqual(self.errors, [])

    def test_02_start_ticks_and_pause_resume(self):
        page = self.page
        page.click("#btn-start")
        self.assertEqual(page.inner_text("#status"), "진행 중")
        first = self.wait_cost(page, 2)
        self.assertGreater(first, 0)
        page.wait_for_function("() => document.getElementById('elapsed').textContent !== '00:00'", timeout=4000)
        page.wait_for_timeout(700)
        second = self.cost(page)
        self.assertGreater(second, first)

        page.click("#btn-pause")
        self.assertEqual(page.inner_text("#status"), "일시정지")
        paused_cost = self.cost(page)
        page.wait_for_timeout(700)
        self.assertEqual(self.cost(page), paused_cost)

        page.click("#btn-start")  # 계속하기
        self.assertEqual(page.inner_text("#status"), "진행 중")
        page.wait_for_timeout(600)
        self.assertGreater(self.cost(page), paused_cost)
        self.assertEqual(self.errors, [])

    def test_03_end_meeting_receipt_and_copy(self):
        page = self.page
        page.fill("#meeting-name", "주간 스프린트 회의")
        page.click("#btn-start")
        self.wait_cost(page, 2)
        page.wait_for_timeout(1100)
        page.click("#btn-end")

        self.assertTrue(page.is_visible("#receipt"))
        self.assertEqual(page.inner_text("#receipt-name"), "주간 스프린트 회의")
        self.assertIn("5명 (참석자 5)", page.inner_text("#receipt-people"))
        total = int(page.inner_text("#receipt-cost").replace("₩", "").replace(",", ""))
        self.assertGreater(total, 0)
        self.assertEqual(page.inner_text("#status"), "종료")

        page.click("#btn-copy")
        page.wait_for_timeout(300)
        clipboard = page.evaluate("() => navigator.clipboard.readText()")
        self.assertIn("회의 영수증", clipboard)
        self.assertIn("주간 스프린트 회의", clipboard)
        self.assertIn("총 비용", clipboard)
        self.assertIn("Burn-Rate Clock", clipboard)
        self.assertIn("복사했습니다", page.inner_text("#copy-status"))

        self.assertEqual(len(page.query_selector_all(".history-item")), 1)
        self.assertEqual(self.no_overflow(page), 0)
        self.assertEqual(self.errors, [])

    def test_04_receipt_and_settings_survive_reload(self):
        page = self.page
        page.fill("#meeting-name", "새로고침 테스트")
        page.click("#btn-start")
        self.wait_cost(page, 1)
        page.click("#btn-end")
        page.reload(wait_until="load")
        page.wait_for_selector('html[data-ready="true"]')
        self.assertTrue(page.is_visible("#receipt"))
        self.assertEqual(page.inner_text("#receipt-name"), "새로고침 테스트")
        self.assertEqual(page.input_value("#meeting-name"), "새로고침 테스트")
        self.assertEqual(len(page.query_selector_all(".history-item")), 1)

    def test_05_running_meeting_continues_after_reload(self):
        page = self.page
        page.click("#btn-start")
        self.wait_cost(page, 2)
        page.wait_for_timeout(1200)
        page.reload(wait_until="load")
        page.wait_for_selector('html[data-ready="true"]')
        self.assertEqual(page.inner_text("#status"), "진행 중")
        elapsed = page.inner_text("#elapsed")
        self.assertNotEqual(elapsed, "00:00")

    def test_06_over_target_warning(self):
        page = self.page
        started = int(time.time() * 1000) - 95_000
        self.seed(page, {
            "settings": {"mode": "simple", "count": 5, "salary": 55_000_000, "targetMinutes": 1},
            "session": {"status": "running", "startedAt": started, "accumulatedMs": 0},
            "history": [],
        })
        self.assertEqual(page.inner_text("#status"), "목표 초과")
        self.assertEqual(page.get_attribute("#clock", "data-state"), "over")
        self.assertTrue(page.is_visible("#overrun"))
        text = page.inner_text("#overrun")
        self.assertIn("목표 1분을", text)
        self.assertIn("넘겼습니다", text)
        self.assertIn("초과", page.inner_text("#target-label"))
        self.assertGreater(self.cost(page), 4_000)
        self.assertEqual(self.errors, [])

    def test_07_detail_mode_roles(self):
        page = self.page
        page.click('[data-mode="detail"]')
        self.assertTrue(page.is_visible("#detail-panel"))
        self.assertFalse(page.is_visible("#simple-panel"))
        self.assertEqual(len(page.query_selector_all(".role-row")), 4)
        self.assertEqual(page.inner_text("#headcount"), "5명")

        page.click("#btn-add-role")
        self.assertEqual(len(page.query_selector_all(".role-row")), 5)
        last = page.query_selector_all(".role-row")[-1]
        count_input = last.query_selector(".role-count")
        count_input.fill("2")
        page.wait_for_timeout(150)
        self.assertEqual(page.inner_text("#headcount"), "7명")

        last.query_selector(".role-del").click()
        self.assertEqual(len(page.query_selector_all(".role-row")), 4)
        self.assertEqual(page.inner_text("#headcount"), "5명")
        self.assertEqual(self.errors, [])

    def test_08_detail_mode_cost_matches_formula(self):
        page = self.page
        page.click('[data-mode="detail"]')
        rows = page.query_selector_all(".role-row")
        # 주니어 2(4,000만) · 시니어 2(6,500만) · 팀장 1(8,500만) · 임원 0
        self.assertEqual(page.inner_text("#rate-hour"), "₩184,375")
        rows[3].query_selector(".role-count").fill("1")
        page.wait_for_timeout(150)
        # 184,375 + 81,250 = 265,625
        self.assertEqual(page.inner_text("#rate-hour"), "₩265,625")
        self.assertEqual(page.inner_text("#headcount"), "6명")

    def test_09_count_and_salary_chips(self):
        page = self.page
        page.click('[data-count="8"]')
        self.assertEqual(page.inner_text("#headcount"), "8명")
        self.assertEqual(page.inner_text("#rate-hour"), "₩275,000")
        page.click('[data-salary="80000000"]')
        self.assertEqual(page.input_value("#salary"), "80000000")
        self.assertEqual(page.inner_text("#salary-out"), "8,000만원")
        self.assertEqual(page.inner_text("#rate-hour"), "₩400,000")
        page.click("#count-plus")
        self.assertEqual(page.inner_text("#headcount"), "9명")
        page.click("#count-minus")
        self.assertEqual(page.inner_text("#headcount"), "8명")

    def test_10_multiplier_toggle(self):
        page = self.page
        page.click('[data-multiplier="1"]')
        self.assertEqual(page.inner_text("#rate-hour"), "₩132,212")  # 5 × 26,442.31
        page.click('[data-multiplier="1.3"]')
        self.assertEqual(page.inner_text("#rate-hour"), "₩171,875")

    def test_11_target_chips_and_custom(self):
        page = self.page
        page.click('[data-target="15"]')
        self.assertEqual(page.input_value("#target-minutes"), "15")
        self.assertEqual(page.inner_text("#target-label"), "목표 15분")
        page.fill("#target-minutes", "45")
        page.wait_for_timeout(150)
        self.assertEqual(page.inner_text("#target-label"), "목표 45분")

    def test_12_reset_needs_two_clicks(self):
        page = self.page
        page.click("#btn-start")
        self.wait_cost(page, 1)
        page.click("#btn-reset")
        self.assertIn("한 번 더", page.inner_text("#btn-reset"))
        self.assertNotEqual(page.inner_text("#cost"), "0")
        page.click("#btn-reset")
        self.assertEqual(page.inner_text("#cost"), "0")
        self.assertEqual(page.inner_text("#status"), "대기")
        self.assertEqual(page.inner_text("#elapsed"), "00:00")

    def test_13_zero_attendees_disables_start(self):
        page = self.page
        page.fill("#count", "0")
        page.wait_for_timeout(150)
        self.assertEqual(page.inner_text("#headcount"), "0명")
        self.assertTrue(page.get_attribute("#btn-start", "disabled") is not None)
        self.assertIn("0명", page.inner_text("#summary"))

    def test_14_savings_and_conversion(self):
        page = self.page
        self.assertEqual(page.inner_text("#savings-amount"), "₩42,968")  # 171,875 × 15/60
        self.assertEqual(page.inner_text("#savings-day"), "₩128,906")
        self.assertEqual(page.inner_text("#savings-month"), "₩2,578,125")
        page.click("#btn-start")
        self.wait_cost(page, 1)
        self.assertIn("₩", page.inner_text("#convert-summary"))
        self.assertNotIn("아직 0원", page.inner_text("#convert-summary"))

    def test_15_partner_slot_hidden_while_empty(self):
        page = self.page
        slot = page.query_selector("#PARTNER_RECOMMENDATION_SLOT")
        self.assertIsNotNone(slot)
        # 빈 제휴 슬롯은 방문자에게 보이지 않는다 (채울 때 hidden을 지운다)
        self.assertFalse(page.is_visible("#PARTNER_RECOMMENDATION_SLOT"))
        self.assertIn("PARTNER SLOT", slot.text_content())

    def test_16_items_card_shows_item_names_and_counts(self):
        page = self.page
        started = int(time.time() * 1000) - 22 * 60 * 1000
        self.seed(page, {
            "settings": {"mode": "simple", "count": 5, "salary": 55_000_000, "targetMinutes": 30},
            "session": {"status": "running", "startedAt": started, "accumulatedMs": 0},
            "history": [],
        })
        page.wait_for_timeout(400)
        rows = page.eval_on_selector_all(
            ".items .item",
            "nodes => nodes.map(n => { const spans = n.querySelectorAll('.item-top span');"
            " return { emoji: spans[0].innerText.trim(), name: spans[1].innerText.trim(),"
            " count: n.querySelector('.item-count').innerText.replace('개', '').trim() }; })",
        )
        self.assertEqual([row["name"] for row in rows], ["아메리카노", "김밥", "국밥", "치킨", "영화 관람", "책"])
        self.assertEqual([row["emoji"] for row in rows], ["☕", "🍙", "🍲", "🍗", "🎬", "📚"])
        for row in rows:
            self.assertRegex(row["count"], r"^\d+(\.\d)?$")
        # 하단 문장은 품목 이름 + 개수여야 한다("지금까지의 회의비는 70 70개 값입니다" 금지).
        foot = page.inner_text("#convert-foot")
        self.assertRegex(foot, r"지금까지의 회의비는 (아메리카노|김밥|국밥|치킨|영화 관람|책) \d+(\.\d)?개 값입니다")

    def test_17_receipt_items_use_item_names(self):
        page = self.page
        started = int(time.time() * 1000) - 32 * 60 * 1000
        self.seed(page, {
            "settings": {"mode": "simple", "count": 5, "salary": 55_000_000, "meetingName": "주간 스프린트 회의",
                         "targetMinutes": 30},
            "session": {"status": "running", "startedAt": started, "accumulatedMs": 0},
            "history": [],
        })
        page.wait_for_timeout(300)
        page.click("#btn-end")
        page.wait_for_selector("#receipt:not([hidden])")
        text = page.inner_text("#receipt-items")
        self.assertIn("김밥 ×26", text)
        self.assertIn("아메리카노 ×20", text)
        self.assertNotRegex(text, r"\d+(\.\d)? ×\d+")

    def test_18_legacy_receipt_with_numeric_label_is_repaired(self):
        page = self.page
        ended = int(time.time() * 1000)
        legacy_receipt = {
            "name": "주간 스프린트 회의",
            "targetSeconds": 1800,
            "startedAt": ended - 1920_000,
            "endedAt": ended,
            "seconds": 1920,
            "duration": "32분",
            "headcount": 5,
            "people": [{"label": "참석자", "count": 5}],
            "totalHourly": 171_875,
            "cost": 91_666.67,
            "overSeconds": 120,
            "overrun": True,
            "overrunCost": 5_729.17,
            # 이전 버전이 저장한 모양: label에 이름 대신 개수가 들어 있다.
            "items": [
                {"id": "gimbap", "label": "26", "emoji": "🍙", "count": 26.19},
                {"id": "americano", "label": "20", "emoji": "☕", "count": 20.37},
                {"id": "gukbap", "label": "9.1", "emoji": "🍲", "count": 9.17},
                {"id": "chicken", "label": "4.1", "emoji": "🍗", "count": 4.17},
                {"id": "movie", "label": "6.1", "emoji": "🎬", "count": 6.11},
                {"id": "book", "label": "5.0", "emoji": "📚", "count": 5.09},
            ],
        }
        self.seed(page, {
            "settings": {"mode": "simple", "count": 5, "salary": 55_000_000},
            "session": {"status": "ended", "startedAt": None, "accumulatedMs": 0, "endedAt": ended},
            "receipt": legacy_receipt,
            "history": [],
        })
        page.wait_for_timeout(300)
        self.assertTrue(page.is_visible("#receipt"))
        text = page.inner_text("#receipt-items")
        self.assertIn("김밥 ×26", text)
        self.assertIn("아메리카노 ×20", text)
        self.assertIn("국밥 ×9.1", text)
        self.assertNotRegex(text, r"\d+(\.\d)? ×\d+")

    def test_19_desktop_screenshot(self):
        page = self.page
        started = int(time.time() * 1000) - 22 * 60 * 1000
        self.seed(page, {
            "settings": {"mode": "detail", "targetMinutes": 30, "meetingName": "주간 스프린트 회의",
                         "roles": [
                             {"id": "exec", "label": "임원", "count": 1, "salary": 130_000_000},
                             {"id": "lead", "label": "팀장", "count": 2, "salary": 85_000_000},
                             {"id": "senior", "label": "시니어", "count": 3, "salary": 65_000_000},
                             {"id": "junior", "label": "주니어", "count": 2, "salary": 40_000_000},
                         ]},
            "session": {"status": "running", "startedAt": started, "accumulatedMs": 0},
            "history": [],
        })
        page.wait_for_timeout(400)
        self.assertGreater(self.cost(page), 100_000)
        page.screenshot(path=str(DOWNLOAD_DIR / "burn-rate-clock-desktop.png"), full_page=False)
        self.assertTrue((DOWNLOAD_DIR / "burn-rate-clock-desktop.png").exists())


# ---------------------------------------------------------------- 모바일

class MobileTests(Base):
    def setUp(self) -> None:
        self.context, self.page, self.errors = self.new_page(MOBILE, mobile=True)
        self.addCleanup(self.context.close)

    def test_01_mobile_layout_order_and_no_overflow(self):
        page = self.page
        self.assertEqual(self.no_overflow(page), 0)
        clock = page.query_selector("#clock").bounding_box()
        settings = page.query_selector(".settings").bounding_box()
        convert = page.query_selector(".convert").bounding_box()
        self.assertLess(clock["y"], settings["y"])
        self.assertLess(settings["y"], convert["y"])
        for box in (clock, settings, convert):
            self.assertLessEqual(box["x"] + box["width"], 391)

        # 환산 카드는 좁은 화면에서 2열
        columns = page.evaluate("() => getComputedStyle(document.querySelector('.items')).gridTemplateColumns")
        self.assertEqual(len(columns.split(" ")), 2)

        for selector in ["#btn-start", "#count-plus", ".chip"]:
            height = page.query_selector(selector).bounding_box()["height"]
            self.assertGreaterEqual(height, 44)

    def test_02_mobile_start_pause_end(self):
        page = self.page
        page.tap("#btn-start")
        self.assertEqual(page.inner_text("#status"), "진행 중")
        self.wait_cost(page, 1)
        page.tap("#btn-pause")
        self.assertEqual(page.inner_text("#status"), "일시정지")
        page.tap("#btn-end")
        self.assertTrue(page.is_visible("#receipt"))
        box = page.query_selector("#receipt .receipt-paper").bounding_box()
        self.assertLessEqual(box["x"] + box["width"], 391)
        self.assertEqual(self.no_overflow(page), 0)
        self.assertEqual(self.errors, [])

    def test_03_mobile_guide_and_privacy(self):
        page = self.page
        for name in ("guide.html", "privacy.html"):
            page.goto(self.server.base + name, wait_until="load")
            self.assertEqual(page.evaluate("() => document.documentElement.scrollWidth - document.documentElement.clientWidth"), 0, name)
            self.assertTrue(page.is_visible("h1"))
        self.assertEqual(self.errors, [])

    def test_04_mobile_screenshot(self):
        page = self.page
        started = int(time.time() * 1000) - 18 * 60 * 1000
        self.seed(page, {
            "settings": {"mode": "simple", "count": 6, "salary": 60_000_000, "targetMinutes": 30,
                         "meetingName": "기획 리뷰"},
            "session": {"status": "running", "startedAt": started, "accumulatedMs": 0},
            "history": [],
        })
        page.wait_for_timeout(400)
        page.screenshot(path=str(DOWNLOAD_DIR / "burn-rate-clock-mobile.png"), full_page=True, scale="css")
        self.assertTrue((DOWNLOAD_DIR / "burn-rate-clock-mobile.png").exists())


# ---------------------------------------------------------------- PWA·정적 검사

class PWATests(Base):
    def setUp(self) -> None:
        self.context, self.page, self.errors = self.new_page(DESKTOP)
        self.addCleanup(self.context.close)

    def fetch(self, path: str) -> tuple[int, bytes]:
        with urlopen(self.server.base + path, timeout=10) as response:
            return response.status, response.read()

    def test_01_manifest(self):
        status, body = self.fetch("manifest.webmanifest")
        self.assertEqual(status, 200)
        manifest = json.loads(body)
        self.assertEqual(manifest["start_url"], "./")
        self.assertEqual(manifest["display"], "standalone")
        sizes = {(icon["src"], icon.get("purpose")) for icon in manifest["icons"]}
        self.assertIn(("icon-192.png", "any"), sizes)
        self.assertIn(("icon-512.png", "any"), sizes)
        self.assertIn(("icon-maskable-512.png", "maskable"), sizes)
        self.assertIn(("icon.svg", "any"), sizes)
        self.assertEqual(page_link_manifest(self.page), "manifest.webmanifest")

    def test_02_icons_exist_with_right_size(self):
        for src, expected in (("icon-192.png", 192), ("icon-512.png", 512), ("icon-maskable-512.png", 512)):
            status, body = self.fetch(src)
            self.assertEqual(status, 200, src)
            self.assertEqual(body[:8], b"\x89PNG\r\n\x1a\n", src)
            width = int.from_bytes(body[16:20], "big")
            height = int.from_bytes(body[20:24], "big")
            self.assertEqual((width, height), (expected, expected), src)

    def test_03_service_worker_registers_and_shell_files_exist(self):
        self.page.wait_for_function(
            "() => navigator.serviceWorker.getRegistration().then((reg) => Boolean(reg))",
            timeout=10000,
        )
        shell = re.findall(r"'\./([^']*)'", (ROOT / "sw.js").read_text(encoding="utf-8"))
        self.assertGreaterEqual(len(shell), 10)
        for path in shell:
            status, _ = self.fetch(path)
            self.assertEqual(status, 200, path)

    def test_04_beforeinstallprompt_is_not_intercepted(self):
        source = (ROOT / "app.js").read_text(encoding="utf-8")
        self.assertIn("beforeinstallprompt", source)
        self.assertIsNone(re.search(r"preventDefault\s*\(", source), "preventDefault 호출이 없어야 한다")
        self.assertIsNone(re.search(r"event\.returnValue\s*=", source), "브라우저 기본 동작을 막지 않는다")

    def test_05_head_has_adsense_and_meta(self):
        content = self.page.content()
        self.assertIn("ca-pub-9123074917105769", content)
        self.assertIn('name="google-adsense-account"', content)
        self.assertEqual(
            self.page.get_attribute('meta[name="google-adsense-account"]', "content"),
            "ca-pub-9123074917105769",
        )
        canonical = self.page.get_attribute('link[rel="canonical"]', "href")
        self.assertEqual(canonical, "https://jjoljjol.github.io/burn-rate-clock/")

    def test_06_guide_privacy_sitemap_robots(self):
        self.page.goto(self.server.base + "guide.html", wait_until="load")
        self.assertIn("계산", self.page.inner_text("h1"))
        faq = self.page.query_selector_all("details.faq")
        self.assertGreaterEqual(len(faq), 8)
        ld = self.page.eval_on_selector('script[type="application/ld+json"]', "node => node.textContent")
        data = json.loads(ld)
        self.assertEqual(data["@type"], "FAQPage")
        self.assertGreaterEqual(len(data["mainEntity"]), 8)

        self.page.goto(self.server.base + "privacy.html", wait_until="load")
        self.assertIn("개인정보", self.page.inner_text("h1"))
        text = self.page.inner_text("article")
        self.assertIn("서버", text)
        self.assertIn("localStorage", text)

        self.page.goto(self.server.base + "terms.html", wait_until="load")
        self.assertIn("이용약관", self.page.inner_text("h1"))
        self.assertIn("추정치", self.page.inner_text("article"))

        status, sitemap = self.fetch("sitemap.xml")
        self.assertEqual(status, 200)
        self.assertIn("burn-rate-clock/guide.html", sitemap.decode("utf-8"))
        self.assertIn("burn-rate-clock/terms.html", sitemap.decode("utf-8"))
        status, robots = self.fetch("robots.txt")
        self.assertEqual(status, 200)
        self.assertIn("burn-rate-clock/sitemap.xml", robots.decode("utf-8"))

    def test_07_no_personal_names_anywhere(self):
        needles = [base64.b64decode(value).decode("utf-8") for value in ENCODED_NEEDLES]
        offenders = []
        for path in ROOT.rglob("*"):
            if not path.is_file() or ".git" in path.parts:
                continue
            if path.suffix.lower() not in {".html", ".js", ".css", ".json", ".xml", ".txt", ".md", ".webmanifest", ".py", ".yml"}:
                continue
            text = path.read_text(encoding="utf-8", errors="ignore")
            for needle in needles:
                if needle in text:
                    # 파일 경로만 남긴다. 찾은 값을 메시지에 되풀이하지 않는다.
                    offenders.append(f"{path.relative_to(ROOT)} ({path.suffix})")
        self.assertEqual(offenders, [])

    def test_08_desktop_docs_no_overflow(self):
        for name in ("guide.html", "privacy.html", "terms.html"):
            self.page.goto(self.server.base + name, wait_until="load")
            overflow = self.page.evaluate("() => document.documentElement.scrollWidth - document.documentElement.clientWidth")
            self.assertEqual(overflow, 0, name)
        self.assertEqual(self.errors, [])


def page_link_manifest(page) -> str:
    return page.get_attribute('link[rel="manifest"]', "href")


def main() -> int:
    with Server() as server:
        Base.server = server
        with sync_playwright() as p:
            Base.playwright = p
            suite = unittest.TestSuite()
            loader = unittest.TestLoader()
            for case in (DesktopTests, MobileTests, PWATests):
                suite.addTests(loader.loadTestsFromTestCase(case))
            runner = unittest.TextTestRunner(verbosity=2)
            result = runner.run(suite)
    return 0 if result.wasSuccessful() else 1


if __name__ == "__main__":
    raise SystemExit(main())
