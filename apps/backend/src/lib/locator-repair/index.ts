import { randomUUID } from 'node:crypto';
import type { LocatorRepair, NoLocatorRepairReason } from '@playwright-reports/shared';
import { stripAnsi } from '../ansi.js';
import { parseFailureDetails } from '../failure-clustering/extractors/failure-details.js';
import { extractLocator } from '../failure-clustering/extractors/locator.js';
import { type DomNode, normalizeDom } from '../parser/domNormalize.js';
import {
  extractFromReportPayload,
  loadReportPayload,
  type PerFileStep,
} from '../parser/report-payload.js';
import {
  actionBeforeAfterDom,
  mainFrameDoms,
  type TraceSnapshots,
} from '../parser/trace-snapshot.js';
import { locatorRepairsDb, reportDb, type TestRunRow, testDb } from '../service/db/index.js';
import { loadTraceArtifacts } from '../service/traceBaseline.js';
import { formatLocator } from './locator.js';
import { buildLocatorPatch, type PatchResult } from './patch.js';
import { type RepairOutcome, suggestLocatorRepair } from './suggest.js';

export type LocatorRepairResult =
  | { repair: LocatorRepair; created: boolean }
  | { repair: null; reason: NoLocatorRepairReason; detail: string };

type Suggestion = Extract<RepairOutcome, { status: 'suggested' }>;

const PASSING_OUTCOMES = new Set(['expected', 'passed']);
const MAX_BASELINE_REPORTS = 3;
const MAX_BASELINE_SNAPSHOTS = 60;

const BASE_LIMITATIONS = [
  'Matching uses a recorded DOM snapshot, not a live page. Run the test before merging.',
  'A renamed or replaced element can be a product regression rather than an intended change.',
];

function failureDomAt(snapshots: TraceSnapshots | null | undefined): DomNode | null {
  if (!snapshots?.failingCallId) return null;
  const { before, after } = actionBeforeAfterDom(snapshots, snapshots.failingCallId);
  const dom = after ?? before;
  return dom && normalizeDom(dom);
}

function* normalizedDoms(snapshots: TraceSnapshots): Generator<DomNode> {
  for (const raw of mainFrameDoms(snapshots, MAX_BASELINE_SNAPSHOTS)) {
    const dom = normalizeDom(raw);
    if (dom) yield dom;
  }
}

/** Innermost failed step: its location names the file the code frame was taken from. */
function failingLocation(steps: PerFileStep[] | undefined): PerFileStep['location'] {
  for (const step of steps ?? []) {
    if (!step.error) continue;
    return failingLocation(step.steps) ?? step.location;
  }
  return undefined;
}

async function createPatch(run: TestRunRow, suggestion: Suggestion): Promise<PatchResult> {
  const payload = await loadReportPayload(run.reportId, reportDb.getStoragePath(run.reportId));
  const slice = payload && extractFromReportPayload(payload, run.testId);
  const location = failingLocation(slice?.steps);
  const patch = buildLocatorPatch({
    codeframe: slice?.richestError?.codeframe ?? '',
    file: location?.file ?? '',
    original: suggestion.original,
    proposed: suggestion.proposed,
  });
  if (patch.patch !== null && patch.line !== location?.line) {
    return {
      patch: null,
      line: patch.line,
      reason: 'The report does not say which file the failing line belongs to',
    };
  }
  return patch;
}

/** Diagnoses one failed run and stores a pending repair when the evidence supports it. */
export async function createLocatorRepair(run: TestRunRow): Promise<LocatorRepairResult> {
  const existing = locatorRepairsDb.getForRun(run);
  if (existing) return { repair: existing, created: false };

  const message = parseFailureDetails(run.failureDetails)?.message;
  const source = extractLocator(message && stripAnsi(message));
  if (!source || PASSING_OUTCOMES.has(run.outcome)) {
    return {
      repair: null,
      reason: 'no_failing_locator',
      detail: 'This run did not fail on a locator',
    };
  }

  const trace = await loadTraceArtifacts(run.reportId, run.testId);
  const failureDom = failureDomAt(trace?.snapshots);
  if (!failureDom) {
    return {
      repair: null,
      reason: 'no_failure_snapshot',
      detail: 'The failed attempt has no trace with a DOM snapshot of the failing action',
    };
  }

  const baselines = testDb
    .getBaselineCandidates(run.testId, run.fileId, run.project, run.reportId)
    .filter((c) => PASSING_OUTCOMES.has(c.outcome) && c.createdAt < run.createdAt)
    .slice(0, MAX_BASELINE_REPORTS);

  let outcome = suggestLocatorRepair(source, failureDom, []);
  let baselineReportId = '';
  for (const baseline of baselines) {
    const needsBaseline =
      outcome.status === 'none' &&
      (outcome.reason === 'no_passing_baseline' || outcome.reason === 'element_not_identified');
    if (!needsBaseline) break;
    const passing = await loadTraceArtifacts(baseline.reportId, run.testId);
    if (!passing?.snapshots) continue;
    baselineReportId = baseline.reportId;
    outcome = suggestLocatorRepair(source, failureDom, normalizedDoms(passing.snapshots));
  }
  if (outcome.status === 'none') {
    return { repair: null, reason: outcome.reason, detail: outcome.detail };
  }

  const patch = await createPatch(run, outcome);
  return locatorRepairsDb.insertIfAbsent({
    id: randomUUID(),
    testId: run.testId,
    fileId: run.fileId,
    project: run.project,
    reportId: run.reportId,
    baselineReportId,
    originalLocator: formatLocator(outcome.original),
    proposedLocator: formatLocator(outcome.proposed),
    confidence: outcome.confidence,
    evidence: outcome.evidence,
    limitations: [
      ...BASE_LIMITATIONS,
      patch.patch === null
        ? `No patch: ${patch.reason}.`
        : 'Patch paths are relative to the Playwright root directory; use `git apply --directory` if that is not the repository root.',
    ],
    patch: patch.patch,
    createdAt: new Date().toISOString(),
  });
}
