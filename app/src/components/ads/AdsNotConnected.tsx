import Link from "next/link";
import "./adsHub.css";

/** Macro-clean centered prompt when Meta / ad account is not yet connected. */
export function AdsNotConnected({ hasPage, hasAdAccount }: { hasPage: boolean; hasAdAccount: boolean }) {
  const message = !hasPage
    ? "Connect your Facebook Page and ad account to view performance and launch ads."
    : !hasAdAccount
      ? "Choose the ad account this business advertises from in Facebook settings."
      : "Reconnect Facebook to manage ads on your ad account.";

  return (
    <div className="ads-shell">
      <header className="ads-topbar">
        <div className="ads-topbar-left">
          <h1 className="ads-topbar-title">Ads</h1>
        </div>
      </header>
      <div className="ads-empty">
        <div className="ads-empty-inner">
          <svg
            className="ads-empty-graphic"
            viewBox="0 0 200 148"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
            aria-hidden="true"
          >
            <path
              d="M80 54 Q86 51 92 54 L168 92 Q174 95 168 98 L120 122 Q114 125 108 122 L32 84 Q26 81 32 78 Z"
              stroke="currentColor"
              strokeOpacity="0.22"
              strokeWidth="1.2"
              strokeDasharray="3.5 3.5"
              strokeLinejoin="round"
            />
            <path
              d="M72 30 L122 55 L122 97 L72 72 Z"
              fill="var(--bg)"
              stroke="currentColor"
              strokeOpacity="0.45"
              strokeWidth="1.2"
              strokeLinejoin="round"
            />
            <path
              d="M84 36 L134 61 L134 103 L84 78 Z"
              fill="var(--bg)"
              stroke="currentColor"
              strokeOpacity="0.64"
              strokeWidth="1.3"
              strokeLinejoin="round"
            />
            <path
              d="M91 46 L127 64 L127 83 L91 65 Z"
              fill="color-mix(in srgb, var(--text-primary) 4%, var(--bg))"
              stroke="currentColor"
              strokeOpacity="0.34"
              strokeWidth="1.1"
              strokeLinejoin="round"
            />
            <path
              d="M96 63 L105 63 L112 69 L122 65"
              stroke="currentColor"
              strokeOpacity="0.65"
              strokeWidth="1.25"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          <h2 className="ads-empty-title">Connect your ad account</h2>
          <p className="ads-empty-sub">{message}</p>
          <Link href="/settings/integrations/facebook" className="ads-pill-cta">
            Open Facebook settings
          </Link>
        </div>
      </div>
    </div>
  );
}
