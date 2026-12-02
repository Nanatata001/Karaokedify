"""Unit tests for VRAM profile detection and separation parameter resolution."""

from __future__ import annotations

from src.vram_profile import (
    DEMUCS_FAST_MODEL,
    ROFORMER_CLEAN_INSTRUMENTAL_MODEL,
    ROFORMER_KEEP_BACKING_MODEL,
    build_gpu_profile,
    resolve_separation_params,
)


def test_rtx_3050_8gb_profile() -> None:
    profile = build_gpu_profile("NVIDIA GeForce RTX 3050", 8192)
    assert profile.recommended_tier == "studio"
    assert profile.supported_tiers == ["fast_gpu", "studio"]
    assert profile.is_cuda is True

    keep = resolve_separation_params(profile, "studio", "keep_backing", ultra_overlap=False)
    assert keep.model_filename == ROFORMER_KEEP_BACKING_MODEL
    assert keep.use_autocast is True
    assert keep.overlap == 4
    assert keep.segment_size == 128
    assert keep.batch_size == 1
    assert keep.device == "cuda"

    clean_ultra = resolve_separation_params(profile, "studio", "clean_instrumental", ultra_overlap=True)
    assert clean_ultra.model_filename == ROFORMER_CLEAN_INSTRUMENTAL_MODEL
    assert clean_ultra.overlap == 8
    assert clean_ultra.segment_size == 128


def test_t400_4gb_profile() -> None:
    profile = build_gpu_profile("NVIDIA T400", 4096)
    assert profile.recommended_tier == "fast_gpu"
    assert profile.supported_tiers == ["fast_gpu", "studio"]
    assert profile.is_cuda is True

    fast = resolve_separation_params(profile, "fast_gpu")
    assert fast.model_filename == DEMUCS_FAST_MODEL
    assert fast.shifts == 0
    assert fast.overlap == 0.25
    assert fast.use_autocast is True

    studio = resolve_separation_params(profile, "studio", "keep_backing")
    assert studio.segment_size == 64
    assert studio.overlap == 4
    assert studio.batch_size == 1


def test_cpu_fallback_0gb_profile() -> None:
    profile = build_gpu_profile(None, 0)
    assert profile.recommended_tier == "fast_gpu"
    assert profile.supported_tiers == ["fast_gpu"]
    assert profile.is_cuda is False

    fast = resolve_separation_params(profile, "fast_gpu")
    assert fast.device == "cpu"
    assert fast.use_autocast is False
