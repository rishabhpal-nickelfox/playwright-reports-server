import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { findLocatorCalls, formatLocator, parseLocator } from './locator.js';

describe('parseLocator', () => {
  const roundTrips = [
    "getByTestId('sign-in')",
    "getByRole('button', { name: 'Sign in' })",
    "getByRole('button', { name: 'Sign in', exact: true })",
    "getByRole('main')",
    "getByLabel('Email')",
    "getByText('It\\'s saved (draft)', { exact: true })",
    "locator('#email')",
  ];
  for (const source of roundTrips) {
    it(`round-trips ${source}`, () => {
      const parsed = parseLocator(source);
      assert.ok(parsed);
      assert.equal(formatLocator(parsed), source);
    });
  }

  it('reads a data-testid CSS selector as a test id', () => {
    assert.deepEqual(parseLocator(`locator('[data-testid="save"]')`), {
      kind: 'testId',
      value: 'save',
    });
  });

  const unsupported = [
    "getByRole('button', { name: /sign in/i })",
    "getByRole('button', { name: 'Sign in' }).first()",
    "locator('form').getByRole('button')",
    "getByRole('button', { name: 'Sign in', pressed: true })",
    "locator('.btn > span')",
    `getByText(\`Hello \${user}\`)`,
    "getByTestId('')",
  ];
  for (const source of unsupported) {
    it(`rejects ${source}`, () => assert.equal(parseLocator(source), null));
  }
});

describe('findLocatorCalls', () => {
  it('locates a call, its quote style and a name containing parentheses', () => {
    const line = '  await page.getByText("Save (draft)").click();';
    const [call, ...rest] = findLocatorCalls(line);
    assert.equal(rest.length, 0);
    assert.equal(line.slice(call.start, call.end), 'getByText("Save (draft)")');
    assert.equal(call.quote, '"');
  });
});
