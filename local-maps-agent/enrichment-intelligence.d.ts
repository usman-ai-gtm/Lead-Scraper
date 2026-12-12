export interface ReviewEvidenceItem {
  rating: number | null;
  date_text: string;
  excerpt: string;
}

export interface ReviewAnalysisResult {
  review_total_examined: number;
  review_negative_count: number;
  review_themes: string[];
  review_problems: string[];
  review_summary: string;
  review_confidence: "High" | "Medium" | "Low" | "Unavailable";
  review_status: "Analyzed" | "Positive Only" | "None Visible" | "Unavailable";
  review_evidence: ReviewEvidenceItem[];
  review_source_url: string | null;
  opportunity_analysis: string | null;
  recommended_modules: string[];
  has_review_insights: boolean;
}

export interface PersonalizedEmailResult {
  personalized_subject: string;
  personalized_body: string;
  personalization_confidence: "High" | "Medium" | "Low";
  email_uniqueness_hash: string;
  subject_uniqueness_hash: string;
  subject_similarity_score: number;
  body_similarity_score: number;
  uniqueness_status: "UNIQUE_VERIFIED" | "UNIQUE_WITH_VARIANT" | "NEEDS_REGENERATION";
  generation_attempts: number;
}

export function analyzeGoogleMapsReviewsHonest(
  rawReviews: Array<{ rating?: number | string | null; text?: string; dateText?: string }>,
  meta?: {
    sourceUrl?: string | null;
    businessName?: string;
    category?: string;
    accessible?: boolean;
    errorNote?: string;
  }
): ReviewAnalysisResult;

export function generatePersonalizedColdEmail(
  ctx: Record<string, any>,
  existingSamples?: Array<{ subject?: string; body?: string; email_uniqueness_hash?: string }>
): PersonalizedEmailResult;
export function computeEmailUniquenessMetadata(
  subject: string,
  body: string,
  existingSamples?: Array<{ subject?: string; body?: string; email_uniqueness_hash?: string }>
): Omit<PersonalizedEmailResult, "personalized_subject" | "personalized_body" | "personalization_confidence" | "generation_attempts">;
export function computeTrigramJaccardSimilarity(a: string, b: string): number;
export function sanitizeSnippet(raw: unknown): string;
export function parseNumericRating(rawRating: unknown): number | null;
