"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Building2,
  LayoutDashboard,
  Lightbulb,
  LogOut,
  Menu,
  Moon,
  Search,
  Settings,
  Sun,
  X,
} from "lucide-react";
import { useState } from "react";
import type { ProviderId } from "@/lib/serp/types";
import { useTheme } from "./ThemeProvider";
import { WalsheLogo } from "./WalsheLogo";

export interface NavBusinessItem {
  id: number;
  name: string;
  domain: string;
}

interface AppShellProps {
  children: React.ReactNode;
  businesses: NavBusinessItem[];
  activeProvider: ProviderId;
  providerLabel: string;
  authEnabled: boolean;
}

export function AppShell({
  children,
  businesses,
  activeProvider,
  providerLabel,
  authEnabled,
}: AppShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const { theme, toggleTheme } = useTheme();
  const [mobileOpen, setMobileOpen] = useState(false);

  const navItems = [
    { idx: "01", href: "/", label: "Overview", icon: LayoutDashboard },
    { idx: "02", href: "/lookup", label: "Quick Lookup", icon: Search },
    { idx: "03", href: "/research", label: "Keyword Research", icon: Lightbulb },
    { idx: "04", href: "/settings", label: "Settings", icon: Settings },
  ];

  async function handleLogout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/login");
    router.refresh();
  }

  const sidebarContent = (
    <div className="flex flex-col h-full bg-[var(--sidebar-bg)]">
      {/* Brand Header — Official Walshe & Co. Horizontal Vector Lockup */}
      <div className="px-5 py-5 border-b-2 border-[var(--rule-hard)] flex items-center justify-between gap-2">
        <Link href="/" className="block" onClick={() => setMobileOpen(false)}>
          <WalsheLogo variant="lockup" className="h-[22px] w-auto" />
          <div className="spec-label mt-2 flex items-center gap-2">
            <span className="signal-square" />
            <span>Search Authority</span>
          </div>
        </Link>
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          className="lg:hidden btn-icon border border-[var(--hairline)] text-[var(--text-primary)]"
          aria-label="Close navigation"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Primary Section Navigation */}
      <div className="px-5 pt-4 pb-2 spec-label">System Index</div>
      <nav className="border-b border-[var(--hairline)] pb-2">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active =
            item.href === "/"
              ? pathname === "/"
              : pathname.startsWith(item.href);
          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={() => setMobileOpen(false)}
              className={`flex items-center justify-between px-5 py-2.5 text-[13.5px] font-medium transition-colors border-l-[3px] ${
                active
                  ? "border-l-[var(--accent)] bg-[var(--surface-2)] text-[var(--text-primary)] font-semibold"
                  : "border-l-transparent text-[var(--text-secondary)] hover:bg-[var(--surface-2)]/60 hover:text-[var(--text-primary)]"
              }`}
            >
              <span className="flex items-center gap-2.5">
                <Icon className="w-4 h-4 shrink-0" strokeWidth={1.75} />
                {item.label}
              </span>
              <span className="font-mono text-[11px] tabular-nums text-[var(--text-tertiary)]">
                {item.idx}
              </span>
            </Link>
          );
        })}
      </nav>

      {/* Tracked Businesses Ledger */}
      <div className="px-5 pt-4 pb-2 flex items-center justify-between">
        <span className="spec-label">Tracked Entities</span>
        <span className="font-mono text-[11px] tabular-nums text-[var(--text-tertiary)]">
          {String(businesses.length).padStart(2, "0")}
        </span>
      </div>

      <div className="flex-1 overflow-y-auto pb-4">
        {businesses.length === 0 ? (
          <div className="px-5 py-2 text-xs text-[var(--text-tertiary)]">
            No tracked businesses.
          </div>
        ) : (
          businesses.map((biz, i) => {
            const href = `/businesses/${biz.id}`;
            const active = pathname === href;
            return (
              <Link
                key={biz.id}
                href={href}
                onClick={() => setMobileOpen(false)}
                className={`flex items-center justify-between gap-2 px-5 py-2.5 text-[13px] transition-colors border-l-[3px] ${
                  active
                    ? "border-l-[var(--accent)] bg-[var(--ink-fill)] text-[var(--ink-on-fill)] font-semibold"
                    : "border-l-transparent text-[var(--text-secondary)] hover:bg-[var(--surface-2)] hover:text-[var(--text-primary)]"
                }`}
              >
                <span className="flex items-center gap-2 min-w-0">
                  <Building2 className="w-3.5 h-3.5 shrink-0 opacity-75" strokeWidth={1.75} />
                  <span className="truncate">{biz.name}</span>
                </span>
                <span
                  className={`font-mono text-[10px] tabular-nums shrink-0 ${
                    active ? "opacity-75" : "text-[var(--text-tertiary)]"
                  }`}
                >
                  {String(i + 1).padStart(2, "0")}
                </span>
              </Link>
            );
          })
        )}
      </div>

      {/* Footer Telemetry & Polarity Switch */}
      <div className="border-t-2 border-[var(--rule-hard)] p-4 space-y-2.5">
        <Link
          href="/settings"
          onClick={() => setMobileOpen(false)}
          className="flex items-center justify-between px-3 py-2 border border-[var(--hairline-strong)] bg-[var(--surface-2)] hover:bg-[var(--surface-3)] transition-colors"
        >
          <span className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-wider text-[var(--text-secondary)]">
            <span
              className="w-2 h-2 inline-block"
              style={{
                background:
                  activeProvider === "demo"
                    ? "var(--warning)"
                    : "var(--success)",
              }}
            />
            Feed
          </span>
          <span className="font-mono text-[11px] font-medium uppercase tracking-wider text-[var(--text-primary)]">
            {providerLabel}
          </span>
        </Link>

        <button
          type="button"
          onClick={toggleTheme}
          className="w-full flex items-center justify-between px-3 py-2 border border-[var(--hairline)] bg-[var(--surface-1)] hover:border-[var(--hairline-strong)] transition-colors font-mono text-[11px] uppercase tracking-wider text-[var(--text-primary)]"
        >
          <span className="flex items-center gap-2">
            {theme === "dark" ? (
              <Sun className="w-3.5 h-3.5" strokeWidth={1.75} />
            ) : (
              <Moon className="w-3.5 h-3.5" strokeWidth={1.75} />
            )}
            Polarity
          </span>
          <span className="text-[var(--text-tertiary)]">
            {theme === "dark" ? "Obsidian" : "Archival"}
          </span>
        </button>

        {authEnabled && (
          <button
            type="button"
            onClick={handleLogout}
            className="w-full flex items-center justify-between px-3 py-2 border border-[var(--hairline)] hover:border-[var(--danger)] hover:text-[var(--danger)] transition-colors font-mono text-[11px] uppercase tracking-wider text-[var(--text-secondary)]"
          >
            <span className="flex items-center gap-2">
              <LogOut className="w-3.5 h-3.5" strokeWidth={1.75} />
              Sign Out
            </span>
          </button>
        )}
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-[var(--bg)] text-[var(--text-primary)]">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-[264px] shrink-0 border-r-2 border-[var(--rule-hard)] sticky top-0 h-screen">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="lg:hidden fixed inset-0 z-50 flex">
          <div
            className="fixed inset-0 bg-black/70"
            onClick={() => setMobileOpen(false)}
          />
          <aside className="relative z-10 w-[280px] border-r-2 border-[var(--rule-hard)] h-full">
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main Column */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Institutional Telemetry Top Bar */}
        <header className="h-12 px-4 sm:px-6 lg:px-8 border-b border-[var(--hairline)] bg-[var(--surface-1)] flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-1.5 -ml-1.5 border border-[var(--hairline)] text-[var(--text-primary)]"
              aria-label="Open navigation"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="lg:hidden">
              <WalsheLogo variant="lockup" className="h-4 w-auto" />
            </div>
            <div className="hidden lg:flex items-center gap-2.5 font-mono text-[11px] uppercase tracking-[0.08em] text-[var(--text-tertiary)]">
              <span className="signal-square" />
              <span className="text-[var(--text-primary)] font-medium">
                WALSHE &amp; CO.
              </span>
              <span>/</span>
              <span>GOOGLE ORGANIC · LOCAL PACK · MAPS</span>
            </div>
          </div>

          <div className="flex items-center gap-3 font-mono text-[11px] uppercase tracking-[0.08em]">
            <span className="hidden sm:inline-flex items-center gap-2 text-[var(--text-secondary)]">
              <span
                className="w-2 h-2 inline-block"
                style={{
                  background:
                    activeProvider === "demo"
                      ? "var(--warning)"
                      : "var(--success)",
                }}
              />
              {providerLabel}
            </span>
            <button
              type="button"
              onClick={toggleTheme}
              className="px-2.5 py-1 border border-[var(--hairline-strong)] bg-[var(--surface-2)] hover:bg-[var(--ink-fill)] hover:text-[var(--ink-on-fill)] transition-colors"
            >
              {theme === "dark" ? "LIGHT" : "DARK"}
            </button>
          </div>
        </header>

        <main className="flex-1 w-full max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-8 py-7 lg:py-9">
          {children}
        </main>
      </div>
    </div>
  );
}
