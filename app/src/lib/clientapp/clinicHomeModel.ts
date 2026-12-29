import { groupTreatments, type GroupName } from "@/lib/booking/treatmentGroups";

export interface RawClinicTherapy {
  id: number;
  name: string;
  colourHex: string;
  defaultDurationMinutes: number;
  defaultPriceEur: number;
  description: string | null;
}

export interface RawClinicPackage {
  id: string;
  kind: "therapy" | "pack";
  name: string;
  therapyId: number | null;
  therapyName: string | null;
  totalSessions: number;
  sessionsUsed: number;
  unlimitedSessions: boolean;
  expiryDate: string | null;
}

export interface ClinicPackageCardItem {
  id: string;
  kind: "therapy" | "pack";
  name: string;
  therapyId: number | null;
  therapyName: string | null;
  remaining: number;
  total: number;
  used: number;
  unlimited: boolean;
  /** True when the client has not used a single session from this package yet. */
  isUnused: boolean;
  expiryDate: string | null;
}

export interface ClinicTherapyCardItem {
  key: string;
  name: string;
  group: GroupName;
  colourHex: string;
  photoSrc: string | null;
  description: string | null;
  durationLabel: string;
  priceLabel: string;
  creditsLeft: number;
  hasUnusedCreditPack: boolean;
  ctaKind: "call" | "book" | "concierge";
  ctaLabel: string;
  ctaHref: string;
}

export interface ClinicCreditsSummary {
  totalCreditsLeft: number;
  hasUnlimited: boolean;
  openCount: number;
  unusedCount: number;
  packages: ClinicPackageCardItem[];
}

function cleanText(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw.replace(/[—–]/g, "·").replace(/\s+/g, " ").trim();
  return cleaned || null;
}

function fmtEuro(eur: number): string {
  return Number.isInteger(eur) ? `€${eur}` : `€${eur.toFixed(2)}`;
}

function phoneHref(phone: string): string {
  const digits = phone.replace(/[^\d+]/g, "");
  return digits ? `tel:${digits}` : "";
}

/**
 * Pure model for the Health & Wellness Clinic Home screen:
 * - Aggregates open and unused credit packages with exact remaining counts
 * - Groups therapies into clean families (collapsing 30/60 min options)
 * - Links each member's active therapy credits directly onto its equipment card
 * - Uses direct call booking for hands-on massage/specialist services when a clinic phone exists
 */
export function buildClinicHomeModel(input: {
  therapies: RawClinicTherapy[];
  packages: RawClinicPackage[];
  photoFor: (therapyName: string) => string | null;
  phone: string | null;
  bookingUrl: string | null;
}): {
  credits: ClinicCreditsSummary;
  therapies: ClinicTherapyCardItem[];
  groups: GroupName[];
} {
  const openPackages: ClinicPackageCardItem[] = input.packages
    .map((p) => {
      const remaining = p.unlimitedSessions ? 0 : Math.max(0, p.totalSessions - p.sessionsUsed);
      const isUnused = !p.unlimitedSessions && p.sessionsUsed === 0 && remaining > 0;
      return {
        id: p.id,
        kind: p.kind,
        name: p.name,
        therapyId: p.therapyId,
        therapyName: p.therapyName,
        remaining,
        total: p.totalSessions,
        used: p.sessionsUsed,
        unlimited: p.unlimitedSessions,
        isUnused,
        expiryDate: p.expiryDate,
      };
    })
    .filter((p) => p.unlimited || p.remaining > 0)
    .sort((a, b) => {
      if (a.isUnused !== b.isUnused) return a.isUnused ? -1 : 1;
      if (a.unlimited !== b.unlimited) return a.unlimited ? -1 : 1;
      return b.remaining - a.remaining;
    });

  const hasUnlimited = openPackages.some((p) => p.unlimited);
  const totalCreditsLeft = openPackages.reduce((sum, p) => sum + p.remaining, 0);
  const unusedCount = openPackages.filter((p) => p.isUnused).length;

  const creditsByTherapy = new Map<number, { remaining: number; unused: boolean }>();
  for (const pkg of openPackages) {
    if (pkg.therapyId === null) continue;
    const prev = creditsByTherapy.get(pkg.therapyId) ?? { remaining: 0, unused: false };
    creditsByTherapy.set(pkg.therapyId, {
      remaining: prev.remaining + pkg.remaining,
      unused: prev.unused || pkg.isUnused,
    });
  }

  const grouped = groupTreatments(input.therapies);
  const tel = input.phone ? phoneHref(input.phone) : "";
  const cards: ClinicTherapyCardItem[] = [];

  for (const g of grouped) {
    for (const family of g.families) {
      let creditsLeft = 0;
      let hasUnusedCreditPack = false;
      for (const opt of family.options) {
        const hit = creditsByTherapy.get(opt.id);
        if (hit) {
          creditsLeft += hit.remaining;
          if (hit.unused) hasUnusedCreditPack = true;
        }
      }

      const durations = [...new Set(family.options.map((o) => o.defaultDurationMinutes))].sort((a, b) => a - b);
      const minPrice = Math.min(...family.options.map((o) => o.defaultPriceEur));
      const maxPrice = Math.max(...family.options.map((o) => o.defaultPriceEur));
      const durationLabel =
        durations.length === 1 ? `${durations[0]} min` : `${durations.join(" / ")} min`;
      const priceLabel =
        minPrice === maxPrice ? fmtEuro(minPrice) : `From ${fmtEuro(minPrice)}`;

      const isHandsOn = g.name === "Massage" || g.name === "Specialist";
      let ctaKind: "call" | "book" | "concierge";
      let ctaLabel: string;
      let ctaHref: string;

      if (isHandsOn && tel) {
        ctaKind = "call";
        ctaLabel = "Call to book";
        ctaHref = tel;
      } else if (input.bookingUrl && /^https?:\/\//i.test(input.bookingUrl)) {
        ctaKind = "book";
        ctaLabel = creditsLeft > 0 ? "Use credit" : "Book session";
        ctaHref = input.bookingUrl;
      } else {
        ctaKind = "concierge";
        ctaLabel = creditsLeft > 0 ? "Book with credit" : "Ask to book";
        ctaHref = `/app/concierge?q=${encodeURIComponent(`I'd like to book ${family.name}`)}`;
      }

      cards.push({
        key: family.key,
        name: family.name,
        group: g.name,
        colourHex: family.primary.colourHex,
        photoSrc: input.photoFor(family.name),
        description: cleanText(family.primary.description),
        durationLabel,
        priceLabel,
        creditsLeft,
        hasUnusedCreditPack,
        ctaKind,
        ctaLabel,
        ctaHref,
      });
    }
  }

  return {
    credits: {
      totalCreditsLeft,
      hasUnlimited,
      openCount: openPackages.length,
      unusedCount,
      packages: openPackages,
    },
    therapies: cards,
    groups: grouped.map((g) => g.name),
  };
}
