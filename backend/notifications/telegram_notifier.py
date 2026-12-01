import json
import logging
import os
import ssl
from collections.abc import Mapping
from typing import Any
from urllib.parse import urlencode
from urllib.request import Request, urlopen

import certifi

logger = logging.getLogger(__name__)

TELEGRAM_API_URL = "https://api.telegram.org/bot{token}/sendMessage"
REQUEST_TIMEOUT_SECONDS = 5


def _format_items(items: Any) -> list[str]:
    if not items:
        return ["None"]
    if isinstance(items, (list, tuple)):
        return [str(item) for item in items]
    return [str(items)]


def send_telegram_notification(
    decision: Mapping[str, Any],
    alert: Mapping[str, Any],
) -> bool:
    """Send an unsafe decision to the configured Telegram chat, if enabled."""
    is_unsafe = (
        decision.get("risk_level") == "High"
        or decision.get("status") == "Critical"
        or alert.get("priority") == "CRITICAL"
    )
    if not is_unsafe:
        return False

    if os.getenv("TELEGRAM_NOTIFICATIONS_ENABLED", "false").strip().lower() != "true":
        return False

    bot_token = os.getenv("TELEGRAM_BOT_TOKEN", "").strip()
    chat_id = os.getenv("TELEGRAM_CHAT_ID", "").strip()
    if not bot_token or not chat_id:
        logger.warning(
            "Telegram notifications are enabled but credentials are missing; skipping delivery."
        )
        return False

    readings = decision.get("readings", {})
    recommendations = alert.get("recommended_actions") or decision.get(
        "recommendations",
        [],
    )
    message_lines = [
        "Smart Care Agent Alert",
        (
            f"Risk: {decision.get('risk_level', 'Unknown')} | "
            f"Alert priority: {alert.get('priority', 'Unknown')}"
        ),
        f"Timestamp: {decision.get('timestamp') or alert.get('timestamp') or 'Unknown'}",
        f"pH: {readings.get('ph', 'Unknown')}",
        f"Temperature: {readings.get('temperature', 'Unknown')} °C",
        f"Dissolved oxygen: {readings.get('dissolved_oxygen', 'Unknown')} mg/L",
        f"Ammonia: {readings.get('ammonia', 'Unknown')} mg/L",
        f"Water level: {readings.get('water_level', 'Unknown')}%",
        f"Alert: {alert.get('message', 'No alert message provided.')}",
        "Reasons:",
        *[f"- {item}" for item in _format_items(decision.get("reasons"))],
        "Recommendations:",
        *[f"- {item}" for item in _format_items(recommendations)],
    ]
    payload = urlencode(
        {
            "chat_id": chat_id,
            "text": "\n".join(message_lines),
        }
    ).encode("utf-8")
    request = Request(
        TELEGRAM_API_URL.format(token=bot_token),
        data=payload,
        headers={"Content-Type": "application/x-www-form-urlencoded"},
        method="POST",
    )
    ssl_context = ssl.create_default_context(cafile=certifi.where())

    try:
        with urlopen(
            request,
            timeout=REQUEST_TIMEOUT_SECONDS,
            context=ssl_context,
        ) as response:
            result = json.loads(response.read().decode("utf-8"))
            if not result.get("ok"):
                logger.warning(
                    "Telegram API rejected an alert (HTTP %s).",
                    response.status,
                )
                return False
    except Exception as exc:
        # Do not log exception text: URL-related errors may contain the bot token.
        logger.warning(
            "Telegram alert delivery failed (%s).",
            type(exc).__name__,
        )
        return False

    logger.info("Telegram alert sent.")
    return True
