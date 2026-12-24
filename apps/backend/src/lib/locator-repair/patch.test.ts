import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { parseLocator, type RepairableLocator } from './locator.js';
import { buildLocatorPatch } from './patch.js';

const locator = (source: string): RepairableLocator => {
  const parsed = parseLocator(source);
  assert.ok(parsed);
  return parsed;
};
const original = locator("getByRole('button', { name: 'Sign in' })");
const proposed = locator("getByRole('button', { name: 'Log in' })");

/** Renders source the way Playwright 1.65 does, including its end-of-file lines. */
function codeframe(source: string, failing: number): string {
  const lines = [...source.split('\n'), '//'];
  return lines
    .flatMap((text, i) => {
      const n = i + 1;
      const row = `${n === failing ? '>' : ' '} ${n} |${text ? ` ${text}` : ''}`;
      return n === failing ? [row, '    |    ^ TimeoutError'] : [row];
    })
    .join('\n');
}

const build = (source: string, failing: number, file = 'login.spec.ts') =>
  buildLocatorPatch({ codeframe: codeframe(source, failing), file, original, proposed });

describe('buildLocatorPatch', () => {
  for (const [position, source, failing] of [
    ['middle', 'a\n\nb\n  await page.getByRole("button", {name: "Sign in"}).click();\nc\nd\n', 4],
    ['first line', "page.getByRole('button', { name: 'Sign in' });\nb\n", 1],
    ['last line', "a\npage.getByRole('button', { name: 'Sign in' });\n", 2],
  ] as const) {
    it(`applies with git and changes only the locator (${position})`, () => {
      const result = build(source, failing);
      assert.ok(result.patch);
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'locator-patch-'));
      try {
        fs.writeFileSync(path.join(dir, 'login.spec.ts'), source);
        execFileSync('git', ['apply', '-'], { cwd: dir, input: result.patch });
        const after = fs.readFileSync(path.join(dir, 'login.spec.ts'), 'utf8').split('\n');
        const expected = source.split('\n');
        assert.match(after[failing - 1], /Log in/);
        after.splice(failing - 1, 1);
        expected.splice(failing - 1, 1);
        assert.deepEqual(after, expected);
      } finally {
        fs.rmSync(dir, { recursive: true });
      }
    });
  }

  it('keeps the quote style of the original call', () => {
    const { patch } = build('page.getByRole("button", { name: "Sign in" });\n', 1);
    assert.match(patch ?? '', /^\+page\.getByRole\("button", \{ name: "Log in" \}\);$/m);
  });

  it('returns no patch when the locator is absent or repeated on the line', () => {
    const call = "page.getByRole('button', { name: 'Sign in' })";
    assert.equal(build('loginButton.click();\n', 1).patch, null);
    assert.equal(build(`${call}.or(${call});\n`, 1).patch, null);
  });

  it('returns no patch for a path that escapes the repository', () => {
    const source = "page.getByRole('button', { name: 'Sign in' });\n";
    for (const file of ['../login.spec.ts', '/etc/login.spec.ts', 'a\n+++ b/x']) {
      assert.equal(build(source, 1, file).patch, null);
    }
  });
});
