from __future__ import annotations

import sqlite3
import threading
from pathlib import Path

import pytest

import app.db as db_module
from app.db import VinylStore


def _snapshot(day: str, release_id: int, price: float) -> tuple:
    return (day, release_id, f"Demo Album {release_id}", price, 1, "discogs")


def test_store_calls_reuse_one_connection_per_thread(tmp_path: Path, monkeypatch) -> None:
    opened: list[str] = []
    real_connect = sqlite3.connect

    def counting_connect(*args, **kwargs):
        opened.append(threading.current_thread().name)
        return real_connect(*args, **kwargs)

    monkeypatch.setattr(db_module.sqlite3, "connect", counting_connect)
    store = VinylStore(tmp_path / "vinyl.db")
    store.get_settings()
    store.upsert_price_snapshots([_snapshot("2026-01-01", 1, 10.0)])
    store.get_last_known_prices()
    assert len(opened) == 1

    worker = threading.Thread(target=lambda: (store.get_settings(), store.get_settings()))
    worker.start()
    worker.join()
    assert len(opened) == 2


def test_failed_block_rolls_back_nested_writes_and_commits_are_seen_by_other_threads(
    tmp_path: Path,
) -> None:
    store = VinylStore(tmp_path / "vinyl.db")
    insert = (
        "INSERT INTO price_snapshots (snapshot_date, release_id, title, lowest_price, "
        "num_for_sale, source) VALUES (?, ?, ?, ?, ?, ?)"
    )

    with pytest.raises(RuntimeError):
        with store.connect() as conn:
            conn.execute(insert, _snapshot("2026-01-01", 1, 10.0))
            with store.connect() as inner:
                assert inner is conn
                inner.execute(insert, _snapshot("2026-01-01", 2, 12.0))
            raise RuntimeError("boom")
    assert store.list_price_snapshots() == []

    worker = threading.Thread(
        target=store.upsert_price_snapshots, args=([_snapshot("2026-01-02", 3, 15.0)],)
    )
    worker.start()
    worker.join()
    assert [row["release_id"] for row in store.list_price_snapshots()] == [3]


def test_last_known_price_for_one_release(tmp_path: Path) -> None:
    store = VinylStore(tmp_path / "vinyl.db")
    store.upsert_price_snapshots(
        [
            _snapshot("2026-01-01", 1, 10.0),
            _snapshot("2026-02-01", 1, 14.0),
            _snapshot("2026-03-01", 1, 1.0),
            _snapshot("2026-02-01", 2, 30.0),
        ]
    )
    assert store.get_last_known_prices(floor=2.0, release_id=1) == {1: 14.0}
    assert store.get_last_known_prices(floor=2.0, release_id=9) == {}
    assert store.get_last_known_prices(floor=2.0) == {1: 14.0, 2: 30.0}
