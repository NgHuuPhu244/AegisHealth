from __future__ import annotations

import math
import time
from collections import defaultdict, deque


class LoginBruteForceGuard:
    """
    Bảo vệ endpoint POST /api/v1/auth/login chống dò mật khẩu (Brute-Force / Password Spraying)
    bằng cửa sổ trượt theo cả cặp (client_ip, email) và tổng số lần sai từ 1 client_ip.
    """

    def __init__(
        self,
        *,
        max_failures: int = 5,
        window_seconds: float = 60.0,
        lockout_seconds: float = 60.0,
        ip_spray_multiplier: int = 2,
    ) -> None:
        self.max_failures = max(1, int(max_failures))
        self.window_seconds = float(window_seconds)
        self.lockout_seconds = float(lockout_seconds)
        self.ip_spray_limit = self.max_failures * max(2, int(ip_spray_multiplier))
        self._pair_fails: dict[str, deque[float]] = defaultdict(deque)
        self._ip_fails: dict[str, deque[float]] = defaultdict(deque)
        self._locked_until: dict[str, float] = {}

    def reset(self) -> None:
        self._pair_fails.clear()
        self._ip_fails.clear()
        self._locked_until.clear()

    @staticmethod
    def _pair_key(client_ip: str, email: str | None) -> str:
        norm_email = (email or "").strip().lower()
        return f"{client_ip}|{norm_email}"

    def _prune(self, bucket: deque[float], now: float) -> None:
        cutoff = now - self.window_seconds
        while bucket and bucket[0] < cutoff:
            bucket.popleft()

    def check_locked(self, client_ip: str, email: str | None) -> tuple[bool, int, int]:
        """Trả về (is_locked, retry_after_seconds, recent_fail_count)."""
        now = time.monotonic()
        pkey = self._pair_key(client_ip, email)
        self._prune(self._pair_fails[pkey], now)
        self._prune(self._ip_fails[client_ip], now)

        fail_count = max(len(self._pair_fails[pkey]), len(self._ip_fails[client_ip]))

        for key in (pkey, client_ip):
            until = self._locked_until.get(key)
            if until is not None:
                if now < until:
                    retry_after = max(1, int(math.ceil(until - now)))
                    return True, retry_after, fail_count
                self._locked_until.pop(key, None)

        return False, 0, fail_count

    def record_failure(self, client_ip: str, email: str | None) -> tuple[int, bool]:
        """Ghi nhận 1 lần đăng nhập thất bại (401). Trả về (fail_count, newly_locked)."""
        now = time.monotonic()
        pkey = self._pair_key(client_ip, email)

        pbucket = self._pair_fails[pkey]
        self._prune(pbucket, now)
        pbucket.append(now)

        ibucket = self._ip_fails[client_ip]
        self._prune(ibucket, now)
        ibucket.append(now)

        newly_locked = False
        if len(pbucket) >= self.max_failures:
            self._locked_until[pkey] = now + self.lockout_seconds
            newly_locked = True
        if len(ibucket) >= self.ip_spray_limit:
            self._locked_until[client_ip] = now + self.lockout_seconds
            newly_locked = True

        return max(len(pbucket), len(ibucket)), newly_locked

    def record_success(self, client_ip: str, email: str | None) -> None:
        pkey = self._pair_key(client_ip, email)
        self._pair_fails.pop(pkey, None)
        self._locked_until.pop(pkey, None)


class RegistrationRateLimiter:
    """Giới hạn số lần tạo tài khoản mới trên POST /api/v1/auth/register theo IP nguồn (chống spam tài khoản ảo)."""

    def __init__(self, *, max_requests: int = 5, window_seconds: float = 600.0) -> None:
        self.max_requests = max(1, int(max_requests))
        self.window_seconds = float(window_seconds)
        self._attempts: dict[str, deque[float]] = defaultdict(deque)

    def reset(self) -> None:
        self._attempts.clear()

    def _prune(self, bucket: deque[float], now: float) -> None:
        cutoff = now - self.window_seconds
        while bucket and bucket[0] < cutoff:
            bucket.popleft()

    def check_limited(self, client_ip: str) -> tuple[bool, int, int]:
        """Trả về (is_limited, retry_after_seconds, recent_count)."""
        now = time.monotonic()
        bucket = self._attempts[client_ip]
        self._prune(bucket, now)
        if len(bucket) >= self.max_requests:
            retry_after = max(1, int(math.ceil((bucket[0] + self.window_seconds) - now)))
            return True, retry_after, len(bucket)
        return False, 0, len(bucket)

    def record_attempt(self, client_ip: str) -> int:
        now = time.monotonic()
        bucket = self._attempts[client_ip]
        self._prune(bucket, now)
        bucket.append(now)
        return len(bucket)
