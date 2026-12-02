from __future__ import annotations

import hashlib
import hmac
import json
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


def _normalize_domestic_phone(phone: str) -> str:
    cleaned = phone.strip().replace(" ", "").replace("-", "")
    if cleaned.startswith("+86"):
        return cleaned[3:]
    if cleaned.startswith("86") and len(cleaned) == 13:
        return cleaned[2:]
    return cleaned


class AliyunSmsClient:
    """Minimal Dypnsapi HTTP client. """

    def __init__(self, settings):
        self.settings = settings

    async def _post(self, action: str, params: dict[str, str]) -> dict:
        access_key = self.settings.aliyun_sms_access_key_id
        secret = self.settings.aliyun_sms_access_key_secret.get_secret_value()
        if not access_key or not secret:
            raise RuntimeError("Aliyun SMS credentials are not configured")
        canonical_qs = _canonical_query(params)
        empty_sha256 = hashlib.sha256(b"").hexdigest()
        host = self.settings.aliyun_sms_endpoint
        timestamp = datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")
        headers = {
            "host": host,
            "x-acs-action": action,
            "x-acs-version": "2017-05-25",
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
        async with httpx.AsyncClient(timeout=10) as client:
            response = await client.post(f"https://{host}/?{canonical_qs}", headers=headers)
        if response.status_code >= 400:
            logger.error("Aliyun Dypnsapi %s HTTP %s: %s", action, response.status_code, response.text[:300])
            response.raise_for_status()
        data = response.json()
        if data.get("Code") not in ("OK", "ok", None):
            logger.error("Aliyun Dypnsapi %s business error: %s", action, data)
            raise httpx.HTTPStatusError(
                f"Aliyun SMS error: {data.get('Code')} - {data.get('Message')}",
                request=response.request,
                response=response,
            )
        return data

    async def send_sms_verify_code(self, phone: str, code: str, template_code: str | None = None) -> dict:
        sign_name = self.settings.aliyun_sms_sign_name
        chosen_template = template_code or self.settings.aliyun_sms_template_code
        if not sign_name or not chosen_template:
            raise RuntimeError("Aliyun SMS sign name and template are required")
        return await self._post("SendSmsVerifyCode", {
            "PhoneNumber": _normalize_domestic_phone(phone),
            "SignName": sign_name,
            "TemplateCode": chosen_template,
            "TemplateParam": json.dumps({"code": code, "min": "5"}, ensure_ascii=False),
        })

    async def check_sms_verify_code(self, phone: str, code: str) -> dict:
        return await self._post("CheckSmsVerifyCode", {
            "PhoneNumber": _normalize_domestic_phone(phone),
            "VerifyCode": code,
        })
