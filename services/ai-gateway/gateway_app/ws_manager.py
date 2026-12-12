from __future__ import annotations

from typing import Any

from fastapi import WebSocket


class TelemetryWsManager:
    """Quản lý kết nối WebSocket cho các màn hình SOC Dashboard (hỗ trợ nhiều máy xem cùng lúc)."""

    def __init__(self) -> None:
        self._clients: set[WebSocket] = set()

    async def connect(self, websocket: WebSocket) -> None:
        await websocket.accept()
        self._clients.add(websocket)

    def disconnect(self, websocket: WebSocket) -> None:
        self._clients.discard(websocket)

    async def broadcast(self, message: dict[str, Any]) -> None:
        dead: list[WebSocket] = []
        for ws in list(self._clients):
            try:
                await ws.send_json(message)
            except Exception:
                dead.append(ws)
        for ws in dead:
            self._clients.discard(ws)

    @property
    def active_connections(self) -> int:
        return len(self._clients)
