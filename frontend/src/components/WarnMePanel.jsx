import { useState } from "react";

const CITIES = [
  "Hurghada", "Sharm_El_Sheikh", "Marsa_Alam", "Ain_Sokhna", "Safaga",
  "Quseir", "Dahab", "Nuweiba", "Taba", "Ras_Gharib",
  "Saint_Catherine", "Luxor", "Aswan", "Alexandria", "El_Tor",
];

const COPY = {
  ar: {
    title: "تنبيهات الخطر الشخصية (Warn Me)",
    subtitle: "سجّل اسمك ومدينتك مع البريد الإلكتروني أو التليجرام ليصلك تحذير فوري مع إرشادات السلامة عند توقع مستوى خطر Danger أو Severe Danger.",
    nameLabel: "الاسم الكامل",
    namePlaceholder: "مثال: أحمد محمد",
    cityLabel: "المدينة",
    emailLabel: "البريد الإلكتروني (اختياري)",
    emailPlaceholder: "name@example.com",
    tgButton: "ربط التليجرام بضغطة واحدة",
    tgWaiting: "اضغط Start في تليجرام... جاري الربط تلقائيًا",
    tgConnected: "تم ربط التليجرام وتفعيل التنبيهات بنجاح!",
    tgNotConfigured: "بوت التليجرام غير مُعد في الخادم (.env: TELEGRAM_BOT_TOKEN).",
    submit: "تفعيل التنبيهات",
    submitting: "جاري الحفظ...",
    needContact: "من فضلك أدخل البريد الإلكتروني أو معرّف التليجرام على الأقل.",
    needName: "من فضلك أدخل اسمك.",
    success: "تم تسجيلك بنجاح! سيصلك تنبيه فوري باسمك عند وجود خطر في مدينتك.",
    error: "حدث خطأ أثناء التسجيل. تأكد من تشغيل الخادم.",
    previewTitle: "معاينة رسالة التحذير وإرشادات السلامة",
    previewBody: (name, city) =>
      `مرحبًا ${name || "بك"}،\n⚠️ تنبيه مبكر من Flood Shield: التوقعات تشير إلى مستوى خطر Danger في مدينة ${city}.\n\nإرشادات السلامة الفورية:\n• ابتعد فورًا عن مجاري السيول والأودية والمناطق المنخفضة.\n• لا تقُد السيارة عبر المياه الجارية أو الطرق المغمورة.\n• افصل الأجهزة الكهربائية غير الضرورية وتابع تعليمات الحماية المدنية.`,
  },
  en: {
    title: "Personal Flood Alerts (Warn Me)",
    subtitle: "Register your name, city, and email or Telegram to receive an instant personalized warning with safety guidelines whenever Danger or Severe Danger is forecast.",
    nameLabel: "Full Name",
    namePlaceholder: "e.g. Ahmed Mohamed",
    cityLabel: "City",
    emailLabel: "Email Address (optional)",
    emailPlaceholder: "name@example.com",
    tgButton: "Connect Telegram in 1 Click",
    tgWaiting: "Press Start in Telegram... linking automatically",
    tgConnected: "Telegram connected and alerts activated!",
    tgNotConfigured: "Telegram bot is not configured on the server (.env: TELEGRAM_BOT_TOKEN).",
    submit: "Activate Alerts",
    submitting: "Saving...",
    needContact: "Please provide at least an email address or a Telegram Chat ID.",
    needName: "Please enter your name.",
    success: "Subscribed! You will receive personalized alerts if Danger is forecast for your city.",
    error: "Could not save subscription. Check that the backend is running.",
    previewTitle: "Alert & Safety Guidelines Preview",
    previewBody: (name, city) =>
      `Hello ${name || "there"},\n⚠️ Flood Shield Early Warning: ${city} is currently forecast at Danger.\n\nImmediate Safety Guidelines:\n• Move away from flood channels, valleys, and low-lying areas.\n• Do not drive or walk through flowing floodwaters.\n• Unplug non-essential electronics and follow Civil Protection instructions.`,
  },
};

export function WarnMePanel({ city: defaultCity, language }) {
  const t = COPY[language] || COPY.ar;
  const [name, setName] = useState("");
  const [city, setCity] = useState(defaultCity || "Hurghada");
  const [email, setEmail] = useState("");
  const [telegramChatId, setTelegramChatId] = useState("");
  const [tgConnecting, setTgConnecting] = useState(false);
  const [status, setStatus] = useState({ type: "", message: "" });
  const [loading, setLoading] = useState(false);

  async function handleConnectTelegram() {
    if (!name.trim()) {
      setStatus({ type: "error", message: t.needName });
      return;
    }
    setTgConnecting(true);
    setStatus({ type: "", message: "" });
    const popup = window.open("about:blank", "_blank");
    try {
      const res = await fetch("/analysis/warn-me/telegram-link", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: name.trim(), city, email: email.trim() || null, language }),
      });
      if (res.status === 503) {
        if (popup) popup.close();
        setStatus({ type: "error", message: t.tgNotConfigured });
        setTgConnecting(false);
        return;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const { token, url } = await res.json();
      if (popup) {
        popup.location.href = url;
      } else {
        window.open(url, "_blank", "noopener,noreferrer");
      }
      setStatus({ type: "success", message: t.tgWaiting });

      for (let i = 0; i < 20; i += 1) {
        await new Promise((r) => setTimeout(r, 2500));
        const check = await fetch(`/analysis/warn-me/telegram-complete/${token}`, { method: "POST" });
        if (check.ok) {
          const data = await check.json();
          if (data.status === "connected") {
            setTelegramChatId(data.chat_id);
            setStatus({ type: "success", message: t.tgConnected });
            setTgConnecting(false);
            return;
          }
        }
      }
      setTgConnecting(false);
    } catch {
      setStatus({ type: "error", message: t.error });
      setTgConnecting(false);
    }
  }

  async function handleSubmit(e) {
    e.preventDefault();
    if (!name.trim()) {
      setStatus({ type: "error", message: t.needName });
      return;
    }
    if (!email.trim() && !telegramChatId.trim()) {
      setStatus({ type: "error", message: t.needContact });
      return;
    }
    setLoading(true);
    setStatus({ type: "", message: "" });
    try {
      const res = await fetch("/analysis/warn-me/subscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          city,
          email: email.trim() || null,
          telegram_chat_id: telegramChatId.trim() || null,
          language,
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setStatus({ type: "success", message: t.success });
      setName("");
      setEmail("");
      setTelegramChatId("");
    } catch {
      setStatus({ type: "error", message: t.error });
    } finally {
      setLoading(false);
    }
  }

  return (
    <section className="warnme-grid" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))", gap: "18px" }}>
      <article className="card">
        <div className="card-header">
          <div>
            <p className="eyebrow">WARN ME</p>
            <h2>{t.title}</h2>
          </div>
        </div>
        <p style={{ color: "var(--text-muted)", marginBottom: "16px", lineHeight: 1.6 }}>{t.subtitle}</p>

        <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
          <label className="field" style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
            <span>{t.nameLabel}</span>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t.namePlaceholder}
              style={{ padding: "10px 12px", borderRadius: "10px", border: "1px solid var(--border)", background: "var(--surface-muted)", color: "var(--text)" }}
            />
          </label>

          <label className="field" style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
            <span>{t.cityLabel}</span>
            <select
              value={city}
              onChange={(e) => setCity(e.target.value)}
              style={{ padding: "10px 12px", borderRadius: "10px", border: "1px solid var(--border)", background: "var(--surface-muted)", color: "var(--text)" }}
            >
              {CITIES.map((c) => (
                <option key={c} value={c}>{c.replace(/_/g, " ")}</option>
              ))}
            </select>
          </label>

          <label className="field" style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
            <span>{t.emailLabel}</span>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder={t.emailPlaceholder}
              style={{ padding: "10px 12px", borderRadius: "10px", border: "1px solid var(--border)", background: "var(--surface-muted)", color: "var(--text)" }}
            />
          </label>

          <div style={{ display: "flex", gap: "10px", flexWrap: "wrap", marginTop: "4px" }}>
            <button
              type="button"
              onClick={handleConnectTelegram}
              disabled={tgConnecting}
              style={{
                flex: 1,
                padding: "11px 16px",
                borderRadius: "10px",
                border: "1px solid rgba(56, 189, 248, 0.45)",
                background: "rgba(56, 189, 248, 0.14)",
                color: "#38bdf8",
                fontWeight: 700,
                cursor: tgConnecting ? "wait" : "pointer",
              }}
            >
              {tgConnecting ? t.tgWaiting : t.tgButton}
            </button>

            <button
              type="submit"
              disabled={loading}
              style={{
                flex: 1,
                padding: "11px 16px",
                borderRadius: "10px",
                border: "none",
                background: "var(--accent, #14b8a6)",
                color: "#042f2e",
                fontWeight: 700,
                cursor: loading ? "wait" : "pointer",
              }}
            >
              {loading ? t.submitting : t.submit}
            </button>
          </div>
        </form>
      </article>

      <article className="card">
        <div className="card-header">
          <div>
            <p className="eyebrow">PREVIEW</p>
            <h2>{t.previewTitle}</h2>
          </div>
        </div>
        <pre
          style={{
            whiteSpace: "pre-wrap",
            fontFamily: "inherit",
            lineHeight: 1.75,
            padding: "14px",
            borderRadius: "12px",
            background: "var(--surface-muted)",
            border: "1px solid var(--border)",
            color: "var(--text)",
            margin: 0,
          }}
        >
          {t.previewBody(name, city.replace(/_/g, " "))}
        </pre>
      </article>
    </section>
  );
}
