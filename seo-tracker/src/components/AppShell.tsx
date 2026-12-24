"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Activity,
  Building2,
  LayoutDashboard,
  Lightbulb,
  LogOut,
  Menu,
  Search,
  Settings,
  X,
} from "lucide-react";
import { useState } from "react";
import type { ProviderId } from "@/lib/serp/types";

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
  const [mobileOpen, setMobileOpen] = useState(false);

  const navItems = [
    { href: "/", label: "Overview", icon: LayoutDashboard },
    { href: "/lookup", label: "Quick Lookup", icon: Search },
    { href: "/research", label: "Keyword Research", icon: Lightbulb },
    { href: "/settings", label: "Settings", icon: Settings },
  ];

  const providerDotColor =
    activeProvider === "demo"
      ? "bg-[#E5B449]"
      : "bg-[#3FB950]";

  async function handleLogout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/login");
    router.refresh();
  }

  const sidebarContent = (
    <div className="flex flex-col h-full">
      <div className="px-4 h-14 flex items-center justify-between border-b border-[var(--hairline)]">
        <Link href="/" className="flex items-center gap-2.5 group">
          <span className="w-7 h-7 rounded-lg bg-[var(--accent-soft)] border border-[rgba(91,149,255,0.3)] flex items-center justify-center text-[var(--accent)]">
            <Activity className="w-4 h-4" />
          </span>
          <div className="leading-tight">
            <div className="text-[14px] font-semibold tracking-tight text-[var(--text-primary)]">
              RankPulse
            </div>
            <div className="text-[11px] text-[var(--text-tertiary)]">
              Google Organic &amp; Maps
            </div>
          </div>
        </Link>
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          className="lg:hidden p-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          aria-label="Close navigation"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <nav className="p-3 space-y-1">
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
              className={`flex items-center gap-2.5 px-3 py-2 rounded-lg text-[13.5px] font-medium transition-colors ${
                active
                  ? "bg-[var(--surface-2)] text-[var(--text-primary)] border border-[var(--hairline-strong)]"
                  : "text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-1)] border border-transparent"
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              {item.label}
            </Link>
          );
        })}
      </nav>

      <div className="px-4 pt-3 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-tertiary)]">
        Tracked Businesses ({businesses.length})
      </div>

      <div className="flex-1 overflow-y-auto px-3 pb-4 space-y-0.5">
        {businesses.length === 0 ? (
          <div className="px-3 py-2 text-xs text-[var(--text-tertiary)]">
            No businesses tracked yet.
          </div>
        ) : (
          businesses.map((biz) => {
            const href = `/businesses/${biz.id}`;
            const active = pathname === href;
            return (
              <Link
                key={biz.id}
                href={href}
                onClick={() => setMobileOpen(false)}
                className={`flex items-center gap-2.5 px-3 py-2 rounded-lg text-[13px] transition-colors ${
                  active
                    ? "bg-[var(--accent-soft)] text-[var(--accent-ink)] border border-[rgba(91,149,255,0.28)]"
                    : "text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-1)] border border-transparent"
                }`}
              >
                <Building2 className="w-3.5 h-3.5 shrink-0 opacity-75" />
                <span className="truncate">{biz.name}</span>
              </Link>
            );
          })
        )}
      </div>

      <div className="p-3 border-t border-[var(--hairline)] space-y-2">
        <Link
          href="/settings"
          onClick={() => setMobileOpen(false)}
          className="flex items-center justify-between px-3 py-2 rounded-lg bg-[var(--surface-1)] border border-[var(--hairline)] hover:border-[var(--hairline-strong)] transition-colors"
        >
          <span className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
            <span className={`w-2 h-2 rounded-full ${providerDotColor}`} />
            SERP Source
          </span>
          <span className="text-xs font-medium text-[var(--text-primary)]">
            {providerLabel}
          </span>
        </Link>

        {authEnabled && (
          <button
            type="button"
            onClick={handleLogout}
            className="w-full flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-1)] transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign out
          </button>
        )}
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-[var(--bg)] text-[var(--text-primary)]">
      {/* Desktop sidebar */}
      <aside className="hidden lg:block w-[248px] shrink-0 bg-[var(--sidebar-bg)] border-r border-[var(--hairline)] sticky top-0 h-screen">
        {sidebarContent}
      </aside>

      {/* Mobile drawer */}
      {mobileOpen && (
        <div className="lg:hidden fixed inset-0 z-50 flex">
          <div
            className="fixed inset-0 bg-black/75"
            onClick={() => setMobileOpen(false)}
          />
          <aside className="relative z-10 w-[264px] bg-[var(--sidebar-bg)] border-r border-[var(--hairline)] h-full">
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main area */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="lg:hidden h-14 px-4 border-b border-[var(--hairline)] bg-[var(--sidebar-bg)] flex items-center justify-between">
          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            className="p-1.5 -ml-1.5 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            aria-label="Open navigation"
          >
            <Menu className="w-5 h-5" />
          </button>
          <span className="text-sm font-semibold">RankPulse</span>
          <span className="text-[11px] px-2 py-0.5 rounded-full bg-[var(--surface-2)] text-[var(--text-secondary)] border border-[var(--hairline)]">
            {providerLabel}
          </span>
        </header>

        <main className="flex-1 w-full max-w-[1320px] mx-auto px-4 sm:px-6 lg:px-8 py-6 lg:py-8">
          {children}
        </main>
      </div>
    </div>
  );
}
