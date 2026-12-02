"""VRAM detection and adaptive AI separation profile selection."""

from __future__ import annotations

import shutil
import subprocess
from dataclasses import dataclass

from contracts.models import EngineQualityTier, StudioVocalMode

ROFORMER_KEEP_BACKING_MODEL = "mel_band_roformer_karaoke_aufr33_viperx_sdr_10.1956.ckpt"
ROFORMER_CLEAN_INSTRUMENTAL_MODEL = "model_bs_roformer_ep_317_sdr_12.9755.ckpt"
DEMUCS_FAST_MODEL = "htdemucs.yaml"


@dataclass(frozen=True)
class GpuProfile:
    gpu_name: str | None
    vram_mb: int
    recommended_tier: EngineQualityTier
    supported_tiers: list[EngineQualityTier]
    is_cuda: bool


@dataclass(frozen=True)
class SeparationParams:
    tier: EngineQualityTier
    studio_vocal_mode: StudioVocalMode
    ultra_overlap: bool
    model_filename: str
    use_autocast: bool
    overlap: int | float
    segment_size: int
    batch_size: int
    shifts: int
    device: str


def build_gpu_profile(gpu_name: str | None, vram_mb: int) -> GpuProfile:
    """Compute recommended and supported tiers from detected GPU VRAM."""
    safe_vram = max(0, int(vram_mb))
    if safe_vram >= 7500:
        return GpuProfile(
            gpu_name=gpu_name,
            vram_mb=safe_vram,
            recommended_tier="studio",
            supported_tiers=["fast_gpu", "studio"],
            is_cuda=True,
        )
    if safe_vram >= 3500:
        return GpuProfile(
            gpu_name=gpu_name,
            vram_mb=safe_vram,
            recommended_tier="fast_gpu",
            supported_tiers=["fast_gpu", "studio"],
            is_cuda=True,
        )
    return GpuProfile(
        gpu_name=gpu_name,
        vram_mb=safe_vram,
        recommended_tier="fast_gpu",
        supported_tiers=["fast_gpu"],
        is_cuda=False,
    )


def resolve_separation_params(
    profile: GpuProfile,
    tier: EngineQualityTier,
    studio_vocal_mode: StudioVocalMode = "keep_backing",
    ultra_overlap: bool = False,
) -> SeparationParams:
    """Resolve model filename and VRAM-safe inference parameters."""
    device = "cuda" if profile.is_cuda else "cpu"
    use_autocast = profile.is_cuda

    if tier == "studio":
        model = (
            ROFORMER_KEEP_BACKING_MODEL
            if studio_vocal_mode == "keep_backing"
            else ROFORMER_CLEAN_INSTRUMENTAL_MODEL
        )
        segment_size = 128 if profile.vram_mb >= 7500 else 64
        overlap: int | float = 8 if ultra_overlap else 4
        return SeparationParams(
            tier="studio",
            studio_vocal_mode=studio_vocal_mode,
            ultra_overlap=ultra_overlap,
            model_filename=model,
            use_autocast=use_autocast,
            overlap=overlap,
            segment_size=segment_size,
            batch_size=1,
            shifts=0,
            device=device,
        )

    segment_size = 128 if profile.vram_mb >= 7500 else 64
    return SeparationParams(
        tier="fast_gpu",
        studio_vocal_mode=studio_vocal_mode,
        ultra_overlap=False,
        model_filename=DEMUCS_FAST_MODEL,
        use_autocast=use_autocast,
        overlap=0.25,
        segment_size=segment_size,
        batch_size=1,
        shifts=0,
        device=device,
    )


def detect_gpu_hardware() -> tuple[str | None, int]:
    """Detect CUDA GPU name and VRAM (MB) via torch or nvidia-smi, falling back to CPU."""
    try:
        import torch  # type: ignore[import-not-found]

        if torch.cuda.is_available():
            props = torch.cuda.get_device_properties(0)
            vram_mb = int(props.total_memory // (1024 * 1024))
            return str(props.name), vram_mb
    except Exception:
        pass

    smi = shutil.which("nvidia-smi")
    if not smi:
        return None, 0

    flags = subprocess.CREATE_NO_WINDOW if hasattr(subprocess, "CREATE_NO_WINDOW") else 0
    try:
        res = subprocess.run(
            [smi, "--query-gpu=name,memory.total", "--format=csv,noheader,nounits"],
            capture_output=True,
            text=True,
            check=False,
            timeout=5,
            creationflags=flags,
        )
        if res.returncode == 0 and res.stdout.strip():
            first_line = res.stdout.strip().splitlines()[0]
            parts = [p.strip() for p in first_line.split(",")]
            if len(parts) >= 2:
                return parts[0], int(float(parts[1]))
    except Exception:
        pass

    return None, 0


def detect_gpu_profile() -> GpuProfile:
    """Auto-detect GPU hardware and return its GpuProfile."""
    name, vram_mb = detect_gpu_hardware()
    return build_gpu_profile(name, vram_mb)
