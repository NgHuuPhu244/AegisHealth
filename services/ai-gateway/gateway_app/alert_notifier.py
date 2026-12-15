from __future__ import annotations

from typing import Any

import httpx


class AlertWebhookNotifier:
    """
    Gửi cảnh báo SOC bất đồng bộ (fire-and-forget) sang Discord / Slack / Generic Webhook
    khi sự kiện đạt mức CRITICAL (>= min_risk). Bắt mọi ngoại lệ để không bao giờ ảnh hưởng luồng API.
    """

    def __init__(
        self,
        *,
        webhook_url: str,
        min_risk: float = 90.0,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        self.webhook_url = (webhook_url or "").strip()
        self.min_risk = float(min_risk)
        self._transport = transport
        self.sent_count = 0
        self.failed_count = 0

    @property
    def enabled(self) -> bool:
        return bool(self.webhook_url)

    def _build_payload(self, event: dict[str, Any]) -> dict[str, Any]:
        reasons = event.get("reasons") or []
        reason_line = "; ".join(str(r) for r in reasons[:2]) if reasons else "-"
        summary_text = (
            f"[AegisHealth SOC CRITICAL] {event.get('predicted_class')} | "
            f"Risk {event.get('risk_score')}/100 | Decision: {event.get('decision')}\n"
            f"IP: `{event.get('client_ip')}` | User: `{event.get('user_email') or 'ANON'}` (`{event.get('user_role')}`)\n"
            f"Request: `{event.get('method')} {event.get('path')}` (HTTP {event.get('status_code')})\n"
            f"Lý do AI: {reason_line}"
        )

        lower_url = self.webhook_url.lower()
        if "discord.com/api/webhooks" in lower_url or "discordapp.com/api/webhooks" in lower_url:
            return {
                "username": "AegisHealth SOC AI",
                "content": summary_text,
            }
        if "hooks.slack.com" in lower_url:
            return {"text": summary_text}

        return {
            "source": "aegishealth-ai-gateway",
            "severity": "CRITICAL",
            "summary": summary_text,
            "event": event,
        }

    async def notify_if_critical(self, event: dict[str, Any]) -> bool:
        if not self.enabled:
            return False
        risk = float(event.get("risk_score", 0.0))
        pred = str(event.get("predicted_class", "NORMAL"))
        if pred == "NORMAL" or risk < self.min_risk:
            return False

        payload = self._build_payload(event)
        try:
            async with httpx.AsyncClient(transport=self._transport, timeout=3.0) as client:
                res = await client.post(self.webhook_url, json=payload)
                if 200 <= res.status_code < 300:
                    self.sent_count += 1
                    return True
                self.failed_count += 1
                return False
        except Exception:
            self.failed_count += 1
            return False
