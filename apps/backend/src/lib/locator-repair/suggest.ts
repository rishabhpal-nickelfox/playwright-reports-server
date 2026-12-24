import type {
  LocatorRepairConfidence,
  LocatorRepairEvidence,
  NoLocatorRepairReason,
} from '@playwright-reports/shared';
import type { DomNode } from '../parser/domNormalize.js';
import { collectElements, resolveLocator, type SnapshotElement } from './elements.js';
import { parseLocator, type RepairableLocator } from './locator.js';

export type RepairOutcome =
  | {
      status: 'suggested';
      original: RepairableLocator;
      proposed: RepairableLocator;
      confidence: LocatorRepairConfidence;
      score: number;
      evidence: LocatorRepairEvidence[];
    }
  | { status: 'none'; reason: NoLocatorRepairReason; detail: string };

const MIN_SCORE = 0.5;
const MIN_MARGIN = 0.15;
const HIGH_SCORE = 0.8;
const MEDIUM_SCORE = 0.65;
const NAME_MAX = 80;

interface Signal {
  signal: string;
  weight: number;
  read: (element: SnapshotElement) => string | undefined;
  fuzzy?: boolean;
}

// Weighted by how strongly each property identifies an element across releases.
const SIGNALS: Signal[] = [
  { signal: 'test id', weight: 4, read: (e) => e.testId },
  { signal: 'id', weight: 3, read: (e) => e.id },
  { signal: 'accessible name', weight: 3, read: (e) => e.name, fuzzy: true },
  { signal: 'name attribute', weight: 2, read: (e) => e.attrs.name },
  { signal: 'placeholder', weight: 2, read: (e) => e.attrs.placeholder },
  { signal: 'link target', weight: 2, read: (e) => e.attrs.href },
  { signal: 'position in page', weight: 2, read: (e) => e.path },
  { signal: 'input type', weight: 1, read: (e) => e.attrs.type },
  { signal: 'role', weight: 1, read: (e) => e.role ?? e.tag.toLowerCase() },
];

function wordOverlap(a: string, b: string): number {
  const words = (s: string) => new Set(s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);
  const left = words(a);
  const right = words(b);
  const union = new Set([...left, ...right]).size;
  if (union === 0) return a === b ? 1 : 0;
  return [...left].filter((w) => right.has(w)).length / union;
}

/** Share of the original element's identifying properties the other one still has (0-1). */
function similarity(original: SnapshotElement, other: SnapshotElement): number {
  return overlap(original, other, false);
}

/**
 * Like `similarity`, but also counts properties only the other element has, so a
 * sparse element cannot look identical just because it has little to compare.
 */
function mutualSimilarity(a: SnapshotElement, b: SnapshotElement): number {
  return overlap(a, b, true);
}

function overlap(original: SnapshotElement, other: SnapshotElement, mutual: boolean): number {
  let total = 0;
  let matched = 0;
  for (const { weight, read, fuzzy } of SIGNALS) {
    const before = read(original) ?? '';
    const after = read(other) ?? '';
    if (!before && !(mutual && after)) continue;
    total += weight;
    matched += weight * (fuzzy ? wordOverlap(before, after) : Number(before === after));
  }
  return total === 0 ? 0 : matched / total;
}

function collectEvidence(before: SnapshotElement, after: SnapshotElement): LocatorRepairEvidence[] {
  return SIGNALS.flatMap(({ signal, read }) => {
    const was = read(before) ?? '';
    const now = read(after) ?? '';
    return was || now ? [{ signal, before: was, after: now, matches: was === now }] : [];
  });
}

/** Locators for an element, starting with the strategy the test already uses. */
function locatorsFor(element: SnapshotElement, original: RepairableLocator): RepairableLocator[] {
  const options: RepairableLocator[] = [];
  const { attrs, name, role, text } = element;
  if (element.testId) options.push({ kind: 'testId', value: element.testId });
  if (role && name && name.length <= NAME_MAX) {
    options.push({ kind: 'role', role, name, exact: false });
    options.push({ kind: 'role', role, name, exact: true });
  }
  const add = (kind: 'label' | 'placeholder' | 'altText' | 'title' | 'text', value?: string) => {
    if (!value || value.length > NAME_MAX) return;
    options.push({ kind, value, exact: false }, { kind, value, exact: true });
  };
  add('label', element.label);
  add('placeholder', attrs.placeholder);
  add('altText', attrs.alt);
  add('text', text);
  add('title', attrs.title);
  if (element.id && /^[A-Za-z_][\w-]*$/.test(element.id)) {
    options.push({ kind: 'id', value: element.id });
  }
  return [
    ...options.filter((o) => o.kind === original.kind),
    ...options.filter((o) => o.kind !== original.kind),
  ];
}

function none(reason: NoLocatorRepairReason, detail: string): RepairOutcome {
  return { status: 'none', reason, detail };
}

/**
 * Proposes a replacement for a locator that no longer matches, by recognising the
 * element it used to find. `passingDoms` are snapshots from passing runs, best first.
 */
export function suggestLocatorRepair(
  source: string,
  failureDom: DomNode,
  passingDoms: Iterable<DomNode>
): RepairOutcome {
  const original = parseLocator(source);
  if (!original) {
    return none('unsupported_locator', `Repairs do not support the locator ${source}`);
  }

  const current = collectElements(failureDom);
  const stillMatching = resolveLocator(original, current).length;
  if (stillMatching > 0) {
    return none(
      'locator_still_matches',
      `The locator matches ${stillMatching} element(s) at the point of failure, so it has not drifted`
    );
  }

  let sawBaseline = false;
  let baseline: SnapshotElement[] = [];
  let target: SnapshotElement | undefined;
  for (const dom of passingDoms) {
    sawBaseline = true;
    const elements = collectElements(dom);
    const matches = resolveLocator(original, elements);
    if (matches.length !== 1) continue;
    baseline = elements;
    target = matches[0];
    break;
  }
  if (!sawBaseline) {
    return none('no_passing_baseline', 'No earlier passing run of this test has a trace');
  }
  if (!target) {
    return none(
      'element_not_identified',
      'The locator does not match exactly one element in any passing trace'
    );
  }

  const ranked = current
    .map((element) => ({ element, score: similarity(target, element) }))
    .sort((a, b) => b.score - a.score);
  const best = ranked[0];
  if (!best || best.score < MIN_SCORE) {
    return none('no_similar_element', 'No element at the point of failure resembles the original');
  }
  if (ranked[1] && best.score - ranked[1].score < MIN_MARGIN) {
    return none('ambiguous_candidates', 'Several elements resemble the original equally well');
  }
  // An element that already existed next to the original is not its replacement.
  const targetScore = mutualSimilarity(target, best.element);
  const claimed = baseline.some(
    (other) => other !== target && mutualSimilarity(other, best.element) > targetScore
  );
  if (claimed) {
    return none(
      'no_similar_element',
      'The closest element already existed alongside the original, which appears to be gone'
    );
  }

  const proposed = locatorsFor(best.element, original).find((locator) => {
    const matches = resolveLocator(locator, current);
    return matches.length === 1 && matches[0] === best.element;
  });
  if (!proposed) {
    return none('no_unique_locator', 'The matching element has no locator that is unique');
  }

  const { score } = best;
  return {
    status: 'suggested',
    original,
    proposed,
    confidence: score >= HIGH_SCORE ? 'high' : score >= MEDIUM_SCORE ? 'medium' : 'low',
    score: Math.round(score * 100) / 100,
    evidence: collectEvidence(target, best.element),
  };
}
