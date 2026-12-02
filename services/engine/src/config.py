"""Configuration loader for Karaokedify Local Engine."""

from __future__ import annotations

import os
import secrets
import socket
from dataclasses import dataclass, field
from pathlib import Path


_ENGINE_DIR = Path(__file__).resolve().parent.parent
_REPO_ROOT = _ENGINE_DIR.parent.parent


def _parse_env_file(path: Path) -> dict[str, str]:
    values: dict[str, str] = {}
    if not path.is_file():
        return values
    for raw_line in path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, val = line.split("=", 1)
        key = key.strip()
        val = val.strip().strip('"').strip("'")
        if key:
            values[key] = val
    return values


def detect_lan_ip() -> str:
    """Detect local LAN IPv4 address without sending network traffic."""
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        sock.connect(("8.8.8.8", 80))
        ip = sock.getsockname()[0]
        return ip or "127.0.0.1"
    except OSError:
        return "127.0.0.1"
    finally:
        sock.close()


def _load_or_create_pin(cache_dir: Path, explicit_pin: str) -> str:
    if explicit_pin:
        return explicit_pin
    pin_file = cache_dir / ".runtime_pin"
    if pin_file.is_file():
        existing = pin_file.read_text(encoding="utf-8").strip()
        if len(existing) == 6 and existing.isdigit():
            return existing
    pin = f"{secrets.randbelow(1_000_000):06d}"
    cache_dir.mkdir(parents=True, exist_ok=True)
    tmp_path = pin_file.with_suffix(".tmp")
    tmp_path.write_text(pin, encoding="utf-8")
    os.replace(tmp_path, pin_file)
    return pin


@dataclass
class EngineConfig:
    host: str = "0.0.0.0"
    port: int = 8765
    pin: str = ""
    cache_dir: Path = field(default_factory=lambda: _ENGINE_DIR / "cache")
    max_cache_gb: float = 10.0
    gpu_idle_sec: int = 300
    raw_ttl_sec: int = 1800
    public_web_url: str = "https://karaokedify.pages.dev"
    lan_ip: str = field(default_factory=detect_lan_ip)
    tunnel_url: str | None = None
    web_dist_dir: Path = field(default_factory=lambda: _REPO_ROOT / "apps" / "web" / "dist")

    @property
    def lan_url(self) -> str:
        return f"http://{self.lan_ip}:{self.port}"

    def set_tunnel_url(self, url: str | None) -> None:
        self.tunnel_url = url.strip() if url and url.strip() else None


def load_config(env_override: dict[str, str] | None = None) -> EngineConfig:
    """Load engine configuration from .env files and environment variables."""
    merged: dict[str, str] = {}
    for candidate in (_REPO_ROOT / ".env", _ENGINE_DIR / ".env"):
        merged.update(_parse_env_file(candidate))
    for k, v in os.environ.items():
        if k.startswith("KARAOKEDIFY_"):
            merged[k] = v
    if env_override:
        merged.update(env_override)

    host = merged.get("KARAOKEDIFY_HOST") or "0.0.0.0"
    port = int(merged.get("KARAOKEDIFY_PORT") or "8765")
    raw_cache_dir = merged.get("KARAOKEDIFY_CACHE_DIR") or str(_ENGINE_DIR / "cache")
    cache_path = Path(raw_cache_dir)
    if not cache_path.is_absolute():
        cache_path = (_REPO_ROOT / cache_path).resolve()

    max_cache_gb = float(merged.get("KARAOKEDIFY_MAX_CACHE_GB") or "10")
    gpu_idle_sec = int(merged.get("KARAOKEDIFY_GPU_IDLE_SEC") or "300")
    raw_ttl_sec = int(merged.get("KARAOKEDIFY_RAW_TTL_SEC") or "1800")
    public_web_url = merged.get("KARAOKEDIFY_PUBLIC_WEB_URL") or "https://karaokedify.pages.dev"
    pin = _load_or_create_pin(cache_path, (merged.get("KARAOKEDIFY_PIN") or "").strip())

    return EngineConfig(
        host=host,
        port=port,
        pin=pin,
        cache_dir=cache_path,
        max_cache_gb=max_cache_gb,
        gpu_idle_sec=gpu_idle_sec,
        raw_ttl_sec=raw_ttl_sec,
        public_web_url=public_web_url,
        lan_ip=detect_lan_ip(),
    )
