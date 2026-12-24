import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { DomNode } from '../parser/domNormalize.js';
import { formatLocator } from './locator.js';
import { suggestLocatorRepair } from './suggest.js';

interface ButtonSpec {
  text: string;
  testId?: string;
  type?: string;
  name?: string;
}

function page(...buttons: ButtonSpec[]): DomNode {
  const children = buttons.map(({ text, testId, type = 'button', name }) => ({
    tag: 'BUTTON',
    key: testId ? `data-testid=${testId}` : undefined,
    attrs: { type, ...(name ? { name } : {}) },
    text,
    children: [],
  }));
  return {
    tag: 'BODY',
    attrs: {},
    text: '',
    children: [{ tag: 'FORM', attrs: {}, text: '', children }],
  };
}

const signIn: ButtonSpec = { text: 'Sign in', testId: 'sign-in', type: 'submit', name: 'submit' };
const cancel: ButtonSpec = { text: 'Cancel', testId: 'cancel' };
const before = page(signIn, cancel);
const byRole = "getByRole('button', { name: 'Sign in' })";

function suggested(source: string, failure: DomNode, passing: DomNode[] = [before]) {
  const outcome = suggestLocatorRepair(source, failure, passing);
  assert.equal(outcome.status, 'suggested', JSON.stringify(outcome));
  return outcome as Extract<typeof outcome, { status: 'suggested' }>;
}

function refusal(source: string, failure: DomNode, passing: DomNode[] = [before]) {
  const outcome = suggestLocatorRepair(source, failure, passing);
  assert.equal(outcome.status, 'none', JSON.stringify(outcome));
  return (outcome as Extract<typeof outcome, { status: 'none' }>).reason;
}

describe('suggestLocatorRepair', () => {
  it('follows renamed button text and keeps the role strategy', () => {
    const result = suggested(byRole, page({ ...signIn, text: 'Log in' }, cancel));
    assert.equal(formatLocator(result.proposed), "getByRole('button', { name: 'Log in' })");
    assert.equal(result.confidence, 'high');
    assert.deepEqual(
      result.evidence.find((e) => e.signal === 'accessible name'),
      { signal: 'accessible name', before: 'Sign in', after: 'Log in', matches: false }
    );
  });

  it('follows a renamed test id', () => {
    const result = suggested(
      "getByTestId('sign-in')",
      page({ ...signIn, testId: 'login' }, cancel)
    );
    assert.equal(formatLocator(result.proposed), "getByTestId('login')");
  });

  it('reports low confidence when both text and test id changed', () => {
    const result = suggested(byRole, page({ ...signIn, text: 'Log in', testId: 'login' }, cancel));
    assert.equal(result.confidence, 'low');
  });

  it('is not blocked by sparse neighbours that share only their position', () => {
    const withLabel = (...buttons: ButtonSpec[]): DomNode => {
      const dom = page(...buttons);
      dom.children[0].children.unshift({ tag: 'LABEL', attrs: {}, text: 'Email', children: [] });
      return dom;
    };
    const failure = withLabel({ ...signIn, text: 'Log in', testId: 'login' }, cancel);
    const result = suggested(byRole, failure, [withLabel(signIn, cancel)]);
    assert.equal(formatLocator(result.proposed), "getByRole('button', { name: 'Log in' })");
  });

  it('skips passing snapshots where the locator is not unique', () => {
    const result = suggested(byRole, page({ ...signIn, text: 'Log in' }, cancel), [
      page(cancel),
      before,
    ]);
    assert.equal(formatLocator(result.proposed), "getByRole('button', { name: 'Log in' })");
  });

  it('does not retarget to a sibling when the element was removed', () => {
    const twins = page({ text: 'Save draft' }, { text: 'Save copy' });
    assert.equal(
      refusal("getByRole('button', { name: 'Save draft' })", page({ text: 'Save copy' }), [twins]),
      'no_similar_element'
    );
  });

  it('refuses when two elements are equally plausible', () => {
    const failure = page({ text: 'Save now' }, { text: 'Save later' });
    assert.equal(
      refusal("getByRole('button', { name: 'Save' })", failure, [page({ text: 'Save' })]),
      'locator_still_matches'
    );
    assert.equal(
      refusal("getByRole('button', { name: 'Save it' })", failure, [page({ text: 'Save it' })]),
      'ambiguous_candidates'
    );
  });

  it('refuses when the locator still matches, so slow pages are not "repaired"', () => {
    assert.equal(refusal(byRole, before), 'locator_still_matches');
  });

  it('refuses without a usable passing trace', () => {
    const failure = page({ ...signIn, text: 'Log in' });
    assert.equal(refusal(byRole, failure, []), 'no_passing_baseline');
    assert.equal(refusal(byRole, failure, [page(cancel)]), 'element_not_identified');
  });

  it('refuses locators it cannot parse', () => {
    assert.equal(refusal("locator('form').getByRole('button')", before), 'unsupported_locator');
  });
});
