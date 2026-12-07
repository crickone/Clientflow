export interface OutreachPreset {
  id: string;
  label: string;
  shortLabel: string;
  description: string;
  keywords: readonly string[];
  defaultRadiusKm: number;
  starterOfferPitch: string;
}

export const OUTREACH_PRESETS: readonly OutreachPreset[] = [
  {
    id: "local-offices",
    label: "Local Offices & Professional Services",
    shortLabel: "Local Offices",
    description:
      "Reach accounting practices, law firms, architects, and tech teams for corporate staff wellness perks.",
    keywords: ["accounting firm", "solicitors", "architects", "software company"],
    defaultRadiusKm: 15,
    starterOfferPitch:
      "We run a local strength, mobility, and recovery studio nearby and partner with local offices to offer subsidised team memberships, desk-mobility workshops, and corporate wellness passes.",
  },
  {
    id: "sports-gaa-clubs",
    label: "Sports & GAA Clubs",
    shortLabel: "Sports & GAA Clubs",
    description:
      "Partner with local clubs for pre-season strength blocks, recovery sessions, and squad injury-prevention clinics.",
    keywords: ["GAA club", "rugby club", "running club", "athletics club"],
    defaultRadiusKm: 20,
    starterOfferPitch:
      "We work with local squads and club athletes on off-peak strength & conditioning, recovery sessions (sauna/cold/mobility), and pre-season injury-prevention workshops.",
  },
  {
    id: "physios-allied-health",
    label: "Physios & Allied Health",
    shortLabel: "Physios",
    description:
      "Build two-way referral partnerships with nearby clinics for return-to-training and ongoing strength care.",
    keywords: ["physiotherapist", "osteopath", "chiropractor", "sports massage"],
    defaultRadiusKm: 15,
    starterOfferPitch:
      "We support patients transitioning out of acute rehab into structured strength, mobility, and supervised training, and love partnering with nearby clinicians for mutual referrals.",
  },
  {
    id: "hotels-hospitality",
    label: "Hotels & Hospitality",
    shortLabel: "Hotels",
    description:
      "Offer day passes for hotel guests and shift-friendly wellness perks for hospitality staff.",
    keywords: ["hotel", "golf club", "spa resort"],
    defaultRadiusKm: 25,
    starterOfferPitch:
      "We partner with local hotels and clubs to provide simple guest day-pass access for visitors and discounted off-peak staff wellness memberships.",
  },
  {
    id: "construction-trades",
    label: "Construction & Local Trades",
    shortLabel: "Construction",
    description:
      "Connect with larger local contractors and engineering firms on practical back-care and team fitness perks.",
    keywords: ["construction company", "engineering firm", "electrical contractor"],
    defaultRadiusKm: 20,
    starterOfferPitch:
      "We help local trade and engineering teams reduce back and joint wear through early-morning strength, mobility, and recovery sessions tailored around site schedules.",
  },
] as const;
