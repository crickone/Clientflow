"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { AlertCircle, ArrowRight, Check, ExternalLink, Plus, Search, X } from "lucide-react";
import { toast } from "sonner";

import type { IntegrationTile } from "@/lib/onboarding/connections";
import { BrandLogo } from "./BrandLogos";

interface ConnectionsGridProps {
  tiles: IntegrationTile[];
  /** Visual variant: "stage" for full-screen /onboarding, "settings" for embedded Settings hub. */
  variant?: "stage" | "settings";
  showSearch?: boolean;
}

/**
 * Macro-style visual integration tile grid.
 *
 * Unconnected OAuth tiles launch 1-click sign-in and bounce straight back here
 * with a glowing green border + checkmark badge. Multi-option OAuth providers
 * (Stripe, GoCardless), manual configs (WhatsApp, InBody), and already-connected
 * tiles open a crisp obsidian action modal right over the grid.
 */
export function ConnectionsGrid({
  tiles,
  variant = "stage",
  showSearch = true,
}: ConnectionsGridProps) {
  const [query, setQuery] = useState("");
  const [activeTile, setActiveTile] = useState<IntegrationTile | null>(null);
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();

  // Toast once when returning from OAuth with ?connected=<tool> or ?oauth_error=<msg>,
  // then clean the URL query params while preserving ?step=tools if present.
  useEffect(() => {
    const connectedId = searchParams.get("connected");
    const oauthError = searchParams.get("oauth_error");
    if (!connectedId && !oauthError) return;

    if (connectedId) {
      const matched = tiles.find((t) => t.id === connectedId);
      toast.success(matched ? `${matched.name} connected` : "Integration connected");
    } else if (oauthError) {
      toast.error(oauthError);
    }

    const next = new URLSearchParams(searchParams.toString());
    next.delete("connected");
    next.delete("oauth_error");
    next.delete("oauth_tool");
    const qs = next.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }, [searchParams, tiles, router, pathname]);

  // Close modal on Escape
  useEffect(() => {
    if (!activeTile) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setActiveTile(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [activeTile]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return tiles;
    return tiles.filter(
      (t) =>
        t.name.toLowerCase().includes(q) ||
        t.category.toLowerCase().includes(q) ||
        t.description.toLowerCase().includes(q),
    );
  }, [tiles, query]);

  function handleTileClick(tile: IntegrationTile) {
    if (tile.state === "connected" || tile.state === "needs_attention") {
      setActiveTile(tile);
      return;
    }
    if (!tile.configured) {
      toast.error(`${tile.name} is not enabled on this platform yet.`);
      return;
    }
    if (tile.connect.kind === "oauth") {
      window.location.href = tile.connect.href;
      return;
    }
    setActiveTile(tile);
  }

  return (
    <div className={`cg cg--${variant}`}>
      {showSearch && (
        <div className="cg-search-wrap">
          <Search size={15} className="cg-search-icon" aria-hidden />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search integrations"
            aria-label="Search integrations"
            className="cg-search"
          />
          {query && (
            <button
              type="button"
              className="cg-search-clear"
              onClick={() => setQuery("")}
              aria-label="Clear search"
            >
              <X size={13} />
            </button>
          )}
        </div>
      )}

      {filtered.length === 0 ? (
        <div className="cg-empty">No integrations match &ldquo;{query}&rdquo;.</div>
      ) : (
        <div className="cg-grid" role="list">
          {filtered.map((tile) => {
            const isConnected = tile.state === "connected";
            const needsAttention = tile.state === "needs_attention";
            const disabled = !isConnected && !needsAttention && !tile.configured;
            return (
              <button
                key={tile.id}
                type="button"
                role="listitem"
                onClick={() => handleTileClick(tile)}
                disabled={disabled}
                className={`cg-tile${isConnected ? " is-connected" : needsAttention ? " is-attention" : ""}${disabled ? " is-disabled" : ""}`}
                title={
                  (isConnected || needsAttention) && (tile.statusDetail || tile.accountLabel)
                    ? `${tile.name}: ${tile.statusDetail ?? tile.accountLabel}`
                    : tile.description
                }
              >
                <span className="cg-box">
                  <BrandLogo id={tile.id} size={34} />
                  <span className="cg-badge" aria-hidden>
                    {isConnected ? (
                      <Check size={12} strokeWidth={3} />
                    ) : needsAttention ? (
                      <AlertCircle size={12} strokeWidth={2.75} />
                    ) : (
                      <Plus size={12} strokeWidth={2.5} />
                    )}
                  </span>
                </span>
                <span className="cg-name">{tile.name}</span>
                <span className="cg-sub">
                  {isConnected
                    ? tile.badgeText
                      ? `Connected · ${tile.badgeText}`
                      : "Connected"
                    : needsAttention
                      ? tile.badgeText || "Needs setup"
                      : disabled
                        ? "Unavailable"
                        : tile.category}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {activeTile && (
        <div
          className="cg-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="cg-modal-title"
          onClick={() => setActiveTile(null)}
        >
          <div className="cg-modal" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              className="cg-modal-close"
              onClick={() => setActiveTile(null)}
              aria-label="Close"
            >
              <X size={16} />
            </button>

            <div className="cg-modal-head">
              <span
                className={`cg-modal-icon${
                  activeTile.state === "connected"
                    ? " is-connected"
                    : activeTile.state === "needs_attention"
                      ? " is-attention"
                      : ""
                }`}
              >
                <BrandLogo id={activeTile.id} size={30} />
              </span>
              <div>
                <h3 id="cg-modal-title" className="cg-modal-title">
                  {activeTile.name}
                </h3>
                <div className="cg-modal-cat">
                  {activeTile.state === "connected" ? (
                    <span className="cg-modal-connected">
                      <Check size={12} strokeWidth={3} /> Connected
                      {activeTile.badgeText ? ` (${activeTile.badgeText})` : ""}
                    </span>
                  ) : activeTile.state === "needs_attention" ? (
                    <span className="cg-modal-attention">
                      <AlertCircle size={12} strokeWidth={2.5} /> {activeTile.badgeText || "Needs setup"}
                    </span>
                  ) : (
                    activeTile.category
                  )}
                </div>
              </div>
            </div>

            <p className="cg-modal-desc">{activeTile.description}</p>

            {activeTile.state === "connected" || activeTile.state === "needs_attention" ? (
              <div className="cg-modal-actions">
                {activeTile.state === "needs_attention" && activeTile.statusDetail && (
                  <div className="cg-modal-note">{activeTile.statusDetail}</div>
                )}
                {activeTile.accountLabel && (
                  <div className="cg-modal-account">
                    <span className="cg-modal-account-label">Account</span>
                    <span className="cg-modal-account-val">{activeTile.accountLabel}</span>
                  </div>
                )}
                <Link
                  href={activeTile.manageHref}
                  className="cg-modal-btn cg-modal-btn--primary"
                  onClick={() => setActiveTile(null)}
                >
                  {activeTile.state === "needs_attention"
                    ? `Finish ${activeTile.name} setup`
                    : `Manage ${activeTile.name}`}{" "}
                  <ArrowRight size={15} />
                </Link>
              </div>
            ) : activeTile.connect.kind === "oauth_choice" ? (
              <div className="cg-modal-actions">
                <a href={activeTile.connect.primaryHref} className="cg-modal-choice">
                  <span className="cg-modal-choice-title">
                    {activeTile.connect.primaryLabel}
                    <ArrowRight size={15} />
                  </span>
                  <span className="cg-modal-choice-detail">{activeTile.connect.primaryDetail}</span>
                </a>
                <a href={activeTile.connect.secondaryHref} className="cg-modal-choice cg-modal-choice--subtle">
                  <span className="cg-modal-choice-title">
                    {activeTile.connect.secondaryLabel}
                    <ArrowRight size={15} />
                  </span>
                  <span className="cg-modal-choice-detail">{activeTile.connect.secondaryDetail}</span>
                </a>
              </div>
            ) : activeTile.connect.kind === "settings" ? (
              <div className="cg-modal-actions">
                <Link
                  href={activeTile.connect.href}
                  className="cg-modal-btn cg-modal-btn--primary"
                  onClick={() => setActiveTile(null)}
                >
                  {activeTile.connect.ctaLabel} <ExternalLink size={14} />
                </Link>
              </div>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}
