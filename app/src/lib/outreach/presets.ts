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
      "Reach accounting practices, law firms, architects, and advisory teams for corporate staff wellness perks.",
    keywords: [
      "accounting firm",
      "solicitors",
      "architects",
      "financial advisor",
      "insurance broker",
    ],
    defaultRadiusKm: 15,
    starterOfferPitch:
      "We run a local strength, mobility, and recovery studio nearby and partner with local offices to offer subsidised team memberships, desk-mobility workshops, and corporate wellness passes.",
  },
  {
    id: "pharma-medtech",
    label: "Pharma, MedTech & Life Sciences",
    shortLabel: "Pharma & MedTech",
    description:
      "Connect with pharmaceutical, biotech, and medical-device sites for shift-friendly employee wellbeing programmes.",
    keywords: [
      "pharmaceutical company",
      "medical device company",
      "biotechnology company",
      "laboratory",
    ],
    defaultRadiusKm: 25,
    starterOfferPitch:
      "We partner with local pharma and medtech employers on practical staff wellbeing programmes — covering shift-friendly recovery sessions, corporate passes, and quarterly stress-and-mobility workshops.",
  },
  {
    id: "business-tech-parks",
    label: "Tech Companies & Business Parks",
    shortLabel: "Tech & Business Parks",
    description:
      "Target software teams, agencies, recruitment offices, and multi-tenant business parks nearby.",
    keywords: [
      "software company",
      "business park",
      "IT services",
      "recruitment agency",
      "marketing agency",
    ],
    defaultRadiusKm: 20,
    starterOfferPitch:
      "We work with nearby office and tech teams to offer simple corporate wellness perks — flexible team passes, posture and recovery sessions, and quarterly team reset events.",
  },
  {
    id: "manufacturing-industrial",
    label: "Manufacturing & Industrial",
    shortLabel: "Manufacturing",
    description:
      "Reach factories, food processors, and industrial-estate employers looking to cut back and joint strain.",
    keywords: [
      "manufacturing company",
      "food processing",
      "industrial estate",
      "engineering works",
    ],
    defaultRadiusKm: 25,
    starterOfferPitch:
      "We help local manufacturing and production teams reduce physical fatigue and back strain through early-morning or post-shift recovery sessions and discounted staff memberships.",
  },
  {
    id: "sports-gaa-clubs",
    label: "Sports & GAA Clubs",
    shortLabel: "Sports & GAA Clubs",
    description:
      "Partner with local clubs for pre-season strength blocks, recovery sessions, and squad injury-prevention clinics.",
    keywords: [
      "GAA club",
      "rugby club",
      "running club",
      "athletics club",
      "soccer club",
    ],
    defaultRadiusKm: 20,
    starterOfferPitch:
      "We work with local squads and club athletes on off-peak strength & conditioning, recovery sessions (sauna/cold/mobility), and pre-season injury-prevention workshops.",
  },
  {
    id: "physios-allied-health",
    label: "Physios & Allied Health",
    shortLabel: "Physios & Clinics",
    description:
      "Build two-way referral partnerships with nearby clinics for return-to-training and ongoing strength care.",
    keywords: [
      "physiotherapist",
      "osteopath",
      "chiropractor",
      "sports massage",
      "podiatrist",
    ],
    defaultRadiusKm: 15,
    starterOfferPitch:
      "We support patients transitioning out of acute rehab into structured strength, mobility, and supervised training, and love partnering with nearby clinicians for mutual referrals.",
  },
  {
    id: "dental-gp-clinics",
    label: "Dental, GP & Healthcare Practices",
    shortLabel: "Dental & GP",
    description:
      "Connect with dentists, GP surgeries, pharmacies, and vet practices for staff wellness and local partnerships.",
    keywords: [
      "dental clinic",
      "GP practice",
      "pharmacy",
      "optician",
      "veterinary clinic",
    ],
    defaultRadiusKm: 15,
    starterOfferPitch:
      "Clinical teams spend long hours on their feet and hunched over chairs. We offer local healthcare practices flexible recovery passes and posture-focused staff memberships nearby.",
  },
  {
    id: "hotels-hospitality",
    label: "Hotels, Golf & Hospitality",
    shortLabel: "Hotels & Golf",
    description:
      "Offer day passes for hotel guests and shift-friendly wellness perks for hospitality staff.",
    keywords: ["hotel", "golf club", "spa resort", "country club"],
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
    keywords: [
      "construction company",
      "engineering firm",
      "electrical contractor",
      "plumbing contractor",
    ],
    defaultRadiusKm: 20,
    starterOfferPitch:
      "We help local trade and engineering teams reduce back and joint wear through early-morning strength, mobility, and recovery sessions tailored around site schedules.",
  },
  {
    id: "schools-education",
    label: "Schools, Colleges & Childcare",
    shortLabel: "Schools & Education",
    description:
      "Offer staff-room wellbeing passes, mid-term resets, and discounted memberships for teachers and educators.",
    keywords: [
      "secondary school",
      "primary school",
      "college",
      "creche",
      "training centre",
    ],
    defaultRadiusKm: 15,
    starterOfferPitch:
      "We partner with local schools and colleges to give teachers and staff discounted after-school recovery and wellness memberships, plus optional staff wellbeing workshops.",
  },
  {
    id: "retail-showrooms",
    label: "Car Dealerships, Property & Retail",
    shortLabel: "Dealerships & Retail",
    description:
      "Reach motor dealers, estate agents, and larger local showrooms for team perks and client gifting.",
    keywords: [
      "car dealership",
      "estate agent",
      "furniture store",
      "garden centre",
      "hardware store",
    ],
    defaultRadiusKm: 20,
    starterOfferPitch:
      "We partner with local dealerships and showrooms on two fronts — discounted staff wellness memberships and branded local wellness gift vouchers for VIP client handovers.",
  },
  {
    id: "logistics-warehousing",
    label: "Logistics, Haulage & Warehousing",
    shortLabel: "Logistics & Transport",
    description:
      "Support depot managers, drivers, and warehouse teams with practical mobility and recovery programmes.",
    keywords: [
      "logistics company",
      "haulage company",
      "warehouse",
      "distribution centre",
      "freight forwarder",
    ],
    defaultRadiusKm: 25,
    starterOfferPitch:
      "Long hours driving and manual handling take a toll on backs and energy levels. We offer local transport and depot teams flexible corporate passes and recovery sessions near your route.",
  },
] as const;

export const OUTREACH_SUGGESTED_KEYWORDS: readonly string[] = [
  "accounting firm",
  "solicitors",
  "architects",
  "financial advisor",
  "insurance broker",
  "pharmaceutical company",
  "medical device company",
  "software company",
  "business park",
  "recruitment agency",
  "manufacturing company",
  "industrial estate",
  "GAA club",
  "rugby club",
  "running club",
  "physiotherapist",
  "chiropractor",
  "dental clinic",
  "GP practice",
  "pharmacy",
  "veterinary clinic",
  "hotel",
  "golf club",
  "construction company",
  "engineering firm",
  "secondary school",
  "car dealership",
  "estate agent",
  "logistics company",
  "warehouse",
  "restaurant",
  "beauty salon",
] as const;
