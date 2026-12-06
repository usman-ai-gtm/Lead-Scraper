export interface VerifiedEmailItem {
  email: string;
  status: string;
  syntaxValid: boolean;
  domain: string;
  domainResolvable: boolean;
  mxChecked: boolean;
  mxValid: boolean;
  sourceUrl: string;
}

export interface NormalizedPhoneItem {
  raw: string;
  normalized: string;
  status: string;
  sourceUrl: string;
}

export interface WebsiteResearchResult {
  stageStatus: "NO_WEBSITE" | "SKIPPED_PLATFORM" | "BLOCKED" | "DONE" | "FAILED";
  blocked?: boolean;
  note?: string;
  emails: VerifiedEmailItem[];
  phones: NormalizedPhoneItem[];
  contactPageUrl: string;
  businessName: string;
  address: string;
}

export function unwrapRedirectUrl(rawUrl: string): string;
export function cleanDomain(rawUrl: string): string;
export function isSocialOrDirectoryHost(domain: string): boolean;
export function validateEmailSyntax(rawEmail: string): boolean;
export function checkDomainMxHonest(
  domain: string,
  timeoutMs?: number
): Promise<{ checked: boolean; domainResolvable: boolean; mxValid: boolean; mxHosts: string[]; state: string }>;
export function verifyBusinessEmailHonest(
  rawEmail: string,
  sourceUrl?: string,
  options?: { resolveMx?: boolean }
): Promise<VerifiedEmailItem & { mxHosts: string[] }>;
export function normalizeBusinessPhoneHonest(
  rawPhone: string,
  countryHint?: string,
  sourceUrl?: string
): NormalizedPhoneItem;
export function parseStructuredAddress(rawAddress: string): {
  address: string;
  city: string;
  state_region: string;
  country: string;
};
export function researchOfficialWebsite(
  rawWebsiteUrl: string,
  options?: { countryHint?: string; timeoutMs?: number; maxSubpages?: number; resolveMx?: boolean }
): Promise<WebsiteResearchResult>;
