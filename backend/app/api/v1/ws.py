import json
from datetime import datetime, timezone
from uuid import UUID

from fastapi import APIRouter, WebSocket, WebSocketDisconnect
from sqlalchemy import select

from app.core.config import Settings
from app.core.security import decode_access_token
from app.db.models import DeviceSession, User
from app.ws.hub import hub

router = APIRouter()


@router.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket, token: str):
    settings: Settings = websocket.app.state.settings
    try:
        payload = decode_access_token(token, settings)
        user_id = UUID(payload["sub"])
        session_id = UUID(payload["sid"])
    except Exception:
        await websocket.close(code=4401)
        return
    async with websocket.app.state.session_factory() as db:
        is_active = await db.scalar(
            select(User.is_active).join(DeviceSession, DeviceSession.user_id == User.id).where(
                DeviceSession.id == session_id,
                DeviceSession.user_id == user_id,
                DeviceSession.revoked_at.is_(None),
                DeviceSession.expires_at > datetime.now(timezone.utc),
            )
        )
        if is_active is not True:
            await websocket.close(code=4403 if is_active is False else 4401)
            return
    await hub.connect(user_id, websocket)
    try:
        while True:
            text = await websocket.receive_text()
            is_ping = text == "ping"
            if not is_ping:
                try:
                    message = json.loads(text)
                except (TypeError, ValueError):
                    message = None
                is_ping = isinstance(message, dict) and message.get("type") == "ping"
            if is_ping:
                await websocket.send_text("pong")
    except WebSocketDisconnect:
        await hub.disconnect(user_id, websocket)
