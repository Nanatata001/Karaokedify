"""Contract parity tests validating all 4 shared JSON fixtures against contracts/models.py."""

from __future__ import annotations

import json
from pathlib import Path

from contracts.models import EngineCapabilities, LibraryEntry, RoomState, SearchResult

FIXTURES_DIR = Path(__file__).resolve().parents[3] / "contracts" / "fixtures"


def test_capabilities_fixture_parity() -> None:
    raw = (FIXTURES_DIR / "capabilities.json").read_text(encoding="utf-8")
    model = EngineCapabilities.model_validate_json(raw)
    assert model.version == "0.1.0"
    assert model.recommended_tier == "studio"
    assert json.loads(model.model_dump_json(by_alias=True)) == json.loads(raw)


def test_room_state_fixture_parity() -> None:
    raw = (FIXTURES_DIR / "room_state.json").read_text(encoding="utf-8")
    model = RoomState.model_validate_json(raw)
    assert model.state_version == 4
    assert len(model.queue) == 1
    assert model.queue[0].stems is not None
    assert json.loads(model.model_dump_json(by_alias=True)) == json.loads(raw)


def test_search_results_fixture_parity() -> None:
    raw_list = json.loads((FIXTURES_DIR / "search_results.json").read_text(encoding="utf-8"))
    assert isinstance(raw_list, list) and len(raw_list) >= 1
    for item in raw_list:
        model = SearchResult.model_validate(item)
        assert model.model_dump(by_alias=True) == item


def test_library_entry_fixture_parity() -> None:
    raw = (FIXTURES_DIR / "library_entry.json").read_text(encoding="utf-8")
    model = LibraryEntry.model_validate_json(raw)
    assert model.favorite is True
    assert model.lyrics_offset_sec == 1.5
    assert json.loads(model.model_dump_json(by_alias=True)) == json.loads(raw)
