import { Lock } from "lucide-react";

interface PaymentTrustBadgesProps {
  businessName: string;
  expiryLabel: string;
}

/**
 * Payment method trust badges shown directly beneath the voucher checkout Pay button.
 * Crisp white card tiles with subtle neutral borders keep official marks legible on both
 * light sites (e.g. Optimal Health plaster #F2F3ED) and dark-themed client sites.
 */
export function PaymentTrustBadges({ businessName, expiryLabel }: PaymentTrustBadgesProps) {
  return (
    <div className="vb__trust">
      <ul className="vb__badges" aria-label="Accepted payment methods">
        <li className="vb__badge" title="Visa">
          <svg width="38" height="14" viewBox="0 0 48 16" fill="none" role="img" aria-label="Visa">
            <path
              d="M19.55 1.18L16.32 14.82H12.44L15.67 1.18H19.55ZM34.18 10.01L36.22 4.38L37.4 10.01H34.18ZM38.52 14.82H42.1L38.98 1.18H35.68C34.94 1.18 34.31 1.61 34.03 2.27L28.76 14.82H32.83L33.64 12.58H38.62L39.09 14.82H38.52ZM28.43 10.36C28.45 6.76 23.45 6.56 23.48 4.95C23.49 4.46 23.96 3.94 24.99 3.81C25.5 3.74 26.91 3.69 28.51 4.43L29.14 1.5C28.28 1.19 27.18 0.88 25.8 0.88C22.27 0.88 19.79 2.75 19.77 5.44C19.75 7.42 21.54 8.53 22.89 9.19C24.28 9.86 24.75 10.3 24.74 10.9C24.73 11.83 23.62 12.24 22.59 12.26C20.78 12.29 19.73 11.77 18.89 11.38L18.24 14.41C19.09 14.8 20.66 15.14 22.29 15.16C26.04 15.16 28.42 13.31 28.43 10.36ZM12.39 1.18L6.11 14.82H2.01L5.11 3.78C4.88 2.86 4.67 2.52 3.95 2.13C2.77 1.49 0.83 0.9 0 0.72L0.14 0.18H6.74C7.58 0.18 8.33 0.74 8.52 1.71L10.16 10.42L14.2 1.18H12.39Z"
              fill="#1A1F71"
            />
          </svg>
        </li>

        <li className="vb__badge" title="Mastercard">
          <svg width="30" height="18" viewBox="0 0 36 22" fill="none" role="img" aria-label="Mastercard">
            <circle cx="13.5" cy="11" r="7.5" fill="#EB001B" />
            <circle cx="22.5" cy="11" r="7.5" fill="#F79E1B" />
            <path d="M18 5A7.5 7.5 0 0 1 18 17A7.5 7.5 0 0 1 18 5Z" fill="#FF5F00" />
          </svg>
        </li>

        <li className="vb__badge" title="Apple Pay">
          <svg width="46" height="18" viewBox="0 0 54 20" fill="none" role="img" aria-label="Apple Pay">
            <path
              d="M11.62 5.46C12.23 4.72 12.64 3.71 12.53 2.68C11.65 2.72 10.58 3.27 9.95 4.01C9.39 4.66 8.9 5.7 9.03 6.7C10.01 6.78 11.01 6.2 11.62 5.46ZM12.51 6.89C11.07 6.81 9.85 7.71 9.17 7.71C8.48 7.71 7.45 6.94 6.32 6.96C4.86 6.98 3.51 7.81 2.76 9.12C1.24 11.75 2.37 15.65 3.85 17.79C4.57 18.84 5.43 20.01 6.56 19.97C7.64 19.93 8.07 19.27 9.38 19.27C10.69 19.27 11.08 19.97 12.22 19.95C13.4 19.93 14.15 18.88 14.87 17.83C15.7 16.62 16.04 15.44 16.06 15.38C16.03 15.37 13.78 14.5 13.76 11.91C13.74 9.74 15.53 8.7 15.61 8.65C14.59 7.16 13.02 6.92 12.51 6.89Z"
              transform="translate(1,-1) scale(0.86)"
              fill="#111111"
            />
            <text
              x="19.5"
              y="14.6"
              fill="#111111"
              fontFamily="-apple-system, BlinkMacSystemFont, 'Helvetica Neue', Arial, sans-serif"
              fontSize="12.5"
              fontWeight="600"
              letterSpacing="-0.02em"
            >
              Pay
            </text>
          </svg>
        </li>

        <li className="vb__badge" title="Google Pay">
          <svg width="46" height="18" viewBox="0 0 56 20" fill="none" role="img" aria-label="Google Pay">
            <g transform="translate(3,3) scale(0.58)">
              <path
                d="M23.76 12.27C23.76 11.42 23.69 10.6 23.55 9.82H12.24V14.46H18.7C18.42 15.96 17.57 17.23 16.3 18.08V21.09H20.19C22.46 19 23.76 15.92 23.76 12.27Z"
                fill="#4285F4"
              />
              <path
                d="M12.24 24C15.48 24 18.2 22.92 20.19 21.09L16.3 18.08C15.22 18.8 13.85 19.23 12.24 19.23C9.12 19.23 6.47 17.12 5.52 14.28H1.5V17.39C3.48 21.32 7.55 24 12.24 24Z"
                fill="#34A853"
              />
              <path
                d="M5.52 14.28C5.28 13.56 5.14 12.8 5.14 12C5.14 11.2 5.28 10.44 5.52 9.72V6.61H1.5C0.69 8.23 0.24 10.06 0.24 12C0.24 13.94 0.69 15.77 1.5 17.39L5.52 14.28Z"
                fill="#FBBC05"
              />
              <path
                d="M12.24 4.77C14 4.77 15.58 5.38 16.83 6.57L20.28 3.12C18.19 1.18 15.48 0 12.24 0C7.55 0 3.48 2.68 1.5 6.61L5.52 9.72C6.47 6.88 9.12 4.77 12.24 4.77Z"
                fill="#EA4335"
              />
            </g>
            <text
              x="21.5"
              y="14.5"
              fill="#3C4043"
              fontFamily="-apple-system, BlinkMacSystemFont, 'Helvetica Neue', Arial, sans-serif"
              fontSize="12.2"
              fontWeight="500"
              letterSpacing="-0.01em"
            >
              Pay
            </text>
          </svg>
        </li>

        <li className="vb__badge vb__badge--stripe" title="Powered by Stripe">
          <svg width="46" height="16" viewBox="0 0 54 18" fill="none" role="img" aria-label="Stripe">
            <text
              x="27"
              y="13.5"
              textAnchor="middle"
              fill="#635BFF"
              fontFamily="-apple-system, BlinkMacSystemFont, 'Helvetica Neue', Arial, sans-serif"
              fontSize="14.5"
              fontWeight="800"
              letterSpacing="-0.04em"
            >
              stripe
            </text>
          </svg>
        </li>
      </ul>

      <p className="vb__hint vb__secure">
        <Lock size={13} aria-hidden className="vb__lock" />
        <span>
          Paid securely with Stripe to {businessName}. {expiryLabel}.
        </span>
      </p>
    </div>
  );
}
