from __future__ import annotations

import asyncio
import json
from pathlib import Path
from typing import Any

import httpx
from fastapi.testclient import TestClient

from app.config import Settings, load_settings
from app.db import VinylStore
from app.main import create_app
from app.services.notifier import NotifierService, redact_telegram_secret
from app.services.wantlist_monitor import WantlistMonitorService


class _FakeSyncState:
    is_running = False


class _FakeStatsClient:
    def __init__(self, stats_seq: dict[int, list[dict[str, Any]]]) -> None:
        self.is_configured = True
        self._seq = {k: list(v) for k, v in stats_seq.items()}

    async def get_marketplace_stats(
        self,
        release_id: int,
        currency: str = "USD",
        *,
        priority: str = "high",
    ) -> dict[str, Any]:
        items = self._seq[release_id]
        if len(items) > 1:
            return items.pop(0)
        return items[0]


def _make_settings(
    tmp_path: Path,
    *,
    bot_token: str | None = "123456:SECRET_TEST_TOKEN_XYZ",
    chat_id: str | None = "-100999888777",
    thread_id: int | None = None,
    app_public_url: str | None = None,
    api_base: str = "https://api.telegram.test",
) -> Settings:
    return Settings(
        data_dir=tmp_path,
        db_path=tmp_path / "vinyl.db",
        static_dir=tmp_path / "static",
        discogs_token=None,
        discogs_username="demo",
        discogs_env_file=None,
        legacy_vinyl_dir=None,
        enable_scheduler=False,
        telegram_bot_token=bot_token,
        telegram_chat_id=chat_id,
        telegram_thread_id=thread_id,
        telegram_api_base=api_base,
        telegram_timeout_seconds=5.0,
        app_public_url=app_public_url,
    )


def _seed_wantlist_item(
    store: VinylStore,
    release_id: int = 555001,
    *,
    title: str = "Echoes & <Shadows>",
    artists: list[str] | None = None,
    priority: str = "high",
    cover_image: str | None = None,
    thumb: str | None = None,
    target_price_usd: float | None = 50.0,
) -> dict[str, Any]:
    store.replace_wantlist(
        [
            {
                "want_id": release_id,
                "release_id": release_id,
                "title": title,
                "artists": artists if artists is not None else ["A & B <Band>"],
                "year": 2024,
                "genres": ["Electronic"],
                "styles": ["Soundtrack"],
                "labels": [{"name": "Test Label", "catno": "TL-01"}],
                "formats": [{"name": "Vinyl", "qty": "2", "descriptions": ["LP"]}],
                "cover_image": cover_image,
                "thumb": thumb,
                "master_id": None,
                "resource_url": f"https://api.discogs.com/releases/{release_id}",
                "lowest_price": 80.0,
                "num_for_sale": 0,
                "synced_at": "2026-12-20T00:00:00+00:00",
            }
        ]
    )
    store.upsert_wantlist_watch(
        release_id,
        {"priority": priority, "target_price_usd": target_price_usd},
    )
    item = store.get_wantlist_item(release_id)
    assert item is not None
    return item


def _make_alert(release_id: int = 555001, **overrides: Any) -> dict[str, Any]:
    base: dict[str, Any] = {
        "id": 1,
        "release_id": release_id,
        "title": "Echoes & <Shadows>",
        "alert_type": "back_in_stock",
        "old_price": 80.0,
        "new_price": 45.0,
        "target_price": 50.0,
        "num_for_sale": 2,
    }
    base.update(overrides)
    return base


def test_load_settings_reads_telegram_env_file_and_app_public_url(
    tmp_path: Path, monkeypatch
) -> None:
    env_file = tmp_path / "telegram.env"
    env_file.write_text(
        "\n".join(
            [
                'TELEGRAM_BOT_TOKEN="98765:FILE_SECRET_TOKEN"',
                "TELEGRAM_CHAT_ID=-1001234567890",
                "TELEGRAM_THREAD_ID=42",
                "TELEGRAM_API_BASE=https://tg.example.com/",
                "TELEGRAM_TIMEOUT_SECONDS=12.5",
                "APP_PUBLIC_URL=https://vinyl.example.com/",
            ]
        ),
        encoding="utf-8",
    )
    for key in (
        "TELEGRAM_BOT_TOKEN",
        "TELEGRAM_CHAT_ID",
        "TELEGRAM_THREAD_ID",
        "TELEGRAM_API_BASE",
        "TELEGRAM_TIMEOUT_SECONDS",
        "APP_PUBLIC_URL",
    ):
        monkeypatch.delenv(key, raising=False)
    monkeypatch.setenv("TELEGRAM_ENV_FILE", str(env_file))

    settings = load_settings()

    assert settings.telegram_bot_configured is True
    assert settings.telegram_bot_token == "98765:FILE_SECRET_TOKEN"
    assert settings.telegram_chat_id == "-1001234567890"
    assert settings.telegram_thread_id == 42
    assert settings.telegram_api_base == "https://tg.example.com"
    assert settings.telegram_timeout_seconds == 12.5
    assert settings.app_public_url == "https://vinyl.example.com"

    # Explicit environment variable overrides file value
    monkeypatch.setenv("TELEGRAM_CHAT_ID", "555111222")
    monkeypatch.setenv("TELEGRAM_THREAD_ID", "not-an-int")
    override_settings = load_settings()
    assert override_settings.telegram_chat_id == "555111222"
    assert override_settings.telegram_thread_id is None


def test_send_photo_with_local_cover_html_escaping_thread_and_buttons(tmp_path: Path) -> None:
    covers_dir = tmp_path / "covers"
    covers_dir.mkdir(parents=True, exist_ok=True)
    (covers_dir / "rel_555001.jpg").write_bytes(b"\xff\xd8\xff\xe0LOCAL_JPEG")

    captured: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        captured.append(request)
        assert request.url.path.endswith("/sendPhoto")
        return httpx.Response(200, json={"ok": True, "result": {"message_id": 10}})

    async def _run() -> None:
        settings = _make_settings(
            tmp_path,
            thread_id=77,
            app_public_url="https://vinyl.example.com",
        )
        store = VinylStore(settings.db_path)
        item = _seed_wantlist_item(store, 555001)
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            notifier = NotifierService(
                store, settings, covers_dir=covers_dir, http_client=client
            )
            result = await notifier.notify_wantlist_alert(_make_alert(), item)
        assert result.status == "sent"
        assert result.used_photo is True
        assert result.error is None
        assert result.notified_at is not None

    asyncio.run(_run())
    assert len(captured) == 1
    body = captured[0].content.decode("latin-1")
    assert "LOCAL_JPEG" in body
    assert "rel_555001.jpg" in body
    assert "Echoes &amp; &lt;Shadows&gt;" in body
    assert "A &amp; B &lt;Band&gt;" in body
    assert "<Shadows>" not in body
    assert "message_thread_id" in body and "77" in body
    assert "https://www.discogs.com/sell/release/555001?sort=price%2Casc&amp;ev=rb" in body or (
        "https://www.discogs.com/sell/release/555001?sort=price%2Casc&ev=rb" in body
    )
    assert "https://vinyl.example.com/#/wantlist" in body


def test_send_photo_with_remote_https_cover_and_rejects_unsafe_urls(tmp_path: Path) -> None:
    seen_urls: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen_urls.append(str(request.url))
        if request.url.host == "i.discogs.com":
            return httpx.Response(
                200,
                content=b"\x89PNG\r\n\x1a\nREMOTE_PNG",
                headers={"Content-Type": "image/png"},
            )
        if request.url.path.endswith("/sendPhoto"):
            return httpx.Response(200, json={"ok": True, "result": {"message_id": 11}})
        if request.url.path.endswith("/sendMessage"):
            return httpx.Response(200, json={"ok": True, "result": {"message_id": 12}})
        return httpx.Response(404)

    async def _run() -> None:
        settings = _make_settings(tmp_path)
        store = VinylStore(settings.db_path)
        safe_item = _seed_wantlist_item(
            store, 555001, cover_image="https://i.discogs.com/cover.png"
        )
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            notifier = NotifierService(
                store, settings, covers_dir=tmp_path / "covers", http_client=client
            )
            res_ok = await notifier.notify_wantlist_alert(_make_alert(), safe_item)
            assert res_ok.status == "sent"
            assert res_ok.used_photo is True

            # Unsafe URLs must never be fetched; notifier should send text message instead.
            for bad_url in (
                "http://i.discogs.com/insecure.jpg",
                "https://localhost/secret.png",
                "https://127.0.0.1/secret.png",
                "https://10.0.0.5/secret.png",
                "https://169.254.169.254/latest/meta-data",
            ):
                bad_item = dict(safe_item, cover_image=bad_url, thumb=None)
                res_bad = await notifier.notify_wantlist_alert(_make_alert(), bad_item)
                assert res_bad.status == "sent"
                assert res_bad.used_photo is False

    asyncio.run(_run())
    assert "https://i.discogs.com/cover.png" in seen_urls
    assert not any("127.0.0.1" in u for u in seen_urls)
    assert not any("10.0.0.5" in u for u in seen_urls)
    assert not any("169.254.169.254" in u for u in seen_urls)
    assert not any("localhost" in u for u in seen_urls)
    assert not any(u.startswith("http://") for u in seen_urls)


def test_fallback_to_send_message_on_photo_failure_and_missing_cover(tmp_path: Path) -> None:
    covers_dir = tmp_path / "covers"
    covers_dir.mkdir(parents=True, exist_ok=True)
    (covers_dir / "rel_555001.jpg").write_bytes(b"\xff\xd8\xff\xe0BAD_PHOTO")
    calls: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request.url.path)
        if request.url.path.endswith("/sendPhoto"):
            return httpx.Response(
                400,
                json={"ok": False, "description": "Bad Request: IMAGE_PROCESS_FAILED"},
            )
        if request.url.path.endswith("/sendMessage"):
            payload = json.loads(request.content.decode("utf-8"))
            assert payload["parse_mode"] == "HTML"
            assert payload["link_preview_options"] == {"is_disabled": True}
            return httpx.Response(200, json={"ok": True, "result": {"message_id": 20}})
        return httpx.Response(404)

    async def _run() -> None:
        settings = _make_settings(tmp_path)
        store = VinylStore(settings.db_path)
        item = _seed_wantlist_item(store, 555001)
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            notifier = NotifierService(
                store, settings, covers_dir=covers_dir, http_client=client
            )
            res = await notifier.notify_wantlist_alert(_make_alert(), item)
            assert res.status == "sent"
            assert res.used_photo is False

            # Missing cover skips sendPhoto entirely
            calls.clear()
            item_no_cover = dict(item, release_id=555002, cover_image=None, thumb=None)
            res2 = await notifier.notify_wantlist_alert(
                _make_alert(release_id=555002), item_no_cover
            )
            assert res2.status == "sent"
            assert res2.used_photo is False

    asyncio.run(_run())
    assert len(calls) == 1
    assert calls[0].endswith("/sendMessage")


def test_token_redaction_in_error_and_monitor_resilience(tmp_path: Path) -> None:
    secret = "123456:ULTRA_SECRET_BOT_TOKEN"

    def handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError(f"Failed POST https://api.telegram.test/bot{secret}/sendMessage")

    async def _run() -> None:
        settings = _make_settings(tmp_path, bot_token=secret, chat_id="-100111222333")
        store = VinylStore(settings.db_path)
        _seed_wantlist_item(store, 555001)

        # Baseline first check (silenced) then restock trigger
        stats_client = _FakeStatsClient(
            {
                555001: [
                    {"lowest_price": 80.0, "num_for_sale": 0},
                    {"lowest_price": 45.0, "num_for_sale": 2},
                ]
            }
        )
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            notifier = NotifierService(
                store, settings, covers_dir=tmp_path / "covers", http_client=client
            )
            monitor = WantlistMonitorService(
                store,
                stats_client,  # type: ignore[arg-type]
                _FakeSyncState(),
                enable_scheduler=False,
                notifier_service=notifier,
            )
            _, first_alert = await monitor.check_single(555001)
            assert first_alert is None

            updated, second_alert = await monitor.check_single(555001)
            assert updated["num_for_sale"] == 2
            assert second_alert is not None
            assert second_alert["notify_status"] == "failed"
            assert second_alert["notify_error"] is not None
            assert secret not in second_alert["notify_error"]
            assert "[REDACTED]" in second_alert["notify_error"]

        persisted = store.list_wantlist_alerts()
        assert len(persisted) == 1
        assert persisted[0]["notify_status"] == "failed"
        assert secret not in (persisted[0]["notify_error"] or "")

    asyncio.run(_run())
    assert secret not in redact_telegram_secret(f"url=/bot{secret}/sendPhoto", secret)


def test_monitor_records_sent_status(tmp_path: Path) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={"ok": True, "result": {"message_id": 99}})

    async def _run() -> None:
        settings = _make_settings(tmp_path)
        store = VinylStore(settings.db_path)
        _seed_wantlist_item(store, 555001)
        stats_client = _FakeStatsClient(
            {
                555001: [
                    {"lowest_price": 80.0, "num_for_sale": 0},
                    {"lowest_price": 45.0, "num_for_sale": 1},
                ]
            }
        )
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            notifier = NotifierService(
                store, settings, covers_dir=tmp_path / "covers", http_client=client
            )
            monitor = WantlistMonitorService(
                store,
                stats_client,  # type: ignore[arg-type]
                _FakeSyncState(),
                enable_scheduler=False,
                notifier_service=notifier,
            )
            await monitor.check_single(555001)
            _, alert = await monitor.check_single(555001)
            assert alert is not None
            assert alert["notify_status"] == "sent"
            assert alert["notified_at"] is not None
            assert alert["notify_error"] is None

    asyncio.run(_run())


def test_api_notification_routes_and_settings_validation(tmp_path: Path) -> None:
    # Unconfigured bot -> 400 on test
    unconf_settings = _make_settings(tmp_path / "unconf", bot_token=None, chat_id=None)
    unconf_app = create_app(unconf_settings)
    with TestClient(unconf_app) as client:
        st = client.get("/api/wantlist/notifications/status")
        assert st.status_code == 200
        body = st.json()
        assert body["bot_configured"] is False
        assert body["chat_configured"] is False
        assert body["ready"] is False
        assert body["chat_id_source"] == "none"

        test_resp = client.post("/api/wantlist/notifications/test")
        assert test_resp.status_code == 400

        csrf_resp = client.post(
            "/api/wantlist/notifications/test",
            headers={"Origin": "https://evil.example"},
        )
        assert csrf_resp.status_code == 403

        # Settings validation
        bad = client.patch("/api/settings", json={"telegram_chat_id": "@notnumeric"})
        assert bad.status_code == 422

        good = client.patch(
            "/api/settings",
            json={
                "telegram_enabled": True,
                "telegram_chat_id": " -1001234567890 ",
                "telegram_thread_id": 15,
            },
        )
        assert good.status_code == 200
        assert good.json()["telegram_chat_id"] == "-1001234567890"
        assert good.json()["telegram_thread_id"] == 15

        cleared = client.patch("/api/settings", json={"telegram_thread_id": None})
        assert cleared.status_code == 200
        assert cleared.json()["telegram_thread_id"] is None

    # Configured bot -> 200 on success, 502 on Telegram failure (token redacted)
    secret = "222333:API_ROUTE_SECRET"
    mode = {"fail": False}

    def handler(request: httpx.Request) -> httpx.Response:
        if mode["fail"]:
            return httpx.Response(
                500,
                json={"ok": False, "description": f"Internal error using bot{secret}"},
            )
        return httpx.Response(200, json={"ok": True, "result": {"message_id": 7}})

    conf_settings = _make_settings(tmp_path / "conf", bot_token=secret, chat_id="-100444555666")
    conf_store = VinylStore(conf_settings.db_path)

    async def _exercise() -> None:
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http_client:
            notifier = NotifierService(
                conf_store,
                conf_settings,
                covers_dir=conf_settings.data_dir / "covers",
                http_client=http_client,
            )
            app = create_app(conf_settings, store=conf_store, notifier_service=notifier)
            with TestClient(app) as client:
                st = client.get("/api/wantlist/notifications/status")
                assert st.status_code == 200
                data = st.json()
                assert data["ready"] is True
                assert data["chat_id_source"] == "env"
                assert data["chat_id_masked"] == "…5666"
                assert secret not in st.text

                ok_resp = client.post("/api/wantlist/notifications/test")
                assert ok_resp.status_code == 200
                assert ok_resp.json()["ok"] is True
                assert ok_resp.json()["used_photo"] is False

                mode["fail"] = True
                fail_resp = client.post("/api/wantlist/notifications/test")
                assert fail_resp.status_code == 502
                assert secret not in fail_resp.text
                assert "[REDACTED]" in fail_resp.json()["detail"]

    asyncio.run(_exercise())


def test_wantlist_alerts_migration_adds_notify_columns(tmp_path: Path) -> None:
    import sqlite3

    db_path = tmp_path / "legacy.db"
    conn = sqlite3.connect(str(db_path))
    conn.execute(
        """
        CREATE TABLE wantlist_alerts (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            release_id INTEGER NOT NULL,
            title TEXT NOT NULL,
            alert_type TEXT NOT NULL,
            old_price REAL,
            new_price REAL,
            target_price REAL,
            num_for_sale INTEGER,
            acknowledged INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL
        )
        """
    )
    conn.commit()
    conn.close()

    store = VinylStore(db_path)
    with store.connect() as verify_conn:
        cols = {
            str(r["name"])
            for r in verify_conn.execute("PRAGMA table_info(wantlist_alerts)").fetchall()
        }
    assert {"notify_status", "notified_at", "notify_error"}.issubset(cols)
