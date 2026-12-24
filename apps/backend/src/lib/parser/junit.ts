import { createHash } from 'node:crypto';
import {
  type ReportFile,
  type ReportInfo,
  type ReportStats,
  type ReportTest,
  ReportTestOutcomeEnum,
} from '@playwright-reports/shared';
import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { stripAnsi } from '../ansi.js';

const MAX_FAILURE_CHARS = 20_000;
const HAS_TIME_ZONE = /(?:Z|[+-]\d{2}:?\d{2})$/i;
const NAMED_ENTITIES: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };

/** The upload is not a JUnit report we can read; the message is safe to show to the uploader. */
export class JUnitParseError extends Error {}

type XmlNode = Record<string, unknown>;
type JUnitReport = Omit<ReportInfo, 'metadata'>;

// Entities are decoded by `decode` instead, so entities a DOCTYPE declares are never expanded.
const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@',
  cdataPropName: '#cdata',
  parseTagValue: false,
  parseAttributeValue: false,
  processEntities: false,
  trimValues: false,
});

function decode(text: string): string {
  return text.replace(/&(?:#x([\da-f]+)|#(\d+)|(\w+));/gi, (match, hex, dec, name) => {
    if (name) return NAMED_ENTITIES[name] ?? match;
    const code = hex ? Number.parseInt(hex, 16) : Number.parseInt(dec, 10);
    return code <= 0x10ffff ? String.fromCodePoint(code) : match;
  });
}

const asArray = (value: unknown): unknown[] =>
  value === undefined ? [] : Array.isArray(value) ? value : [value];

/** Child elements with this name. Elements without attributes are parsed as plain strings. */
const children = (node: XmlNode, name: string): XmlNode[] =>
  asArray(node[name]).map((child) =>
    typeof child === 'object' && child !== null ? (child as XmlNode) : { '#text': child }
  );

const attr = (node: XmlNode, name: string): string | undefined => {
  const value = node[`@${name}`];
  return typeof value === 'string' ? decode(value).trim() || undefined : undefined;
};

const text = (node: XmlNode): string =>
  asArray(node['#text']).map(String).map(decode).join('') +
  asArray(node['#cdata']).map(String).join('');

/** JUnit durations are seconds; some tools add thousands separators. */
function durationMs(node: XmlNode): number | undefined {
  const seconds = Number.parseFloat((attr(node, 'time') ?? '').replaceAll(',', ''));
  return Number.isFinite(seconds) && seconds >= 0 ? Math.round(seconds * 1000) : undefined;
}

function failureMessage(node: XmlNode): string {
  const summary = stripAnsi(attr(node, 'message') ?? attr(node, 'type') ?? '').trim();
  const body = stripAnsi(text(node)).trim();
  const message = body.startsWith(summary) ? body : `${summary}\n${body}`.trim();
  // Java indents frames with a tab; the rest of the pipeline expects Node's four spaces.
  return message.replaceAll('\n\tat ', '\n    at ').slice(0, MAX_FAILURE_CHARS);
}

type Outcome = Pick<ReportTest, 'outcome' | 'results'>;

function outcomeOf(testcase: XmlNode): Outcome {
  const attempts = (name: string) =>
    children(testcase, name).map((node) => ({ status: 'failed', message: failureMessage(node) }));

  const failures = [...attempts('failure'), ...attempts('error')];
  if (failures.length > 0) {
    // Maven Surefire records each failed retry next to the original failure.
    const reruns = [...attempts('rerunFailure'), ...attempts('rerunError')];
    return { outcome: ReportTestOutcomeEnum.Unexpected, results: [...failures, ...reruns] };
  }

  const flaky = [...attempts('flakyFailure'), ...attempts('flakyError')];
  if (flaky.length > 0) {
    return { outcome: ReportTestOutcomeEnum.Flaky, results: [...flaky, { status: 'passed' }] };
  }

  const notRun = ['notrun', 'disabled'].includes(attr(testcase, 'status')?.toLowerCase() ?? '');
  if (testcase.skipped !== undefined || notRun) {
    return { outcome: ReportTestOutcomeEnum.Skipped, results: [{ status: 'skipped' }] };
  }
  return { outcome: ReportTestOutcomeEnum.Expected, results: [{ status: 'passed' }] };
}

const hash = (...parts: string[]) =>
  createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 20);

const emptyStats = (): ReportStats => ({
  total: 0,
  expected: 0,
  unexpected: 0,
  flaky: 0,
  skipped: 0,
});

function count(stats: ReportStats, outcome: ReportTest['outcome']) {
  const key = outcome as 'expected' | 'unexpected' | 'flaky' | 'skipped';
  stats.total += 1;
  stats[key] = (stats[key] ?? 0) + 1;
}

function parseRoot(xml: string): XmlNode {
  const invalid = XMLValidator.validate(xml);
  if (invalid !== true) {
    const { msg, line } = invalid.err;
    throw new JUnitParseError(`not valid XML (line ${line}: ${msg})`);
  }
  try {
    return parser.parse(xml) as XmlNode;
  } catch (error) {
    throw new JUnitParseError(error instanceof Error ? error.message : 'could not be parsed');
  }
}

/** Merge the JUnit XML files of one test run into a single report. */
export function parseJUnit(documents: string[], now = Date.now()): JUnitReport {
  const files = new Map<string, ReportFile>();
  const seen = new Map<string, number>();
  const stats = emptyStats();
  const startTimes: number[] = [];
  let duration = 0;

  const addTest = (testcase: XmlNode, suites: string[], inheritedFile: string | undefined) => {
    const className = attr(testcase, 'classname');
    const file = attr(testcase, 'file') ?? inheritedFile;
    const fileName = (file ?? className ?? suites.at(-1) ?? 'unknown').replaceAll('\\', '/');
    const name = attr(testcase, 'name') ?? 'Unnamed test';

    // Many tools name the suite after the file or class, which adds nothing.
    const path = [...new Set([...suites, className ?? ''])].filter(
      (part) => part && part !== file && part !== fileName
    );

    // Nothing in the format says whether a repeated name is a retry or another variant of the
    // test, so repeats are kept as separate tests rather than reported as flaky.
    const key = hash(fileName, ...path, name);
    const occurrence = (seen.get(key) ?? 0) + 1;
    seen.set(key, occurrence);

    const line = Number.parseInt(attr(testcase, 'line') ?? '', 10);
    const { outcome, results } = outcomeOf(testcase);

    let entry = files.get(fileName);
    if (!entry) {
      entry = { fileId: hash(fileName), fileName, stats: emptyStats(), tests: [] };
      files.set(fileName, entry);
    }
    entry.tests.push({
      testId: occurrence === 1 ? key : hash(key, String(occurrence)),
      title: occurrence === 1 ? name : `${name} (${occurrence})`,
      path,
      location: file && line > 0 ? { file: fileName, line } : undefined,
      duration: durationMs(testcase) ?? 0,
      outcome,
      results,
    });
    count(entry.stats, outcome);
    count(stats, outcome);
  };

  /** Returns the duration of the suite, preferring what the tool measured over the sum. */
  const addSuite = (suite: XmlNode, parents: string[] = [], inheritedFile?: string): number => {
    const suites = [...parents, attr(suite, 'name') ?? ''].filter(Boolean);
    const file = attr(suite, 'file') ?? inheritedFile;
    // Without a zone the time could be off by hours, which would misorder runs.
    const timestamp = attr(suite, 'timestamp');
    const startedAt = timestamp && HAS_TIME_ZONE.test(timestamp) ? Date.parse(timestamp) : NaN;
    if (startedAt > 0 && startedAt <= now) startTimes.push(startedAt);

    let sum = 0;
    for (const testcase of children(suite, 'testcase')) {
      addTest(testcase, suites, file);
      sum += durationMs(testcase) ?? 0;
    }
    for (const nested of children(suite, 'testsuite')) sum += addSuite(nested, suites, file);
    return durationMs(suite) ?? sum;
  };

  for (const document of documents) {
    const root = parseRoot(document.replace(/^\uFEFF/, ''));
    const suites = [...children(root, 'testsuites'), ...children(root, 'testsuite')];
    if (suites.length === 0) {
      throw new JUnitParseError('not a JUnit report: expected <testsuites> or <testsuite>');
    }
    for (const suite of suites) duration += addSuite(suite);
  }

  if (stats.total === 0) throw new JUnitParseError('the report contains no test cases');

  return {
    startTime: startTimes.reduce((earliest, time) => Math.min(earliest, time), now),
    duration,
    files: [...files.values()],
    stats: { ...stats, ok: stats.unexpected === 0 },
  };
}
