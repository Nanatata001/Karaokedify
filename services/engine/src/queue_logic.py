"""Pure, immutable Smart Party Queue operations enforcing Lookahead = 1."""

from __future__ import annotations

from collections.abc import Sequence

from contracts.models import EngineQualityTier, QueueItem, ReorderDirection, StudioVocalMode

_IN_FLIGHT_STATUSES = frozenset({"downloading", "separating", "lyrics"})


def find_duplicate(
    queue: Sequence[QueueItem],
    video_id: str,
    tier: EngineQualityTier | None = None,
    studio_vocal_mode: StudioVocalMode | None = None,
) -> QueueItem | None:
    """Find an existing non-failed queue item matching the given video (and optional tier/mode)."""
    for item in queue:
        if item.status == "failed":
            continue
        if item.video_id != video_id:
            continue
        if tier is not None and item.tier != tier:
            continue
        if studio_vocal_mode is not None and item.studio_vocal_mode != studio_vocal_mode:
            continue
        return item
    return None


def enqueue_item(queue: Sequence[QueueItem], item: QueueItem) -> list[QueueItem]:
    """Return a new queue list with item appended."""
    return [*queue, item]


def remove_item(queue: Sequence[QueueItem], item_id: str) -> tuple[list[QueueItem], QueueItem | None]:
    """Return (new_queue, removed_item) without mutating the input sequence."""
    removed: QueueItem | None = None
    result: list[QueueItem] = []
    for item in queue:
        if item.id == item_id and removed is None:
            removed = item
        else:
            result.append(item)
    return result, removed


def reorder_item(
    queue: Sequence[QueueItem],
    item_id: str,
    direction: ReorderDirection,
    now_playing_id: str | None = None,
) -> list[QueueItem]:
    """Return a new queue with item_id moved up, down, or to top of upcoming items."""
    items = list(queue)
    idx = next((i for i, item in enumerate(items) if item.id == item_id), None)
    if idx is None:
        return items

    if now_playing_id is not None and item_id == now_playing_id:
        return items

    min_idx = 0
    if now_playing_id is not None:
        np_idx = next((i for i, item in enumerate(items) if item.id == now_playing_id), None)
        if np_idx is not None:
            min_idx = np_idx + 1

    if direction == "up":
        target = max(min_idx, idx - 1)
    elif direction == "down":
        target = min(len(items) - 1, idx + 1)
    elif direction == "top":
        target = min(min_idx, len(items) - 1)
    else:
        return items

    if target == idx:
        return items

    moved = items.pop(idx)
    items.insert(target, moved)
    return items


def select_next_to_prepare(
    queue: Sequence[QueueItem],
    now_playing_id: str | None = None,
) -> QueueItem | None:
    """Select the next queued item to prepare, strictly enforcing Lookahead = 1.

    Rules:
    - At most 1 job may be in-flight (downloading / separating / lyrics) at any time.
    - Only the active song (now_playing_id or first non-failed item) and the single next
      queued song (Lookahead = 1) are eligible for preparation.
    """
    if any(item.status in _IN_FLIGHT_STATUSES for item in queue):
        return None

    active_items = [item for item in queue if item.status != "failed"]
    if not active_items:
        return None

    start_idx = 0
    if now_playing_id is not None:
        for i, item in enumerate(active_items):
            if item.id == now_playing_id:
                start_idx = i
                break

    window = active_items[start_idx : start_idx + 2]
    for item in window:
        if item.status == "queued":
            return item
    return None
