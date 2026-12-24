import { findLocatorCalls, formatLocator, type RepairableLocator, sameLocator } from './locator.js';

const CONTEXT_LINES = 3;
const CODEFRAME_LINE_RE = /^(>?)\s*(\d+) \|(?: (.*))?$/;

export interface PatchInput {
  codeframe: string;
  /** Path of the test file as the report records it. */
  file: string;
  original: RepairableLocator;
  proposed: RepairableLocator;
}

export type PatchResult =
  | { patch: string; line: number }
  | { patch: null; line: number | null; reason: string };

interface SourceLine {
  number: number;
  text: string;
}

function parseCodeframe(codeframe: string): { lines: SourceLine[]; failing: number | null } {
  const lines: SourceLine[] = [];
  let failing: number | null = null;
  for (const raw of codeframe.split('\n')) {
    const match = CODEFRAME_LINE_RE.exec(raw);
    if (!match) continue;
    const number = Number(match[2]);
    lines.push({ number, text: match[3] ?? '' });
    if (match[1]) failing = number;
  }
  // Playwright renders end-of-file as a blank line plus a synthetic `//` line.
  if (lines.at(-1)?.text === '//' && lines.at(-2)?.text === '') lines.splice(-2);
  return { lines, failing };
}

/** A path that is safe to place in a patch header: relative, with no parent segments. */
function isSafePath(file: string): boolean {
  if (!file || /[\n\r\t"\\]/.test(file) || /^(?:\/|[A-Za-z]:)/.test(file)) return false;
  return !file.split('/').includes('..');
}

/**
 * Builds a one-line unified diff from the source Playwright embeds in the report.
 * Only the failing line is touched, and only when the locator appears there once.
 */
export function buildLocatorPatch(input: PatchInput): PatchResult {
  const { lines, failing } = parseCodeframe(input.codeframe);
  const index = lines.findIndex((l) => l.number === failing);
  if (failing === null || index === -1) {
    return { patch: null, line: null, reason: 'The report has no source for the failing line' };
  }
  if (!isSafePath(input.file)) {
    return {
      patch: null,
      line: failing,
      reason: 'The report has no usable path for the test file',
    };
  }

  const { text } = lines[index];
  const calls = findLocatorCalls(text).filter((c) => sameLocator(c.locator, input.original));
  if (calls.length !== 1) {
    return {
      patch: null,
      line: failing,
      reason: 'The locator is not written exactly once on the failing line',
    };
  }
  const [call] = calls;
  const replacement = formatLocator(input.proposed, call.quote);
  const updated = text.slice(0, call.start) + replacement + text.slice(call.end);

  const leading = lines.slice(Math.max(0, index - CONTEXT_LINES), index);
  const trailing = lines.slice(index + 1, index + 1 + CONTEXT_LINES);
  const start = leading[0]?.number ?? failing;
  const count = leading.length + 1 + trailing.length;
  return {
    line: failing,
    patch: [
      `--- a/${input.file}`,
      `+++ b/${input.file}`,
      `@@ -${start},${count} +${start},${count} @@`,
      ...leading.map((l) => ` ${l.text}`),
      `-${text}`,
      `+${updated}`,
      ...trailing.map((l) => ` ${l.text}`),
      '',
    ].join('\n'),
  };
}
