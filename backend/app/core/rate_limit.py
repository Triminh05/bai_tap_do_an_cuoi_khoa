"""
Bộ giới hạn tần suất truy vấn (Sliding-Window Rate Limiter) theo user_id.
"""

from collections import defaultdict, deque
from threading import Lock
import time

from app.core.config import settings


class RateLimitExceededError(Exception):
    def __init__(self, limit: int, retry_after_seconds: int):
        self.limit = limit
        self.retry_after_seconds = retry_after_seconds
        super().__init__(
            f"Bạn đã vượt quá giới hạn {limit} câu hỏi/phút. "
            f"Vui lòng thử lại sau {retry_after_seconds} giây."
        )


class SlidingWindowRateLimiter:
    def __init__(self, window_seconds: int = 60):
        self.window_seconds = window_seconds
        self._hits: dict[str, deque[float]] = defaultdict(deque)
        self._lock = Lock()

    def check(self, key: str, limit: int | None = None) -> None:
        max_requests = limit or settings.rate_limit_per_minute
        now = time.monotonic()
        cutoff = now - self.window_seconds

        with self._lock:
            bucket = self._hits[key]
            while bucket and bucket[0] <= cutoff:
                bucket.popleft()

            if len(bucket) >= max_requests:
                retry_after = max(1, int(self.window_seconds - (now - bucket[0])))
                raise RateLimitExceededError(max_requests, retry_after)

            bucket.append(now)

    def reset(self, key: str | None = None) -> None:
        with self._lock:
            if key is None:
                self._hits.clear()
            else:
                self._hits.pop(key, None)


chat_rate_limiter = SlidingWindowRateLimiter(window_seconds=60)
