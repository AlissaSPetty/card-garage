/**
 * Pure utility for detecting graded card info from eBay listing titles.
 * No Deno/runtime dependencies — unit-testable from Jest.
 */

export type GradedInfo = {
  company: string;
  grade: string;
};

// Matches "PSA 10", "CGC 9.5", "BGS 9", "SGC 8.5", "BCCG 10"
const GRADED_RE = /\b(PSA|CGC|BGS|SGC|BCCG)\s+(\d+(?:\.\d+)?)\b/i;

export function detectGradedInfo(title: string): GradedInfo | null {
  const m = GRADED_RE.exec(title);
  if (!m) return null;
  return { company: m[1].toUpperCase(), grade: m[2] };
}
