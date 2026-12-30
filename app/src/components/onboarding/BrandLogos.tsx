"use client";

import type { IntegrationId } from "@/lib/onboarding/connections";

/** Crisp, full-color vector brand marks for the Macro-style Connections grid. */
export function BrandLogo({ id, size = 34 }: { id: IntegrationId; size?: number }) {
  switch (id) {
    case "gmail":
      return (
        <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden>
          <path
            d="M4.5 9.2v14.1c0 1.21.99 2.2 2.2 2.2h2.8V15.3l6.5 4.85 6.5-4.85v10.2h2.8c1.21 0 2.2-.99 2.2-2.2V9.2c0-2.18-2.49-3.42-4.23-2.11L16 12.55 8.73 7.09C6.99 5.78 4.5 7.02 4.5 9.2Z"
            fill="#EA4335"
          />
          <path d="M4.5 11.4v11.9c0 1.21.99 2.2 2.2 2.2h2.8V15.3l-5-3.9Z" fill="#4285F4" />
          <path d="M27.5 11.4v11.9c0 1.21-.99 2.2-2.2 2.2h-2.8V15.3l5-3.9Z" fill="#34A853" />
          <path
            d="M22.5 15.3V7.67l.77-.58c1.74-1.31 4.23-.07 4.23 2.11v2.2l-5 3.9Z"
            fill="#FBBC04"
          />
          <path
            d="M9.5 15.3V7.67l-.77-.58C6.99 5.78 4.5 7.02 4.5 9.2v2.2l5 3.9Z"
            fill="#C5221F"
          />
        </svg>
      );

    case "google_business":
      return (
        <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden>
          <path
            d="M27.52 16.27c0-.89-.08-1.74-.23-2.56H16v4.85h6.46a5.52 5.52 0 0 1-2.39 3.63v3.02h3.88c2.27-2.09 3.57-5.17 3.57-8.94Z"
            fill="#4285F4"
          />
          <path
            d="M16 28c3.24 0 5.96-1.07 7.95-2.91l-3.88-3.02c-1.07.72-2.45 1.15-4.07 1.15-3.13 0-5.78-2.11-6.73-4.96H5.26v3.12A12 12 0 0 0 16 28Z"
            fill="#34A853"
          />
          <path
            d="M9.27 18.26A7.2 7.2 0 0 1 8.89 16c0-.79.14-1.55.38-2.26v-3.12H5.26A12 12 0 0 0 4 16c0 1.94.46 3.77 1.26 5.38l4.01-3.12Z"
            fill="#FBBC05"
          />
          <path
            d="M16 8.78c1.76 0 3.34.61 4.59 1.8l3.44-3.44C21.95 5.21 19.24 4 16 4A12 12 0 0 0 5.26 10.62l4.01 3.12c.95-2.85 3.6-4.96 6.73-4.96Z"
            fill="#EA4335"
          />
        </svg>
      );

    case "facebook":
      return (
        <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden>
          <defs>
            <linearGradient id="meta-grad" x1="3" y1="8" x2="29" y2="24" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#0866FF" />
              <stop offset="55%" stopColor="#7C3AED" />
              <stop offset="100%" stopColor="#EC4899" />
            </linearGradient>
          </defs>
          <path
            d="M6.8 22.8c-1.9 0-3.3-1.6-3.3-4.2 0-3.9 2.7-9.4 6.1-9.4 2.3 0 3.9 1.9 6.4 5.9 2.5-4 4.1-5.9 6.4-5.9 3.4 0 6.1 5.5 6.1 9.4 0 2.6-1.4 4.2-3.3 4.2-2.1 0-3.7-1.7-6.3-6l-2.9-4.7-2.9 4.7c-2.6 4.3-4.2 6-6.3 6Zm2.7-10.4c-1.5 0-3 3.4-3 6 0 1 .4 1.5 1 1.5 1 0 2-1.2 4-4.5l1.3-2.1c-1.3-1.8-2.2-.9-3.3-.9Zm13 0c-1.1 0-2-.9-3.3.9l1.3 2.1c2 3.3 3 4.5 4 4.5.6 0 1-.5 1-1.5 0-2.6-1.5-6-3-6Z"
            fill="url(#meta-grad)"
          />
        </svg>
      );

    case "stripe":
      return (
        <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden>
          <rect x="3" y="3" width="26" height="26" rx="7" fill="#635BFF" />
          <path
            d="M15.32 13.14c0-.76.62-1.06 1.66-1.06 1.49 0 3.36.45 4.85 1.25V8.74c-1.62-.64-3.22-.9-4.85-.9-3.97 0-6.6 2.07-6.6 5.54 0 5.4 7.43 4.54 7.43 6.87 0 .9-.78 1.19-1.88 1.19-1.62 0-3.7-.67-5.34-1.56v4.65c1.82.78 3.66 1.11 5.34 1.11 4.06 0 6.86-2.01 6.86-5.52-.01-5.83-7.47-4.8-7.47-6.98Z"
            fill="#FFFFFF"
          />
        </svg>
      );

    case "gocardless":
      return (
        <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden>
          <circle cx="16" cy="16" r="13" fill="#F1F252" />
          <path
            d="M16.2 14.9h6.4v1.7c0 3.9-2.7 6.8-6.7 6.8-4.1 0-7.1-3-7.1-7.4s3-7.4 7.2-7.4c2.6 0 4.6 1 5.9 2.7l-2.3 1.8c-.8-1-2-1.6-3.6-1.6-2.5 0-4.2 1.8-4.2 4.5s1.7 4.5 4.2 4.5c2 0 3.4-1.1 3.7-2.8h-3.5v-2.8Z"
            fill="#0F1115"
          />
        </svg>
      );

    case "whatsapp":
      return (
        <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden>
          <path
            d="M16 4C9.37 4 4 9.26 4 15.74c0 2.33.7 4.5 1.9 6.32L4.4 28l6.14-1.48a12.1 12.1 0 0 0 5.46 1.3c6.63 0 12-5.26 12-11.74S22.63 4 16 4Z"
            fill="#25D366"
          />
          <path
            d="M21.93 19.37c-.26.73-1.52 1.4-2.1 1.49-.54.08-1.24.11-2-.13a18.2 18.2 0 0 1-1.81-.67c-3.19-1.37-5.27-4.58-5.43-4.79-.16-.21-1.3-1.73-1.3-3.3 0-1.57.82-2.34 1.11-2.66.29-.32.64-.4.85-.4h.61c.2 0 .46-.07.72.55.26.63.9 2.18.98 2.34.08.16.13.34.03.55-.11.21-.16.34-.32.53-.16.18-.34.41-.48.55-.16.16-.32.33-.14.65.18.32.82 1.36 1.77 2.2 1.22 1.09 2.24 1.43 2.56 1.59.32.16.5.13.69-.08.18-.21.79-.92 1-1.24.21-.32.42-.26.72-.16.29.11 1.86.88 2.18 1.04.32.16.53.24.61.37.08.13.08.77-.18 1.5Z"
            fill="#FFFFFF"
          />
        </svg>
      );

    case "inbody":
      return (
        <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden>
          <rect x="3" y="3" width="26" height="26" rx="7" fill="#E11D48" />
          <path
            d="M7.5 17h4.2l2.2-5.5 3.4 9.5 2.4-4h4.8"
            stroke="#FFFFFF"
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );

    case "email_domain":
      return (
        <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden>
          <rect x="3" y="3" width="26" height="26" rx="7" fill="#0EA5E9" />
          <rect x="8" y="10.5" width="16" height="11" rx="2" stroke="#FFFFFF" strokeWidth="2" />
          <path d="M9 11.5 16 17l7-5.5" stroke="#FFFFFF" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );

    case "voice":
      return (
        <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden>
          <rect x="3" y="3" width="26" height="26" rx="7" fill="#10B981" />
          <path
            d="M9.5 14.5v3M13 11.5v9M16.5 9v14M20 12v8M23.5 14.5v3"
            stroke="#FFFFFF"
            strokeWidth="2.3"
            strokeLinecap="round"
          />
        </svg>
      );
  }
}
