/**
 * USMAN AI GTM — Direct TypeScript Unit Verification for:
 * - lib/strict-email-engine.ts (10-state verification, non-fabrication, role-email policy, catch-all, disposable)
 * - lib/personalized-email-v2.ts (3-layer personalization, Blueprint rules, GENERATION_NEEDS_EVIDENCE)
 * - lib/campaign-safety.ts (reply sentiment, SMTP 550 spam detection, jitter)
 * - lib/owner-profile-autofill.ts (strict Master Owner RBAC rejecting CLIENT & ordinary ADMIN)
 */
import fs from "node:fs";
import path from "node:path";
import Module from "node:module";
import ts from "typescript";

const rootDir = process.cwd();
const originalLoad = Module._extensions[".ts"] || Module._extensions[".js"];

function registerTsLoader() {
  const origResolveFilename = Module._resolveFilename;
  Module._resolveFilename = function (request, parent, isMain, options) {
    if (request.startsWith("@/")) {
      const candidate = path.join(rootDir, request.slice(2));
      for (const ext of ["", ".ts", ".tsx", ".js"]) {
        if (fs.existsSync(candidate + ext) && fs.statSync(candidate + ext).isFile()) {
          return candidate + ext;
        }
      }
    }
    return origResolveFilename.call(this, request, parent, isMain, options);
  };

  requireLikeCompile();
}

function requireLikeCompile() {
  Module._extensions[".ts"] = function (mod, filename) {
    const src = fs.readFileSync(filename, "utf8");
    const out = ts.transpileModule(src, {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2020,
        esModuleInterop: true,
        resolveJsonModule: true,
      },
      fileName: filename,
    });
    return mod._compile(out.outputText, filename);
  };
}

function assert(cond, msg, extra) {
  if (!cond) {
    throw new Error(`UNIT ASSERT FAILED: ${msg}${extra ? ` | GOT: ${JSON.stringify(extra)}` : ""}`);
  }
  console.log(`  ✓ ${msg}`);
}

async function run() {
  registerTsLoader();
  const req = Module.createRequire(import.meta.url);
  const emailEngine = req(path.join(rootDir, "lib/strict-email-engine.ts"));
  const persEngine = req(path.join(rootDir, "lib/personalized-email-v2.ts"));
  const safety = req(path.join(rootDir, "lib/campaign-safety.ts"));
  const ownerGuard = req(path.join(rootDir, "lib/owner-profile-autofill.ts"));

  const mockMxFound = async () => ({ state: "FOUND", hosts: ["aspmx.l.google.com"] });
  const mockMxMissing = async () => ({ state: "MISSING", hosts: [] });

  console.log("[UNIT 1/4] Strict Email Extraction & 10-State Verification");
  const rMissing = await emailEngine.verifyStrictSourceBackedEmail({ rawEmail: null });
  assert(rMissing.email === null && rMissing.verificationStatus === "NOT_FOUND" && rMissing.eligibilityStatus === "EMAIL_NOT_ELIGIBLE", "Missing email -> NULL, NOT_FOUND, EMAIL_NOT_ELIGIBLE");

  const rGuessed = await emailEngine.verifyStrictSourceBackedEmail({
    rawEmail: "ceo@targetcompany.com",
    sourceUrl: "https://targetcompany.com/contact",
    aiProposedOrGuessed: true,
    mxResolverOverride: mockMxFound,
  });
  assert(rGuessed.email === null && rGuessed.isGuessedRejected === true && rGuessed.verificationStatus === "NOT_FOUND", "AI-guessed email strictly rejected & stored NULL");

  const rNoSrc = await emailEngine.verifyStrictSourceBackedEmail({
    rawEmail: "founder@targetcompany.com",
    sourceUrl: "",
    mxResolverOverride: mockMxFound,
  });
  assert(rNoSrc.email === null && rNoSrc.isGuessedRejected === true, "Unattributed email without sourceUrl strictly rejected");

  const rDisp = await emailEngine.verifyStrictSourceBackedEmail({
    rawEmail: "leads@mailinator.com",
    sourceUrl: "https://mailinator.com/contact",
    mxResolverOverride: mockMxFound,
  });
  assert(rDisp.verificationStatus === "DISPOSABLE" && rDisp.sendingEligible === false, "Disposable email classified DISPOSABLE & blocked");

  const rRoleBlocked = await emailEngine.verifyStrictSourceBackedEmail({
    rawEmail: "info@targetclinic.com",
    sourceUrl: "https://targetclinic.com/contact",
    expectedBusinessDomain: "targetclinic.com",
    allowRoleBasedEmails: false,
    mxResolverOverride: mockMxFound,
  });
  assert(rRoleBlocked.verificationStatus === "ROLE_BASED" && rRoleBlocked.sendingEligible === false, "Role-based info@ excluded by default strict mode");

  const rRoleAllowed = await emailEngine.verifyStrictSourceBackedEmail({
    rawEmail: "info@targetclinic.com",
    sourceUrl: "https://targetclinic.com/contact",
    expectedBusinessDomain: "targetclinic.com",
    allowRoleBasedEmails: true,
    mxResolverOverride: mockMxFound,
  });
  assert(rRoleAllowed.verificationStatus === "DOMAIN_MX_VALID" && rRoleAllowed.isRoleBased === true && rRoleAllowed.sendingEligible === true, "Role-based enabled ONLY when Owner policy allows + valid MX");

  const rCatchAll = await emailEngine.verifyStrictSourceBackedEmail({
    rawEmail: "ali@targetclinic.com",
    sourceUrl: "https://targetclinic.com/about",
    expectedBusinessDomain: "targetclinic.com",
    isCatchAll: true,
    mxResolverOverride: mockMxFound,
  });
  assert(rCatchAll.verificationStatus === "CATCH_ALL_OR_UNKNOWN" && rCatchAll.sendingEligible === false, "Catch-all domain blocked safely as CATCH_ALL_OR_UNKNOWN");

  const rPlaceholder = await emailEngine.verifyStrictSourceBackedEmail({
    rawEmail: "someone@targetclinic.com",
    sourceUrl: "https://targetclinic.com/contact",
    expectedBusinessDomain: "targetclinic.com",
    mxResolverOverride: mockMxFound,
  });
  assert(rPlaceholder.verificationStatus === "INVALID" && rPlaceholder.sendingEligible === false, "Placeholder email rejected as INVALID");

  const rMismatch = await emailEngine.verifyStrictSourceBackedEmail({
    rawEmail: "alex@unrelatedagency.com",
    sourceUrl: "https://targetclinic.com/contact",
    expectedBusinessDomain: "targetclinic.com",
    mxResolverOverride: mockMxFound,
  });
  assert(rMismatch.verificationStatus === "MANUAL_REVIEW" && rMismatch.sendingEligible === false, "Unrelated company domain flagged MANUAL_REVIEW", rMismatch);

  const rInvalidMx = await emailEngine.verifyStrictSourceBackedEmail({
    rawEmail: "ali@dead-domain-test.com",
    sourceUrl: "https://dead-domain-test.com/contact",
    expectedBusinessDomain: "dead-domain-test.com",
    mxResolverOverride: mockMxMissing,
  });
  assert(rInvalidMx.verificationStatus === "INVALID" && rInvalidMx.sendingEligible === false, "Domain without DNS MX marked INVALID");

  const rValid = await emailEngine.verifyStrictSourceBackedEmail({
    rawEmail: "dr.sarah@targetclinic.com",
    sourceUrl: "https://targetclinic.com/contact",
    evidenceText: "Contact Dr Sarah at dr.sarah@targetclinic.com",
    expectedBusinessDomain: "targetclinic.com",
    mxResolverOverride: mockMxFound,
  });
  assert(rValid.verificationStatus === "DOMAIN_MX_VALID" && rValid.sendingEligible === true && rValid.sourcePageType === "CONTACT_PAGE" && /not guaranteed/i.test(rValid.eligibilityReason), "Valid source-confirmed email with MX stores provenance & honest delivery disclaimer", rValid);

  console.log("\n[UNIT 2/4] 3-Layer Personalized Email Engine");
  const missingEv = persEngine.generateVerifiedSequenceSteps({
    prospect: { businessName: "Empty Biz" },
    sender: { businessName: "Usman AI GTM", senderName: "Usman", offerSummary: "B2B lead tools" },
  });
  assert(missingEv.status === "GENERATION_NEEDS_EVIDENCE" && missingEv.steps.length === 0, "Returns GENERATION_NEEDS_EVIDENCE cleanly when no evidence exists");

  const seqA = persEngine.generateVerifiedSequenceSteps({
    prospect: {
      businessName: "Northside Ortho",
      website: "https://northsideortho.com",
      homepageSnippet: "Invisalign braces and emergency orthodontic appointments across north Chicago.",
      reviewNegativeCount: 3,
      reviewThemes: ["Slow Response & Inquiry Follow-up"],
      reviewEvidence: [{ excerpt: "Left two voicemails asking for consultation dates with no call back." }],
    },
    sender: {
      businessName: "Usman AI GTM",
      senderName: "Usman",
      senderRole: "Founder",
      offerSummary: "organized prospect follow-up and CRM reply tracking",
    },
    variantSeed: 1,
  });
  const seqB = persEngine.generateVerifiedSequenceSteps({
    prospect: {
      businessName: "BrightSmile Dental",
      website: "https://brightsmile.com",
      homepageSnippet: "Same day emergency dental visits and family cleanings in Houston.",
    },
    sender: {
      businessName: "Usman AI GTM",
      senderName: "Usman",
      senderRole: "Founder",
      offerSummary: "organized prospect follow-up and CRM reply tracking",
    },
    variantSeed: 2,
  });

  assert(seqA.status === "READY" && seqA.steps.length === 4, "Generated 4-step sequence from verified reviews & site");
  const st1 = seqA.steps[0];
  assert(st1.wordCount >= 50 && st1.wordCount <= 80, `Step 1 word count (${st1.wordCount}) strictly 50-80`);
  assert(st1.validationErrors.length === 0, "Step 1 passes all Blueprint anti-spam/plain-text/length rules");
  assert(st1.fingerprintHash !== seqB.steps[0].fingerprintHash, "Spintax + evidence yields distinct message fingerprints");
  assert(seqA.steps.slice(1, 3).every((s) => s.threadMode === "SAME_THREAD_REPLY" && s.wordCount >= 30 && s.wordCount <= 60), "Steps 2-3 use SAME_THREAD_REPLY & 30-60 words");
  assert(seqA.steps[3].wordCount >= 25 && seqA.steps[3].wordCount <= 45, `Step 4 polite breakup is 25-45 words (${seqA.steps[3].wordCount})`);

  console.log("\n[UNIT 3/4] Campaign Safety Guardrails");
  assert(safety.classifyReplyIntent("Please remove me from your list") === "NEGATIVE_OPTOUT", "Negative opt-out reply detected cleanly");
  assert(safety.classifyReplyIntent("Thanks, send more details next week") === "POSITIVE_OR_NEUTRAL_REPLY", "Positive reply preserved cleanly");
  assert(safety.isSmtp550OrSpamError(550, "550 5.7.1 Message rejected as spam") === true, "SMTP 550 spam block detected");
  const j = safety.pickRandomizedJitterSeconds(180, 540);
  assert(j >= 180 && j <= 540, `Randomized jitter in 180-540s range (${j}s)`);

  console.log("\n[UNIT 4/4] Owner-Only Business Profile RBAC");
  assert(ownerGuard.assertVerifiedMasterOwnerOnly(null).status === 401, "Null user -> 401");
  assert(ownerGuard.assertVerifiedMasterOwnerOnly({ id: 99, role: "CLIENT", account_type: "CLIENT" }).status === 403, "CLIENT -> 403");
  assert(ownerGuard.assertVerifiedMasterOwnerOnly({ id: 50, role: "ADMIN", account_type: "ADMIN" }).status === 403, "Ordinary ADMIN -> 403");
  assert(ownerGuard.assertVerifiedMasterOwnerOnly({ id: 2, role: "SUPER_ADMIN", account_type: "MASTER_OWNER" }).ok === true, "Verified Master Owner -> allowed");

  console.log("\nALL 4 UNIT SUITES PASSED SUCCESSFULLY!");
}

run().catch((e) => {
  console.error("UNIT TEST FAILED:", e);
  process.exit(1);
});
