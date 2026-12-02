"""Unit tests for pure immutable Smart Party Queue logic and Lookahead = 1."""

from __future__ import annotations

from contracts.models import JobStatus, QueueItem
from src.queue_logic import (
    enqueue_item,
    find_duplicate,
    remove_item,
    reorder_item,
    select_next_to_prepare,
)


def _item(
    item_id: str,
    video_id: str = "dQw4w9WgXcQ",
    status: JobStatus = "queued",
    tier: str = "studio",
) -> QueueItem:
    return QueueItem(
        id=item_id,
        video_id=video_id,
        title=f"Song {item_id}",
        duration_sec=200,
        tier=tier,  # type: ignore[arg-type]
        studio_vocal_mode="keep_backing",
        ultra_overlap=False,
        status=status,
        progress=100.0 if status == "ready" else 0.0,
        status_message_th="พร้อมร้องแล้ว" if status == "ready" else "รอคิวเตรียมเพลง",
    )


def test_enqueue_and_remove_are_immutable() -> None:
    q0: list[QueueItem] = []
    q1 = enqueue_item(q0, _item("j1", "aaaaaaaaaaa"))
    q2 = enqueue_item(q1, _item("j2", "bbbbbbbbbbb"))
    assert len(q0) == 0
    assert [i.id for i in q2] == ["j1", "j2"]

    q3, removed = remove_item(q2, "j1")
    assert removed is not None and removed.id == "j1"
    assert [i.id for i in q2] == ["j1", "j2"]
    assert [i.id for i in q3] == ["j2"]


def test_find_duplicate_ignores_failed_items() -> None:
    q = [
        _item("j1", "aaaaaaaaaaa", status="failed"),
        _item("j2", "bbbbbbbbbbb", status="queued"),
    ]
    assert find_duplicate(q, "aaaaaaaaaaa") is None
    dup = find_duplicate(q, "bbbbbbbbbbb", tier="studio", studio_vocal_mode="keep_backing")
    assert dup is not None and dup.id == "j2"


def test_reorder_respects_now_playing_lock() -> None:
    q = [_item("np", "aaaaaaaaaaa", status="ready"), _item("j2", "bbbbbbbbbbb"), _item("j3", "ccccccccccc")]

    q_up = reorder_item(q, "j3", "up", now_playing_id="np")
    assert [i.id for i in q_up] == ["np", "j3", "j2"]

    q_top = reorder_item(q, "j3", "top", now_playing_id="np")
    assert [i.id for i in q_top] == ["np", "j3", "j2"]

    q_down = reorder_item(q_top, "j3", "down", now_playing_id="np")
    assert [i.id for i in q_down] == ["np", "j2", "j3"]

    # Cannot move now_playing itself
    assert [i.id for i in reorder_item(q, "np", "down", now_playing_id="np")] == ["np", "j2", "j3"]


def test_lookahead_1_enforced() -> None:
    # Current ready + next queued + 3rd queued -> selects 2nd item only
    q = [
        _item("j1", "aaaaaaaaaaa", status="ready"),
        _item("j2", "bbbbbbbbbbb", status="queued"),
        _item("j3", "ccccccccccc", status="queued"),
    ]
    nxt = select_next_to_prepare(q, now_playing_id="j1")
    assert nxt is not None and nxt.id == "j2"

    # When current + next are both ready, 3rd song must NOT be pre-processed (Lookahead = 1)
    q_both_ready = [
        _item("j1", "aaaaaaaaaaa", status="ready"),
        _item("j2", "bbbbbbbbbbb", status="ready"),
        _item("j3", "ccccccccccc", status="queued"),
    ]
    assert select_next_to_prepare(q_both_ready, now_playing_id="j1") is None

    # When any job is in-flight, return None (single job lock)
    q_busy = [
        _item("j1", "aaaaaaaaaaa", status="separating"),
        _item("j2", "bbbbbbbbbbb", status="queued"),
    ]
    assert select_next_to_prepare(q_busy, now_playing_id="j1") is None
