import { useEffect, useState } from "react";
import AlertBanner from "./components/AlertBanner.jsx";
import ChatbotPanel from "./components/ChatbotPanel.jsx";
import AnalysisPanel from "./components/AnalysisPanel.jsx";
import { WarnMePanel } from "./components/WarnMePanel.jsx";
import "./App.css";

const labels = {
  ar: {
    brand: "درع السيول",
    subtitle: "الإنذار المبكر",
    navMonitoring: "المراقبة والتحليلات",
    navAi: "المساعد الذكي",
    navOverview: "الرئيسية والخريطة",
    navTrends: "الاتجاهات والإنذار المبكر",
    navCities: "المناطق ومحاكاة العواصف",
    navEnvironment: "التضاريس والطقس",
    navWarnMe: "تحذيري (Warn Me)",
    assistant: "مساعد السيول",
    systemReady: "النظام يعمل · 15 منطقة",
    titleByScreen: {
      overview: "الإنذار المبكر والخريطة الحية",
      trends: "الاتجاهات الزمنية وفعالية الإنذار",
      cities: "مقارنة المناطق ومحاكاة العواصف",
      environment: "التضاريس والبصمة الجوية والعوامل",
      assistant: "مساعد السيول الذكي",
    },
    chooseCity: "المدينة",
    darkMode: "الوضع الداكن",
    lightMode: "الوضع الفاتح",
    english: "English",
    arabic: "العربية",
    advisory: "هذه معلومات استرشادية وليست تحذيرًا رسميًا.",
  },
  en: {
    brand: "Flood Shield",
    subtitle: "Early Warning",
    navMonitoring: "Monitoring & Analytics",
    navAi: "AI Assistant",
    navOverview: "Overview & Live Map",
    navTrends: "Trends & Lead Time",
    navCities: "Regions & Storm Replay",
    navEnvironment: "Terrain & Weather",
    navWarnMe: "Warn Me",
    assistant: "Flood Assistant",
    systemReady: "System online · 15 regions",
    titleByScreen: {
      overview: "Flash Flood Early Warning",
      trends: "Storm Trends & Early Warning",
      cities: "Regional Comparison & Storm Replay",
      environment: "Terrain, Weather & Risk Drivers",
      warnme: "Personal Alerts (Warn Me)",
      assistant: "Flood Assistant",
    },
    chooseCity: "City",
    darkMode: "Dark mode",
    lightMode: "Light mode",
    english: "English",
    arabic: "العربية",
    advisory: "This is advisory information, not an official warning.",
  },
};

// Canonical list of the 15 monitored regions. `id` is the exact value sent to
// the API. The dropdown and the status grid are built from THIS list, never from
// API responses, so a region stays selectable even when it has no current data.
// `aliases` only help match API records whose name is spelled differently.
const REGIONS = [
  { id: "St_Catherine", ar: "سانت كاترين", en: "St. Catherine", aliases: ["Saint Catherine", "Saint_Catherine"] },
  { id: "Dahab", ar: "دهب", en: "Dahab" },
  { id: "Nuweiba", ar: "نويبع", en: "Nuweiba" },
  { id: "Taba", ar: "طابا", en: "Taba" },
  { id: "Sharm_El_Sheikh", ar: "شرم الشيخ", en: "Sharm El-Sheikh", aliases: ["Sharm El Sheikh", "Sharm Elsheikh"] },
  { id: "Ras_Gharib", ar: "رأس غارب", en: "Ras Gharib" },
  { id: "Hurghada", ar: "الغردقة", en: "Hurghada" },
  { id: "Safaga", ar: "سفاجا", en: "Safaga" },
  { id: "Quseir", ar: "القصير", en: "Quseir", aliases: ["El Quseir", "Al Quseir"] },
  { id: "Marsa_Alam", ar: "مرسى علم", en: "Marsa Alam" },
  { id: "Ain_Sokhna", ar: "العين السخنة", en: "Ain Sokhna", aliases: ["Ain El Sokhna"] },
  { id: "Suez", ar: "السويس", en: "Suez" },
  { id: "Aswan", ar: "أسوان", en: "Aswan" },
  { id: "Luxor", ar: "الأقصر", en: "Luxor" },
  { id: "Sohag", ar: "سوهاج", en: "Sohag" },
];

const LANGUAGE_KEY = "flood-shield:language";
const THEME_KEY = "flood-shield:theme";

// localStorage can throw (private mode, blocked storage), so every access is
// guarded and the app falls back to its defaults.
function readPreference(key, allowed, fallback) {
  try {
    const value = window.localStorage.getItem(key);
    return allowed.includes(value) ? value : fallback;
  } catch {
    return fallback;
  }
}

function writePreference(key, value) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Storage unavailable: the preference just won't persist.
  }
}

function NavIcon({ name }) {
  const common = {
    width: 18,
    height: 18,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.9,
    strokeLinecap: "round",
    strokeLinejoin: "round",
    className: "nav-icon",
    "aria-hidden": true,
  };
  if (name === "overview") {
    return (
      <svg {...common}>
        <rect x="3" y="3" width="7" height="9" rx="1.5" />
        <rect x="14" y="3" width="7" height="5" rx="1.5" />
        <rect x="14" y="12" width="7" height="9" rx="1.5" />
        <rect x="3" y="16" width="7" height="5" rx="1.5" />
      </svg>
    );
  }
  if (name === "trends") {
    return (
      <svg {...common}>
        <path d="M3 17l6-6 4 4 8-8" />
        <path d="M17 7h4v4" />
      </svg>
    );
  }
  if (name === "cities") {
    return (
      <svg {...common}>
        <path d="M12 2L2 7l10 5 10-5-10-5z" />
        <path d="M2 17l10 5 10-5" />
        <path d="M2 12l10 5 10-5" />
      </svg>
    );
  }
  if (name === "environment") {
    return (
      <svg {...common}>
        <path d="M8 3l4 8 5-5 5 15H2L8 3z" />
      </svg>
    );
  }
  if (name === "warnme") {
    return (
      <svg {...common}>
        <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
        <path d="M13.73 21a2 2 0 0 1-3.46 0" />
      </svg>
    );
  }
  return (
    <svg {...common}>
      <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
    </svg>
  );
}

export default function App() {
  const [language, setLanguage] = useState(() =>
    readPreference(LANGUAGE_KEY, ["ar", "en"], "ar")
  );
  const [theme, setTheme] = useState(() =>
    readPreference(THEME_KEY, ["light", "dark"], "light")
  );

  // Remember the choices across page reloads.
  useEffect(() => {
    writePreference(LANGUAGE_KEY, language);
  }, [language]);
  useEffect(() => {
    writePreference(THEME_KEY, theme);
  }, [theme]);
  const [screen, setScreen] = useState("overview");
  const [city, setCity] = useState("Hurghada");
  const [sidebarOpen, setSidebarOpen] = useState(true);

  const text = labels[language];
  const isArabic = language === "ar";
  const isAssistant = screen === "assistant";

  const monitoringNav = [
    { id: "overview", label: text.navOverview },
    { id: "trends", label: text.navTrends },
    { id: "cities", label: text.navCities },
    { id: "environment", label: text.navEnvironment },
    { id: "warnme", label: text.navWarnMe },
  ];

  return (
    <div
      className={`app theme-${theme}${sidebarOpen ? "" : " sidebar-collapsed"}`}
      lang={language}
      dir={isArabic ? "rtl" : "ltr"}
    >
      <aside className="sidebar" aria-hidden={!sidebarOpen}>
        <div className="brand">
          <span className="brand-icon">
            <img src="/logo.png" alt={text.brand} className="brand-logo" />
          </span>
          <div>
            <strong>{text.brand}</strong>
            <small>{text.subtitle}</small>
          </div>
        </div>

        <div className="nav-section">
          <span className="nav-section-title">{text.navMonitoring}</span>
          <nav className="navigation" aria-label={text.navMonitoring}>
            {monitoringNav.map((item) => (
              <button
                key={item.id}
                type="button"
                className={screen === item.id ? "nav-item active" : "nav-item"}
                onClick={() => setScreen(item.id)}
              >
                <NavIcon name={item.id} />
                <span>{item.label}</span>
              </button>
            ))}
          </nav>
        </div>

        <div className="nav-section">
          <span className="nav-section-title">{text.navAi}</span>
          <nav className="navigation" aria-label={text.navAi}>
            <button
              type="button"
              className={screen === "assistant" ? "nav-item active" : "nav-item"}
              onClick={() => setScreen("assistant")}
            >
              <NavIcon name="assistant" />
              <span>{text.assistant}</span>
            </button>
          </nav>
        </div>

        <div className="sidebar-footer">
          <div className="system-status">
            <span className="status-dot" />
            <span>{text.systemReady}</span>
          </div>
          <p className="disclaimer">{text.advisory}</p>
        </div>
      </aside>

      <div className="page">
        <header className="topbar">
          <div className="topbar-title-group">
            <button
              type="button"
              className="sidebar-toggle"
              onClick={() => setSidebarOpen((open) => !open)}
              aria-label={sidebarOpen ? (isArabic ? "إخفاء القائمة الجانبية" : "Hide sidebar") : (isArabic ? "إظهار القائمة الجانبية" : "Show sidebar")}
              title={sidebarOpen ? (isArabic ? "إخفاء القائمة" : "Hide sidebar") : (isArabic ? "إظهار القائمة" : "Show sidebar")}
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="3" y="3" width="18" height="18" rx="2" />
                <path d="M9 3v18" />
              </svg>
            </button>
            <div>
              <p className="eyebrow">{text.brand}</p>
              <h1>{text.titleByScreen[screen] ?? text.titleByScreen.overview}</h1>
            </div>
          </div>

          <div className="toolbar">
            {!isAssistant && (
              <label className="city-picker">
                <span>{text.chooseCity}</span>
                <select value={city} onChange={(event) => setCity(event.target.value)}>
                  {REGIONS.map((region) => (
                    <option key={region.id} value={region.id}>
                      {region[language]}
                    </option>
                  ))}
                </select>
              </label>
            )}

            <button
              className="toolbar-button"
              onClick={() =>
                setTheme((current) => (current === "light" ? "dark" : "light"))
              }
            >
              {theme === "light" ? text.darkMode : text.lightMode}
            </button>

            <button
              className="toolbar-button"
              onClick={() => setLanguage(isArabic ? "en" : "ar")}
            >
              {isArabic ? text.english : text.arabic}
            </button>
          </div>
        </header>

        {screen === "warnme" ? (
          <main className="dashboard-view">
            <WarnMePanel city={city} language={language} />
          </main>
        ) : !isAssistant ? (
          <main className="dashboard-view">
            <AnalysisPanel
              activeSection={screen}
              city={city}
              onSelectCity={setCity}
              lang={language}
              regions={REGIONS}
              hero={<AlertBanner city={city} lang={language} regions={REGIONS} />}
            />
          </main>
        ) : (
          <ChatbotPanel lang={language} />
        )}
      </div>
    </div>
  );
}