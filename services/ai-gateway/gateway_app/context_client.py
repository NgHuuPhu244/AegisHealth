from __future__ import annotations

import time
from typing import Any

import httpx


class EhrContextClient:
    """Tra cứu ngữ cảnh bệnh viện từ EHR Core qua Internal Context API + TTL Cache."""

    def __init__(
        self,
        *,
        http_client: httpx.AsyncClient,
        internal_service_key: str,
        ttl_seconds: float = 30.0,
    ) -> None:
        self._http = http_client
        self._key = internal_service_key
        self._ttl = ttl_seconds
        self._cache: dict[str, tuple[float, dict[str, Any]]] = {}

    def _headers(self) -> dict[str, str]:
        return {"X-Internal-Service-Key": self._key}

    def _get_cached(self, key: str) -> dict[str, Any] | None:
        item = self._cache.get(key)
        if item is None:
            return None
        expires_at, value = item
        if time.monotonic() > expires_at:
            self._cache.pop(key, None)
            return None
        return value

    def _set_cached(self, key: str, value: dict[str, Any]) -> None:
        self._cache[key] = (time.monotonic() + self._ttl, value)

    def clear_cache(self) -> None:
        self._cache.clear()

    async def get_user_context(self, user_id: int) -> dict[str, Any] | None:
        cache_key = f"user:{user_id}"
        cached = self._get_cached(cache_key)
        if cached is not None:
            return cached
        try:
            res = await self._http.get(f"/internal/context/user/{user_id}", headers=self._headers(), timeout=3.0)
            if res.status_code == 200:
                data = res.json()
                self._set_cached(cache_key, data)
                return data
        except httpx.HTTPError:
            return None
        return None

    async def get_resource_context(self, resource_type: str, resource_id: int) -> dict[str, Any] | None:
        cache_key = f"res:{resource_type}:{resource_id}"
        cached = self._get_cached(cache_key)
        if cached is not None:
            return cached
        try:
            res = await self._http.get(
                f"/internal/context/resource/{resource_type}/{resource_id}",
                headers=self._headers(),
                timeout=3.0,
            )
            if res.status_code == 200:
                data = res.json()
                self._set_cached(cache_key, data)
                return data
        except httpx.HTTPError:
            return None
        return None

    async def get_ehr_health(self) -> tuple[bool, dict[str, Any] | None]:
        try:
            res = await self._http.get("/health", timeout=2.5)
            if res.status_code == 200:
                return True, res.json()
        except httpx.HTTPError:
            return False, None
        return False, None

    async def get_lab_config(self) -> dict[str, Any] | None:
        try:
            res = await self._http.get("/internal/lab-config", headers=self._headers(), timeout=3.0)
            if res.status_code == 200:
                return res.json()
        except httpx.HTTPError:
            return None
        return None

    async def patch_lab_config(self, payload: dict[str, Any]) -> dict[str, Any] | None:
        try:
            res = await self._http.patch("/internal/lab-config", headers=self._headers(), json=payload, timeout=3.0)
            if res.status_code == 200:
                self.clear_cache()
                return res.json()
        except httpx.HTTPError:
            return None
        return None
