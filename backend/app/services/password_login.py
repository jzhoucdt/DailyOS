from collections import deque
from dataclasses import dataclass, field
from math import ceil
from time import monotonic
from collections.abc import Awaitable, Callable
from typing import TypeVar

from fastapi import HTTPException, Request

ACCOUNT_FAILURE_LIMIT = 5
IP_FAILURE_LIMIT = 25
FAILURE_WINDOW_SECONDS = 15 * 60
T = TypeVar("T")


@dataclass
class Attempts:
    failures: deque[float] = field(default_factory=deque)
    in_progress: int = 0

    def discard_expired(self, now: float) -> None:
        while self.failures and self.failures[0] + FAILURE_WINDOW_SECONDS <= now:
            self.failures.popleft()


class PasswordLoginLimiter:
    def __init__(self) -> None:
        self._attempts: dict[tuple[str, str], Attempts] = {}
        self._next_cleanup = 0.0

    async def verify(self, ip: str, account: str, verifier: Callable[[], Awaitable[T]]) -> T | None:
        now = monotonic()
        if now >= self._next_cleanup:
            for key, attempts in list(self._attempts.items()):
                attempts.discard_expired(now)
                if not attempts.in_progress and not attempts.failures:
                    del self._attempts[key]
            self._next_cleanup = now + 60

        keys = (("ip", ip), ("account", account))
        buckets = [self._attempts.get(key) or Attempts() for key in keys]
        for bucket, limit in zip(buckets, (IP_FAILURE_LIMIT, ACCOUNT_FAILURE_LIMIT)):
            bucket.discard_expired(now)
            if len(bucket.failures) + bucket.in_progress >= limit:
                retry = 1
                if len(bucket.failures) >= limit:
                    retry = max(1, ceil(bucket.failures[0] + FAILURE_WINDOW_SECONDS - now))
                raise HTTPException(429, "Too many login attempts", headers={"Retry-After": str(retry)})

        for key, bucket in zip(keys, buckets):
            self._attempts[key] = bucket
            bucket.in_progress += 1
        try:
            result = await verifier()
            if result:
                buckets[1].failures.clear()
                return result
            for bucket in buckets:
                bucket.failures.append(monotonic())
            return result
        finally:
            for bucket in buckets:
                bucket.in_progress -= 1


async def verify_login_password(request: Request, account: str, verifier: Callable[[], Awaitable[T]]) -> T | None:
    ip = request.client.host if request.client else ""
    limiter = getattr(request.app.state, "password_login_limiter", None)
    if limiter is None:
        limiter = PasswordLoginLimiter()
        request.app.state.password_login_limiter = limiter
    return await limiter.verify(ip, account.strip().lower(), verifier)
