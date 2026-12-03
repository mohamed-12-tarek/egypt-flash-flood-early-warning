"""Warn Me subscription storage and Email/Telegram alert dispatcher."""

from __future__ import annotations

import logging
import os
import smtplib
from email.message import EmailMessage
from typing import Any

import requests
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import text

import sys
from pathlib import Path

from dotenv import load_dotenv

load_dotenv()

_ROOT_DIR = str(Path(__file__).resolve().parents[1])
if _ROOT_DIR not in sys.path:
    sys.path.insert(0, _ROOT_DIR)

from warehouse.db_connection import get_engine as get_sqlserver_engine

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/warn-me", tags=["warn-me"])

ENSURE_TABLE_SQL = """
IF OBJECT_ID('gold.alert_subscribers', 'U') IS NULL
BEGIN
    CREATE TABLE gold.alert_subscribers (
        id INT IDENTITY(1,1) PRIMARY KEY,
        name NVARCHAR(120) NOT NULL,
        city NVARCHAR(80) NOT NULL,
        email NVARCHAR(255) NULL,
        telegram_chat_id NVARCHAR(80) NULL,
        language NVARCHAR(8) NOT NULL DEFAULT 'ar',
        is_active BIT NOT NULL DEFAULT 1,
        last_notified_for DATETIME2 NULL,
        created_at DATETIME2 NOT NULL DEFAULT GETUTCDATE()
    );
END
"""

SAFETY_GUIDELINES = {
    "ar": (
        "إرشادات السلامة الفورية:\n"
        "• ابتعد فورًا عن مجاري السيول والأودية والمناطق المنخفضة.\n"
        "• لا تقُد السيارة عبر المياه الجارية أو الطرق المغمورة.\n"
        "• افصل الأجهزة الكهربائية غير الضرورية وتابع تعليمات الحماية المدنية.\n"
        "• احتفظ بمصدر إضاءة وهاتف مشحون ومياه شرب."
    ),
    "en": (
        "Immediate Safety Guidelines:\n"
        "• Move away from flood channels, valleys, and low-lying areas.\n"
        "• Do not drive or walk through flowing floodwaters.\n"
        "• Unplug non-essential electronics and follow Civil Protection instructions.\n"
        "• Keep a flashlight, charged phone, and drinking water ready."
    ),
}


class SubscribeRequest(BaseModel):
    name: str = Field(..., min_length=2, max_length=120)
    city: str = Field(..., min_length=2, max_length=80)
    email: str | None = Field(default=None, max_length=255)
    telegram_chat_id: str | None = Field(default=None, max_length=80)
    language: str = Field(default="ar", pattern="^(ar|en)$")


def ensure_subscribers_table() -> None:
    engine = get_sqlserver_engine()
    with engine.begin() as conn:
        conn.execute(text(ENSURE_TABLE_SQL))


def _format_alert_message(
    *, name: str, city: str, risk_level: str, risk_score: float, predicted_for: Any, language: str
) -> tuple[str, str]:
    if language == "en":
        subject = f"[Flood Shield] {risk_level} Alert for {city}"
        body = (
            f"Hello {name},\n\n"
            f"⚠️ Flood Shield Early Warning: {city} is currently forecast at **{risk_level}** "
            f"(Risk Score: {risk_score:.0f}/100) for {predicted_for}.\n\n"
            f"{SAFETY_GUIDELINES['en']}\n\n"
            "Note: This is an advisory alert based on weather & ML forecasts."
        )
        return subject, body

    subject = f"[Flood Shield] تحذير {risk_level} لمدينة {city}"
    body = (
        f"مرحبًا {name}،\n\n"
        f"⚠️ تنبيه مبكر من Flood Shield: التوقعات تشير إلى مستوى خطر **{risk_level}** "
        f"في مدينة **{city}** (درجة الخطر: {risk_score:.0f}/100) للساعة {predicted_for}.\n\n"
        f"{SAFETY_GUIDELINES['ar']}\n\n"
        "ملاحظة: هذا تنبيه استرشادي مبني على بيانات الطقس ونماذج التنبؤ."
    )
    return subject, body


_ASSETS_DIR = Path(__file__).resolve().parent / "assets"


def _build_html_email(*, greeting: str, intro: str, details: list[tuple[str, str]], guidelines_html: str, accent: str, rtl: bool) -> str:
    dir_attr = "rtl" if rtl else "ltr"
    rows = "".join(
        f'<p style="margin:6px 0;font-size:14px;color:#1e293b;"><strong>{k}:</strong> {v}</p>'
        for k, v in details
    )
    return f"""<!DOCTYPE html>
<html dir="{dir_attr}">
<body style="margin:0;padding:16px;background:#f1f5f9;font-family:Arial,Helvetica,sans-serif;">
  <div style="max-width:620px;margin:0 auto;background:#ffffff;border-radius:10px;overflow:hidden;border:1px solid #e2e8f0;">
    <img src="cid:cover_image" alt="Flood Shield" style="width:100%;display:block;height:auto;" />
    <div style="padding:26px 28px;color:#1e293b;line-height:1.65;">
      <p style="margin:0 0 14px;font-size:17px;font-weight:700;color:{accent};">{greeting}</p>
      <p style="margin:0 0 16px;font-size:15px;">{intro}</p>
      <div style="margin:0 0 18px;padding:12px 16px;background:#f8fafc;border-radius:8px;border:1px solid #e2e8f0;">
        {rows}
      </div>
      {guidelines_html}
    </div>
  </div>
</body>
</html>"""


def _send_email(
    to_email: str,
    subject: str,
    body: str,
    *,
    sender_name: str = "Flood Warning",
    html_body: str | None = None,
    cover_filename: str | None = None,
) -> bool:
    host = os.getenv("SMTP_HOST", "").strip()
    user = os.getenv("SMTP_USER", "").strip()
    password = os.getenv("SMTP_PASSWORD", "").strip()
    port = int(os.getenv("SMTP_PORT", "587"))
    if not (host and user and password):
        logger.warning("SMTP credentials not configured; skipping email to %s", to_email)
        return False

    from_addr = os.getenv("SMTP_FROM", user)
    msg = EmailMessage()
    msg["From"] = f"{sender_name} <{from_addr}>"
    msg["To"] = to_email
    msg["Subject"] = subject
    msg.set_content(body)
    if html_body:
        msg.add_alternative(html_body, subtype="html")
        if cover_filename:
            cover_path = _ASSETS_DIR / cover_filename
            if cover_path.exists():
                msg.get_payload()[1].add_related(
                    cover_path.read_bytes(),
                    maintype="image",
                    subtype="jpeg",
                    cid="cover_image",
                )

    with smtplib.SMTP(host, port, timeout=15) as server:
        server.starttls()
        server.login(user, password)
        server.send_message(msg)
    return True


def _send_telegram(chat_id: str, text_body: str) -> bool:
    token = os.getenv("TELEGRAM_BOT_TOKEN", "").strip()
    if not token:
        logger.warning("TELEGRAM_BOT_TOKEN not configured; skipping Telegram to %s", chat_id)
        return False

    resp = requests.post(
        f"https://api.telegram.org/bot{token}/sendMessage",
        json={"chat_id": chat_id, "text": text_body},
        timeout=15,
    )
    resp.raise_for_status()
    return True


def dispatch_danger_alerts() -> dict[str, int]:
    """Check latest ML predictions and notify active subscribers if Danger/Severe Danger."""
    ensure_subscribers_table()
    engine = get_sqlserver_engine()

    query = text("""
        WITH latest_pred AS (
            SELECT
                city,
                predicted_for,
                predicted_risk_level,
                predicted_risk_score,
                ROW_NUMBER() OVER (PARTITION BY city ORDER BY generated_at DESC, predicted_for DESC) AS rn
            FROM gold.predictions
        )
        SELECT
            s.id,
            s.name,
            s.city,
            s.email,
            s.telegram_chat_id,
            s.language,
            p.predicted_for,
            p.predicted_risk_level,
            p.predicted_risk_score
        FROM gold.alert_subscribers s
        INNER JOIN latest_pred p ON p.city = s.city AND p.rn = 1
        WHERE s.is_active = 1
          AND p.predicted_risk_level IN ('Danger', 'Severe Danger')
          AND (s.last_notified_for IS NULL OR p.predicted_for > s.last_notified_for)
    """)

    sent_email = 0
    sent_telegram = 0
    notified_ids: list[tuple[int, Any]] = []

    with engine.begin() as conn:
        rows = conn.execute(query).mappings().all()
        for row in rows:
            subject, body = _format_alert_message(
                name=row["name"],
                city=row["city"],
                risk_level=row["predicted_risk_level"],
                risk_score=float(row["predicted_risk_score"] or 0),
                predicted_for=row["predicted_for"],
                language=row["language"] or "ar",
            )
            delivered = False
            if row["email"]:
                try:
                    lang = row["language"] or "ar"
                    is_ar = lang == "ar"
                    html_body = _build_html_email(
                        greeting=f"مرحبًا {row['name']}،" if is_ar else f"Hello {row['name']},",
                        intro=(
                            f"تنبيه مبكر: التوقعات تشير إلى مستوى خطر <strong>{row['predicted_risk_level']}</strong> في مدينتك."
                            if is_ar
                            else f"Early warning: <strong>{row['predicted_risk_level']}</strong> is forecast for your city."
                        ),
                        details=[
                            ("المدينة" if is_ar else "City", row["city"].replace("_", " ")),
                            ("مستوى الخطر" if is_ar else "Risk Level", row["predicted_risk_level"]),
                            ("درجة الخطر" if is_ar else "Risk Score", f"{float(row['predicted_risk_score'] or 0):.0f} / 100"),
                            ("الوقت المتوقع" if is_ar else "Forecast Time", str(row["predicted_for"])),
                        ],
                        guidelines_html=f"<p style='white-space:pre-line;font-size:14px;margin:0;'>{SAFETY_GUIDELINES['ar' if is_ar else 'en']}</p>",
                        accent="#c2410c",
                        rtl=is_ar,
                    )
                    if _send_email(
                        row["email"],
                        subject,
                        body,
                        sender_name="Flood Warning",
                        html_body=html_body,
                        cover_filename="warning_cover.jpg",
                    ):
                        sent_email += 1
                        delivered = True
                except Exception as exc:
                    logger.error("Failed email to %s: %s", row["email"], exc)
            if row["telegram_chat_id"]:
                try:
                    if _send_telegram(row["telegram_chat_id"], body):
                        sent_telegram += 1
                        delivered = True
                except Exception as exc:
                    logger.error("Failed Telegram to %s: %s", row["telegram_chat_id"], exc)

            if delivered:
                notified_ids.append((row["id"], row["predicted_for"]))

        for sub_id, pred_for in notified_ids:
            conn.execute(
                text("UPDATE gold.alert_subscribers SET last_notified_for = :pf WHERE id = :id"),
                {"pf": pred_for, "id": sub_id},
            )

    return {"checked": len(rows), "sent_email": sent_email, "sent_telegram": sent_telegram}


@router.post("/subscribe")
def subscribe(payload: SubscribeRequest) -> dict[str, Any]:
    email = payload.email.strip() if payload.email else None
    tg = payload.telegram_chat_id.strip() if payload.telegram_chat_id else None
    if not email and not tg:
        raise HTTPException(status_code=400, detail="Provide at least an email or a Telegram chat ID.")

    ensure_subscribers_table()
    engine = get_sqlserver_engine()
    with engine.begin() as conn:
        conn.execute(
            text("""
                INSERT INTO gold.alert_subscribers (name, city, email, telegram_chat_id, language)
                VALUES (:name, :city, :email, :tg, :lang)
            """),
            {
                "name": payload.name.strip(),
                "city": payload.city.strip(),
                "email": email,
                "tg": tg,
                "lang": payload.language,
            },
        )
    _send_welcome_message(
        name=payload.name.strip(),
        city=payload.city.strip(),
        email=email,
        telegram_chat_id=tg,
        language=payload.language,
    )
    return {"status": "subscribed", "name": payload.name.strip(), "city": payload.city.strip()}


@router.post("/check-and-notify")
def check_and_notify() -> dict[str, int]:
    return dispatch_danger_alerts()


@router.post("/telegram-link")
def create_telegram_link(payload: SubscribeRequest) -> dict[str, str]:
    """Generate a one-click Telegram deep link (t.me/<bot>?start=<token>)."""
    import secrets

    token = os.getenv("TELEGRAM_BOT_TOKEN", "").strip()
    if not token:
        raise HTTPException(status_code=503, detail="TELEGRAM_BOT_TOKEN is not configured.")

    bot_username = os.getenv("TELEGRAM_BOT_USERNAME", "").strip()
    if not bot_username:
        me = requests.get(f"https://api.telegram.org/bot{token}/getMe", timeout=10).json()
        bot_username = me.get("result", {}).get("username", "")
    if not bot_username:
        raise HTTPException(status_code=503, detail="Could not resolve Telegram bot username.")

    link_token = secrets.token_urlsafe(8)
    ensure_subscribers_table()
    engine = get_sqlserver_engine()
    with engine.begin() as conn:
        conn.execute(
            text("""
                INSERT INTO gold.alert_subscribers (name, city, email, telegram_chat_id, language, is_active)
                VALUES (:name, :city, :email, :tg, :lang, 0)
            """),
            {
                "name": payload.name.strip(),
                "city": payload.city.strip(),
                "email": payload.email.strip() if payload.email else None,
                "tg": f"pending:{link_token}",
                "lang": payload.language,
            },
        )
    return {"token": link_token, "url": f"https://t.me/{bot_username}?start={link_token}"}


@router.post("/telegram-complete/{link_token}")
def complete_telegram_link(link_token: str) -> dict[str, Any]:
    """Poll Telegram getUpdates for /start <link_token> and activate subscription."""
    bot_token = os.getenv("TELEGRAM_BOT_TOKEN", "").strip()
    if not bot_token:
        raise HTTPException(status_code=503, detail="TELEGRAM_BOT_TOKEN is not configured.")

    updates = requests.get(
        f"https://api.telegram.org/bot{bot_token}/getUpdates",
        params={"limit": 50},
        timeout=10,
    ).json()

    chat_id = None
    for item in reversed(updates.get("result", [])):
        msg = item.get("message") or {}
        text_val = (msg.get("text") or "").strip()
        if text_val == f"/start {link_token}":
            chat_id = str(msg["chat"]["id"])
            break
    if not chat_id:
        for item in reversed(updates.get("result", [])):
            msg = item.get("message") or {}
            text_val = (msg.get("text") or "").strip()
            if text_val == "/start":
                chat_id = str(msg["chat"]["id"])
                break

    if not chat_id:
        return {"status": "waiting"}

    engine = get_sqlserver_engine()
    sub_row = None
    with engine.begin() as conn:
        sub_row = conn.execute(
            text("SELECT name, city, email, language FROM gold.alert_subscribers WHERE telegram_chat_id = :pending"),
            {"pending": f"pending:{link_token}"},
        ).mappings().first()
        conn.execute(
            text("""
                UPDATE gold.alert_subscribers
                SET telegram_chat_id = :cid, is_active = 1
                WHERE telegram_chat_id = :pending
            """),
            {"cid": chat_id, "pending": f"pending:{link_token}"},
        )
    if sub_row:
        _send_welcome_message(
            name=sub_row["name"],
            city=sub_row["city"],
            email=sub_row["email"],
            telegram_chat_id=chat_id,
            language=sub_row["language"] or "ar",
        )
    return {"status": "connected", "chat_id": chat_id}


def _send_welcome_message(
    *, name: str, city: str, email: str | None, telegram_chat_id: str | None, language: str
) -> None:
    if language == "en":
        subject = f"[Flood Shield] Welcome, {name}! Alerts Activated for {city}"
        body = (
            f"Hello {name},\n\n"
            f"✅ Your Flood Shield early warning subscription for **{city}** is now active!\n"
            "You will receive an immediate alert with safety guidelines whenever Danger or Severe Danger is forecast.\n\n"
            "Stay safe,\nFlood Shield Team"
        )
    else:
        subject = f"[Flood Shield] مرحبًا {name}! تم تفعيل تنبيهات {city}"
        body = (
            f"مرحبًا {name}،\n\n"
            f"✅ تم تفعيل اشتراكك بنجاح في نظام الإنذار المبكر **Flood Shield** لمدينة **{city}**.\n"
            "سيصلك تنبيه فوري مع إرشادات السلامة فور توقع أي مستوى خطر (Danger أو Severe Danger).\n\n"
            "مع تمنياتنا لك بالسلامة،\nفريق Flood Shield"
        )

    if email:
        try:
            is_ar = language != "en"
            html_body = _build_html_email(
                greeting=f"مرحبًا {name}،" if is_ar else f"Hello {name},",
                intro=(
                    f"تم تفعيل اشتراكك بنجاح في منصة <strong>Flood Warning Platform</strong> لمتابعة تنبيهات السيول."
                    if is_ar
                    else "Your subscription to <strong>Flood Warning Platform</strong> is now active."
                ),
                details=[
                    ("المدينة" if is_ar else "City", city.replace("_", " ")),
                    ("التنبيهات" if is_ar else "Triggers", "Danger / Severe Danger"),
                ],
                guidelines_html=(
                    "<p style='font-size:14px;color:#475569;margin:0;'>سيصلك تنبيه فوري مع إرشادات السلامة فور توقع أي خطر.</p>"
                    if is_ar
                    else "<p style='font-size:14px;color:#475569;margin:0;'>You will receive an immediate alert with safety guidelines whenever Danger is forecast.</p>"
                ),
                accent="#0369a1",
                rtl=is_ar,
            )
            _send_email(
                email,
                subject,
                body,
                sender_name="Welcome to Flood Warning Platform",
                html_body=html_body,
                cover_filename="welcome_cover.jpg",
            )
        except Exception as exc:
            logger.error("Failed welcome email to %s: %s", email, exc)
    if telegram_chat_id and not telegram_chat_id.startswith("pending:"):
        try:
            _send_telegram(telegram_chat_id, body)
        except Exception as exc:
            logger.error("Failed welcome Telegram to %s: %s", telegram_chat_id, exc)
