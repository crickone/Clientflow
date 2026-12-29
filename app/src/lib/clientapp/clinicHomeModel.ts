import { baseName, groupTreatments, type GroupName } from "@/lib/booking/treatmentGroups";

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

export interface ClinicTherapyOptionItem {
  id: number;
  name: string;
  durationMinutes: number;
  durationLabel: string;
  priceEur: number;
  priceLabel: string;
  creditsLeft: number;
  matchingPackageId: number | null;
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
  ctaKind: "self_book" | "call" | "book" | "concierge";
  ctaLabel: string;
  ctaHref: string;
  options: ClinicTherapyOptionItem[];
}

export interface ClinicMassageOption {
  id: number;
  name: string;
  baseName: string;
  group: GroupName;
  durationMinutes: number;
  durationLabel: string;
  priceEur: number;
  priceLabel: string;
  photoSrc: string | null;
  description: string | null;
  creditsLeft: number;
  hasUnusedCreditPack: boolean;
  matchingPackageId: number | null;
  ctaKind: "self_book" | "call" | "book" | "concierge";
  ctaLabel: string;
  ctaHref: string;
}

export interface ClinicMassageBundleCard {
  title: string;
  subtitle: string;
  photoSrc: string | null;
  priceLabel: string;
  treatmentCount: number;
  creditsLeft: number;
  hasUnusedCreditPack: boolean;
  options: ClinicMassageOption[];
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

function formatOptionLabel(name: string, durationMinutes: number): string {
  if (/\(\s*\d+\s*(?:min|mins|minutes)\s*\)/i.test(name)) return name.trim();
  return `${name.trim()} (${durationMinutes} min)`;
}

/**
 * Pure model for the Health & Wellness Clinic Home screen:
 * - Aggregates open and unused credit packages with exact remaining counts
 * - Renders equipment therapies (HBOT, Infrared, PEMF, etc.) as individual photo cards
 * - Collapses 2+ hands-on massage/specialist treatments into ONE unified card
 *   that opens a clean dropdown picker for choosing the exact massage & length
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
  massageBundle: ClinicMassageBundleCard | null;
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

  const creditsByTherapy = new Map<number, { remaining: number; unused: boolean; packageId: number | null }>();
  for (const pkg of openPackages) {
    if (pkg.therapyId === null) continue;
    const prev = creditsByTherapy.get(pkg.therapyId) ?? { remaining: 0, unused: false, packageId: null };
    const numericPkgId = pkg.kind === "therapy" && pkg.id.startsWith("bundle-") ? Number(pkg.id.slice(7)) : null;
    creditsByTherapy.set(pkg.therapyId, {
      remaining: prev.remaining + pkg.remaining,
      unused: prev.unused || pkg.isUnused,
      packageId: prev.packageId ?? (numericPkgId && Number.isInteger(numericPkgId) ? numericPkgId : null),
    });
  }

  const grouped = groupTreatments(input.therapies);
  const tel = input.phone ? phoneHref(input.phone) : "";

  // Collect all hands-on (Massage + Specialist) options to collapse into 1 clean dropdown card
  // whenever the clinic offers 2 or more hands-on treatments.
  const handsOnGroups = grouped.filter((g) => g.name === "Massage" || g.name === "Specialist");
  const handsOnFamilies = handsOnGroups.flatMap((g) => g.families.map((f) => ({ group: g.name, family: f })));
  const collapseHandsOn = handsOnFamilies.length >= 2;

  const standaloneGroups = collapseHandsOn
    ? grouped.filter((g) => g.name !== "Massage" && g.name !== "Specialist")
    : grouped;

  const cards: ClinicTherapyCardItem[] = [];

  for (const g of standaloneGroups) {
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
      let ctaKind: "self_book" | "call" | "book" | "concierge";
      let ctaLabel: string;
      let ctaHref: string;

      if (isHandsOn && tel) {
        ctaKind = "call";
        ctaLabel = "Call to book";
        ctaHref = tel;
      } else {
        ctaKind = "self_book";
        ctaLabel = creditsLeft > 0 ? "Book with credit" : "Book session";
        ctaHref = `#book-${family.primary.id}`;
      }

      const cardOptions: ClinicTherapyOptionItem[] = family.options.map((opt) => {
        const hit = creditsByTherapy.get(opt.id);
        return {
          id: opt.id,
          name: formatOptionLabel(opt.name, opt.defaultDurationMinutes),
          durationMinutes: opt.defaultDurationMinutes,
          durationLabel: `${opt.defaultDurationMinutes} min`,
          priceEur: opt.defaultPriceEur,
          priceLabel: fmtEuro(opt.defaultPriceEur),
          creditsLeft: hit?.remaining ?? 0,
          matchingPackageId: hit?.packageId ?? null,
        };
      });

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
        options: cardOptions,
      });
    }
  }

  let massageBundle: ClinicMassageBundleCard | null = null;
  if (collapseHandsOn) {
    const options: ClinicMassageOption[] = [];
    let bundleCredits = 0;
    let bundleUnused = false;
    const hasSpecialist = handsOnGroups.some((g) => g.name === "Specialist");

    for (const { group, family } of handsOnFamilies) {
      for (const opt of family.options) {
        const hit = creditsByTherapy.get(opt.id);
        const optCredits = hit?.remaining ?? 0;
        const optUnused = hit?.unused ?? false;
        bundleCredits += optCredits;
        if (optUnused) bundleUnused = true;

        const ctaKind: "self_book" | "call" | "book" | "concierge" = tel ? "call" : "self_book";
        const ctaLabel =
          ctaKind === "call"
            ? "Call to book"
            : optCredits > 0
              ? "Book with credit"
              : "Book session";
        const ctaHref = ctaKind === "call" ? tel : `#book-${opt.id}`;

        options.push({
          id: opt.id,
          name: formatOptionLabel(opt.name, opt.defaultDurationMinutes),
          baseName: baseName(opt.name),
          group,
          durationMinutes: opt.defaultDurationMinutes,
          durationLabel: `${opt.defaultDurationMinutes} min`,
          priceEur: opt.defaultPriceEur,
          priceLabel: fmtEuro(opt.defaultPriceEur),
          photoSrc: input.photoFor(opt.name),
          description: cleanText(opt.description),
          creditsLeft: optCredits,
          hasUnusedCreditPack: optUnused,
          matchingPackageId: hit?.packageId ?? null,
          ctaKind,
          ctaLabel,
          ctaHref,
        });
      }
    }

    // Sort options cleanly: options with credits first, then alphabetical by name & longest duration first.
    options.sort((a, b) => {
      if ((a.creditsLeft > 0) !== (b.creditsLeft > 0)) return a.creditsLeft > 0 ? -1 : 1;
      const byBase = a.baseName.localeCompare(b.baseName);
      if (byBase !== 0) return byBase;
      return b.durationMinutes - a.durationMinutes;
    });

    const minPrice = Math.min(...options.map((o) => o.priceEur));
    const maxPrice = Math.max(...options.map((o) => o.priceEur));
    const priceLabel = minPrice === maxPrice ? fmtEuro(minPrice) : `From ${fmtEuro(minPrice)}`;
    const treatmentCount = handsOnFamilies.length;

    massageBundle = {
      title: hasSpecialist ? "Massage & Therapies" : "Massage",
      subtitle: `${treatmentCount} treatments available · Tap to choose`,
      photoSrc: input.photoFor("Massage"),
      priceLabel,
      treatmentCount,
      creditsLeft: bundleCredits,
      hasUnusedCreditPack: bundleUnused,
      options,
    };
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
    massageBundle,
    groups: standaloneGroups.map((g) => g.name),
  };
}
