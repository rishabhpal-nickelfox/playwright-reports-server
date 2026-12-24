import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { DomNode } from '../parser/domNormalize.js';
import { collectElements, resolveLocator } from './elements.js';
import { parseLocator } from './locator.js';

function node(tag: string, props: Partial<DomNode> = {}, children: DomNode[] = []): DomNode {
  return { tag, attrs: {}, text: '', ...props, children };
}

const elements = collectElements(
  node('BODY', {}, [
    node('LABEL', { attrs: { for: 'email' }, text: 'Email' }),
    node('INPUT', { key: 'id=email', attrs: { type: 'email', placeholder: 'you@example.test' } }),
    node('LABEL', { text: 'Remember me' }, [node('INPUT', { attrs: { type: 'checkbox' } })]),
    node('BUTTON', { key: 'data-testid=save' }, [node('SPAN', { text: 'Save changes' })]),
    node('BUTTON', { attrs: { 'aria-label': 'Close' }, text: '×' }),
    node('BUTTON', { attrs: { hidden: '' }, text: 'Save changes' }),
  ])
);

function tagsMatching(source: string): string[] {
  const locator = parseLocator(source);
  assert.ok(locator);
  return resolveLocator(locator, elements).map((e) => e.tag);
}

describe('resolveLocator', () => {
  const cases: Array<[string, string[]]> = [
    ["getByLabel('Email')", ['INPUT']],
    ["getByRole('textbox', { name: 'email' })", ['INPUT']],
    ["getByRole('textbox', { name: 'email', exact: true })", []],
    ["getByRole('checkbox', { name: 'Remember me' })", ['INPUT']],
    ["getByPlaceholder('you@')", ['INPUT']],
    ["getByTestId('save')", ['BUTTON']],
    ["getByRole('button', { name: 'save' })", ['BUTTON']],
    ["getByRole('button', { name: 'Close' })", ['BUTTON']],
    ["getByRole('button')", ['BUTTON', 'BUTTON']],
    ["getByText('Save changes')", ['SPAN']],
  ];
  for (const [source, expected] of cases) {
    it(`${source} -> [${expected}]`, () => assert.deepEqual(tagsMatching(source), expected));
  }
});
