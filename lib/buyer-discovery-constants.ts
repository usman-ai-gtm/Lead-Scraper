export const BUYER_CATEGORIES = [
  "All Categories",
  "Software acquisition companies",
  "SaaS acquisition companies",
  "Companies buying existing software products",
  "Businesses acquiring source-code projects",
  "Technology investment companies",
  "Software houses interested in acquiring ready-made platforms",
  "Digital agencies expanding through acquisitions",
  "SaaS founders and operators",
  "Business acquisition marketplaces",
  "Technology entrepreneurs",
  "Strategic technology buyers",
  "Relevant investors and acquisition firms",
] as const;

export const BUYER_CATEGORY_DESCRIPTIONS: Record<string, string> = {
  "All Categories": "Searches across all 12 buyer profiles (acquisition firms, SaaS buyers, investors, software houses, agencies, marketplaces & strategic buyers).",
  "Software acquisition companies": "Firms dedicated to acquiring existing B2B/B2C software businesses and turnkey codebases.",
  "SaaS acquisition companies": "HoldCos & micro-PE buyers actively purchasing recurring-revenue SaaS products.",
  "Companies buying existing software products": "Operating businesses looking to bolt on ready-built tools instead of building in-house.",
  "Businesses acquiring source-code projects": "Teams buying commercial source code, IP rights, and turnkey software assets.",
  "Technology investment companies": "Venture studios, tech funds, and investment groups investing in or acquiring tech assets.",
  "Software houses interested in acquiring ready-made platforms": "Engineering shops acquiring existing platforms to white-label or scale for clients.",
  "Digital agencies expanding through acquisitions": "Marketing and web agencies acquiring proprietary tools to bundle with retainers.",
  "SaaS founders and operators": "Experienced SaaS operators buying small/mid software tools to grow.",
  "Business acquisition marketplaces": "Curated software M&A brokers, deal marketplaces, and active buyer networks.",
  "Technology entrepreneurs": "Independent tech entrepreneurs acquiring cash-flowing software assets.",
  "Strategic technology buyers": "Larger tech vendors looking for strategic product tuck-ins.",
  "Relevant investors and acquisition firms": "Private equity and angel buyer groups focused on software/digital assets.",
};

export const PAKISTAN_CITIES = [
  "Lahore",
  "Karachi",
  "Islamabad",
  "Rawalpindi",
  "Faisalabad",
  "Multan",
  "Peshawar",
  "Gujranwala",
  "Sialkot",
] as const;

export const INTERNATIONAL_COUNTRIES = [
  { name: "United States", gl: "us" },
  { name: "United Kingdom", gl: "uk" },
  { name: "United Arab Emirates", gl: "ae" },
  { name: "Saudi Arabia", gl: "sa" },
  { name: "Canada", gl: "ca" },
  { name: "Australia", gl: "au" },
  { name: "Germany", gl: "de" },
  { name: "Singapore", gl: "sg" },
  { name: "Netherlands", gl: "nl" },
  { name: "Ireland", gl: "ie" },
] as const;

export const BUYER_CRM_STAGES = [
  "New",
  "Not Contacted",
  "Contacted",
  "Email Sent",
  "Follow-up Required",
  "Interested",
  "Meeting Scheduled",
  "Negotiation",
  "Offer Received",
  "Not Interested",
  "Wrong Contact",
  "Closed",
] as const;

export const QUALIFICATION_TYPES = [
  "Confirmed Public Software Acquisition Activity",
  "Acquisition Company",
  "Potential Strategic Buyer",
  "Investor",
  "Software House",
  "General Technology Company",
  "Unqualified Prospect",
] as const;
