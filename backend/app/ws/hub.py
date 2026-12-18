import asyncio
from collections import defaultdict
from collections.abc import Awaitable, Callable, Collection
from typing import Any
from uuid import UUID

from fastapi import WebSocket


class WebSocketHub:
    def __init__(self) -> None:
        self._connections: dict[UUID, dict[WebSocket, UUID]] = defaultdict(dict)
        self._lock = asyncio.Lock()

    async def connect(
        self, user_id: UUID, session_id: UUID, websocket: WebSocket,
        authorization_close_code: Callable[[], Awaitable[int | None]],
    ) -> bool:
        async with self._lock:
            # Revocation takes this lock after committing. A handshake either
            # sees those changes or becomes visible to the pending close.
            close_code = await authorization_close_code()
            if close_code is not None:
                await websocket.close(code=close_code)
                return False
            await websocket.accept()
            self._connections[user_id][websocket] = session_id
            return True

    async def disconnect(self, user_id: UUID, websocket: WebSocket) -> None:
        async with self._lock:
            connections = self._connections.get(user_id)
            if connections is None:
                return
            connections.pop(websocket, None)
            if not connections:
                self._connections.pop(user_id, None)

    async def close_sessions(self, user_id: UUID, session_ids: Collection[UUID]) -> None:
        session_ids = set(session_ids)
        if not session_ids:
            return
        async with self._lock:
            connections = self._connections.get(user_id, {})
            selected = [socket for socket, sid in connections.items() if sid in session_ids]
            for socket in selected:
                del connections[socket]
            if not connections:
                self._connections.pop(user_id, None)
        await self._close(selected)

    async def close_user(self, user_id: UUID) -> None:
        async with self._lock:
            connections = self._connections.pop(user_id, {})
        await self._close(connections)

    async def _close(self, connections: Collection[WebSocket]) -> None:
        await asyncio.gather(
            *(connection.close(code=4001) for connection in connections),
            return_exceptions=True,
        )

    async def broadcast(self, user_id: UUID, event: str, data: Any) -> None:
        message = {"type": event, "data": data}
        async with self._lock:
            connections = tuple(self._connections.get(user_id, ()))
        if not connections:
            return
        results = await asyncio.gather(
            *(connection.send_json(message) for connection in connections),
            return_exceptions=True,
        )
        failed = [
            connection
            for connection, result in zip(connections, results)
            if isinstance(result, Exception)
        ]
        for connection in failed:
            await self.disconnect(user_id, connection)


hub = WebSocketHub()
