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

export function generatePersonalizedColdEmail(ctx: Record<string, any>): PersonalizedEmailResult;
export function sanitizeSnippet(raw: unknown): string;
export function parseNumericRating(rawRating: unknown): number | null;
