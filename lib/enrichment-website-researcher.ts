import core from "@/local-maps-agent/enrichment-core.js";

export const {
  unwrapRedirectUrl,
  cleanDomain,
  isSocialOrDirectoryHost,
  validateEmailSyntax,
  checkDomainMxHonest,
  verifyBusinessEmailHonest,
  normalizeBusinessPhoneHonest,
  parseStructuredAddress,
  researchOfficialWebsite,
} = core;
