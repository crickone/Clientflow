"use client";

import { useState } from "react";
import { CalendarDays, List } from "lucide-react";

import {
  CampaignAssetList,
  type CampaignAssetPreviewItem,
  type ProductSuggestion,
} from "@/components/campaigns/CampaignAssetList";
import { CampaignCalendar } from "@/components/campaigns/CampaignCalendar";
import type { CampaignCalendarItem } from "@/lib/campaigns/calendarModel";

export interface CampaignAssetsWorkspaceProps {
  campaignId: number;
  startsOn: string | null;
  endsOn: string | null;
  approvedCount: number;
  totalCount: number;
  items: CampaignAssetPreviewItem[];
  calendarItems: CampaignCalendarItem[];
  brand: {
    businessName: string;
    instagramHandle: string | null;
    logoUrl: string | null;
  };
  hasDesignSystem: boolean;
  productSuggestions: ProductSuggestion[];
  googleConnected: boolean;
  googleLocationTitle: string | null;
  hasGooglePost: boolean;
}

/**
 * Switches the "What Adonis made" campaign kit section between the detailed
 * asset list and the interactive month calendar view.
 */
export function CampaignAssetsWorkspace({
  campaignId,
  startsOn,
  endsOn,
  approvedCount,
  totalCount,
  items,
  calendarItems,
  brand,
  hasDesignSystem,
  productSuggestions,
  googleConnected,
  googleLocationTitle,
  hasGooglePost,
}: CampaignAssetsWorkspaceProps) {
  const [view, setView] = useState<"list" | "calendar">("list");
  const datedCount = calendarItems.filter((c) => c.dateIso !== null).length;

  return (
    <section aria-labelledby="ch-assets-h">
      <div className="ch-section-head ch-section-head--controls">
        <div className="ch-section-title">
          <h2 id="ch-assets-h" className="ch-h">
            What Adonis made
          </h2>
          <span className="ch-muted">
            {approvedCount} of {totalCount} approved
          </span>
        </div>

        <div className="ch-seg ch-seg--compact" role="radiogroup" aria-label="Campaign assets view">
          <button
            type="button"
            role="radio"
            aria-checked={view === "list"}
            onClick={() => setView("list")}
          >
            <List size={13} aria-hidden />
            List
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={view === "calendar"}
            onClick={() => setView("calendar")}
          >
            <CalendarDays size={13} aria-hidden />
            Calendar{datedCount > 0 ? ` (${datedCount})` : ""}
          </button>
        </div>
      </div>

      {view === "calendar" ? (
        <CampaignCalendar
          campaignId={campaignId}
          startsOn={startsOn}
          endsOn={endsOn}
          items={calendarItems}
          assetItems={items}
          brand={brand}
          hasDesignSystem={hasDesignSystem}
          googleConnected={googleConnected}
          googleLocationTitle={googleLocationTitle}
        />
      ) : (
        <CampaignAssetList
          campaignId={campaignId}
          items={items}
          brand={brand}
          hasDesignSystem={hasDesignSystem}
          productSuggestions={productSuggestions}
          googleConnected={googleConnected}
          googleLocationTitle={googleLocationTitle}
          hasGooglePost={hasGooglePost}
        />
      )}
    </section>
  );
}
