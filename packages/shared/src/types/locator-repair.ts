export const LOCATOR_REPAIR_STATUSES = ['pending', 'approved', 'rejected'] as const;

export type LocatorRepairStatus = (typeof LOCATOR_REPAIR_STATUSES)[number];

export type LocatorRepairConfidence = 'high' | 'medium' | 'low';

export type NoLocatorRepairReason =
  | 'no_failing_locator'
  | 'no_failure_snapshot'
  | 'unsupported_locator'
  | 'locator_still_matches'
  | 'no_passing_baseline'
  | 'element_not_identified'
  | 'no_similar_element'
  | 'ambiguous_candidates'
  | 'no_unique_locator';

export interface LocatorRepairEvidence {
  signal: string;
  before: string;
  after: string;
  matches: boolean;
}

export interface LocatorRepair {
  id: string;
  testId: string;
  testTitle: string;
  fileId: string;
  project: string;
  reportId: string;
  /** Passing report the original element was identified in. */
  baselineReportId: string;
  status: LocatorRepairStatus;
  originalLocator: string;
  proposedLocator: string;
  confidence: LocatorRepairConfidence;
  evidence: LocatorRepairEvidence[];
  limitations: string[];
  /** Unified diff relative to the Playwright root directory; null when none could be built. */
  patch: string | null;
  createdAt: string;
  /** User id of the reviewer; null while pending or when authentication is off. */
  decidedBy: string | null;
  /** Reviewer's username, when that account still exists. */
  decidedByName: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
}
