"""Top-level worker entry point for the isolated regex match process.

Kept dependency-free (stdlib ``re`` only) so the spawned child does not pull in
the FastMCP / FastAPI stack. The parent process terminates this worker if the
match runs past its 2-second budget; CPython cannot preempt a C-level regex
match sharing the parent's GIL, so a separate process is the only reliable
isolation boundary.
"""

from __future__ import annotations

import re
from typing import Any


def run(queue: Any, pattern_text: str, texts: list[str | None]) -> None:
    try:
        compiled = re.compile(pattern_text)
        results = [compiled.search(text or "") is not None for text in texts]
        queue.put(("ok", results))
    except Exception as exc:  # noqa: BLE001 - reported back through the queue
        queue.put(("error", repr(exc)))
