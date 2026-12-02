from __future__ import annotations

import hashlib
import hmac
import logging
import secrets
from datetime import UTC, datetime
from urllib.parse import quote

import httpx

logger = logging.getLogger(__name__)


def _encode(value: str) -> str:
    return quote(value, safe="-_.~")


def _canonical_query(values: dict[str, str]) -> str:
    return "&".join(f"{_encode(key)}={_encode(values[key])}" for key in sorted(values))


def _signature(secret: str, canonical_request: str) -> str:
    string_to_sign = "ACS3-HMAC-SHA256\n" + hashlib.sha256(canonical_request.encode()).hexdigest()
    return hmac.new(secret.encode(), string_to_sign.encode(), hashlib.sha256).hexdigest()


class AliyunCaptchaClient:
    """Async Aliyun Captcha 2.0 client using ACS3-HMAC-SHA256."""

    def __init__(self, settings):
        self.settings = settings

    async def verify(self, captcha_verify_param: str, scene_id: str | None = None) -> tuple[bool, str]:
        access_key = self.settings.aliyun_captcha_access_key_id or self.settings.aliyun_sms_access_key_id
        captcha_secret = self.settings.aliyun_captcha_access_key_secret.get_secret_value()
        secret = captcha_secret or self.settings.aliyun_sms_access_key_secret.get_secret_value()
        if not access_key or not secret:
            raise RuntimeError("Aliyun Captcha credentials are not configured")

        params = {
            "CaptchaVerifyParam": captcha_verify_param,
            "SceneId": scene_id or self.settings.aliyun_captcha_scene_id,
        }
        canonical_qs = _canonical_query(params)
        empty_sha256 = hashlib.sha256(b"").hexdigest()
        host = self.settings.aliyun_captcha_endpoint
        timestamp = datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")
        headers = {
            "host": host,
            "x-acs-action": "VerifyIntelligentCaptcha",
            "x-acs-version": "2023-03-05",
            "x-acs-date": timestamp,
            "x-acs-signature-nonce": secrets.token_hex(16),
            "x-acs-content-sha256": empty_sha256,
        }
        signed_headers = ";".join(sorted(headers))
        canonical_headers = "\n".join(f"{key}:{headers[key].strip()}" for key in sorted(headers))
        canonical_request = (
            f"POST\n/\n{canonical_qs}\n{canonical_headers}\n\n{signed_headers}\n{empty_sha256}"
        )
        signature = _signature(secret, canonical_request)
        headers["Authorization"] = (
            f"ACS3-HMAC-SHA256 Credential={access_key},SignedHeaders={signed_headers},Signature={signature}"
        )

        try:
            async with httpx.AsyncClient(timeout=10) as client:
                response = await client.post(f"https://{host}/?{canonical_qs}", headers=headers)
            if response.status_code >= 400:
                logger.error("Aliyun Captcha VerifyIntelligentCaptcha HTTP %s", response.status_code)
                response.raise_for_status()
            data = response.json()
        except httpx.HTTPError as exc:
            logger.error("Aliyun Captcha VerifyIntelligentCaptcha request failed: %s", type(exc).__name__)
            raise
        except ValueError as exc:
            logger.error("Aliyun Captcha VerifyIntelligentCaptcha returned invalid JSON")
            raise RuntimeError("Invalid Aliyun Captcha response") from exc

        if data.get("Success") is not True or data.get("Code") != "Success":
            logger.error("Aliyun Captcha VerifyIntelligentCaptcha returned an unsuccessful response")
            raise RuntimeError("Aliyun Captcha verification request failed")
        result = data.get("Result")
        if not isinstance(result, dict):
            logger.error("Aliyun Captcha VerifyIntelligentCaptcha response omitted Result")
            raise RuntimeError("Invalid Aliyun Captcha response")
        verify_code = str(result.get("VerifyCode") or data.get("Code") or "")
        return result.get("VerifyResult") is True, verify_code
