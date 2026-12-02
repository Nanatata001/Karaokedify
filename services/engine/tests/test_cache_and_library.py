"""Unit tests for StemCache (SHA-256, atomic write, 30-min raw TTL, LRU) and LibraryStore."""

from __future__ import annotations

import os
import time
from pathlib import Path

from src.cache import StemCache, compute_cache_key
from src.library import LibraryStore


def test_cache_key_deterministic_and_distinct() -> None:
    k1 = compute_cache_key("dQw4w9WgXcQ", "studio", "keep_backing", False)
    k2 = compute_cache_key("dQw4w9WgXcQ", "studio", "keep_backing", False)
    k3 = compute_cache_key("dQw4w9WgXcQ", "studio", "clean_instrumental", False)
    k4 = compute_cache_key("dQw4w9WgXcQ", "studio", "keep_backing", True)
    assert k1 == k2
    assert len(k1) == 32
    assert len({k1, k3, k4}) == 3


def test_stem_cache_atomic_store_and_raw_ttl(tmp_path: Path) -> None:
    cache = StemCache(tmp_path / "cache", max_cache_gb=1.0, raw_ttl_sec=1800)

    inst_src = tmp_path / "inst.opus"
    voc_src = tmp_path / "voc.opus"
    inst_src.write_bytes(b"OggS-inst-data")
    voc_src.write_bytes(b"OggS-voc-data")

    key = compute_cache_key("dQw4w9WgXcQ", "fast_gpu")
    inst_dst, voc_dst = cache.store_stems(key, inst_src, voc_src, convert_opus=False)
    assert inst_dst.is_file() and voc_dst.is_file()
    assert cache.get_stems(key) == (inst_dst, voc_dst)

    raw_src = tmp_path / "raw.webm"
    raw_src.write_bytes(b"raw-audio-bytes")
    stored_raw = cache.store_raw_audio("dQw4w9WgXcQ", raw_src)
    assert stored_raw.is_file()

    now = time.time()
    # Within 30-minute TTL -> cache hit
    assert cache.get_raw_audio("dQw4w9WgXcQ", now=now + 600) == stored_raw
    # Past 30-minute TTL -> expired & deleted
    assert cache.get_raw_audio("dQw4w9WgXcQ", now=now + 1805) is None
    assert not stored_raw.exists()


def test_stem_cache_lru_eviction(tmp_path: Path) -> None:
    # Cap at ~100 bytes
    cache = StemCache(tmp_path / "cache", max_cache_gb=100 / (1024**3))
    a = tmp_path / "a.bin"
    b = tmp_path / "b.bin"
    a.write_bytes(b"x" * 40)
    b.write_bytes(b"y" * 40)

    k1 = compute_cache_key("aaaaaaaaaaa", "fast_gpu")
    k2 = compute_cache_key("bbbbbbbbbbb", "fast_gpu")
    cache.store_stems(k1, a, b, convert_opus=False)
    # Age k1 so it is oldest
    old_ts = time.time() - 100
    os.utime(cache.stem_dir(k1), (old_ts, old_ts))

    cache.store_stems(k2, a, b, convert_opus=False)
    assert cache.get_stems(k1) is None
    assert cache.get_stems(k2) is not None


def test_library_store_atomic_persistence_and_offset(tmp_path: Path) -> None:
    lib_path = tmp_path / "library.json"
    store = LibraryStore(lib_path)

    entry = store.upsert_played(
        video_id="dQw4w9WgXcQ",
        url="https://www.youtube.com/watch?v=dQw4w9WgXcQ",
        title="ตัวอย่างเพลงไทย",
        artist="ศิลปิน",
        cached_tier="studio:keep_backing",
    )
    assert entry.play_count == 1
    assert entry.favorite is False

    fav = store.toggle_favorite("dQw4w9WgXcQ")
    assert fav is not None and fav.favorite is True

    store.set_lyrics_offset("dQw4w9WgXcQ", 1.75)
    assert store.get_lyrics_offset("dQw4w9WgXcQ") == 1.75

    # Reload from disk to confirm atomic persistence
    reloaded = LibraryStore(lib_path)
    reloaded_entry = reloaded.get_entry("dQw4w9WgXcQ")
    assert reloaded_entry is not None
    assert reloaded_entry.favorite is True
    assert reloaded_entry.lyrics_offset_sec == 1.75
    assert reloaded_entry.cached_tiers == ["studio:keep_backing"]
