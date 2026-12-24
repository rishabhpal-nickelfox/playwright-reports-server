import type { DomNode } from '../parser/domNormalize.js';
import type { RepairableLocator } from './locator.js';

/** A snapshot element with the user-facing properties Playwright locators query. */
export interface SnapshotElement {
  tag: string;
  role?: string;
  /** Accessible name, approximated from the attributes kept in the snapshot. */
  name: string;
  /** Text of the element and its descendants. */
  text: string;
  label: string;
  testId?: string;
  id?: string;
  attrs: Record<string, string>;
  /** Ancestor tags, used to compare where two elements sit in the page. */
  path: string;
  children: SnapshotElement[];
}

const TEXT_INPUT_TYPES = new Set(['', 'text', 'email', 'tel', 'url']);
const BUTTON_INPUT_TYPES = new Set(['button', 'submit', 'reset', 'image']);
const INPUT_ROLES: Record<string, string> = {
  checkbox: 'checkbox',
  radio: 'radio',
  number: 'spinbutton',
  range: 'slider',
  search: 'searchbox',
};
const TAG_ROLES: Record<string, string> = {
  BUTTON: 'button',
  TEXTAREA: 'textbox',
  SELECT: 'combobox',
  IMG: 'img',
  NAV: 'navigation',
  MAIN: 'main',
  DIALOG: 'dialog',
  TABLE: 'table',
  LI: 'listitem',
};
const FORM_FIELDS = new Set(['INPUT', 'TEXTAREA', 'SELECT']);
const NAMED_BY_CONTENT = new Set([
  'button',
  'link',
  'heading',
  'tab',
  'menuitem',
  'option',
  'checkbox',
  'radio',
  'switch',
]);

function collapse(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function keyValue(node: DomNode, attribute: string): string | undefined {
  const prefix = `${attribute}=`;
  return node.key?.startsWith(prefix) ? node.key.slice(prefix.length) : undefined;
}

function roleOf(node: DomNode): string | undefined {
  if (node.attrs.role) return node.attrs.role.split(' ')[0];
  if (/^H[1-6]$/.test(node.tag)) return 'heading';
  if (node.tag === 'A') return node.attrs.href === undefined ? undefined : 'link';
  if (node.tag === 'INPUT') {
    const type = (node.attrs.type ?? '').toLowerCase();
    if (TEXT_INPUT_TYPES.has(type)) return 'textbox';
    return BUTTON_INPUT_TYPES.has(type) ? 'button' : INPUT_ROLES[type];
  }
  return TAG_ROLES[node.tag];
}

function isHidden(node: DomNode): boolean {
  return node.attrs.hidden !== undefined || node.attrs['aria-hidden'] === 'true';
}

function textOf(node: DomNode): string {
  if (isHidden(node)) return '';
  return collapse([node.text, ...node.children.map(textOf)].join(' '));
}

/** Flattens a snapshot into its visible elements, in document order. */
export function collectElements(root: DomNode): SnapshotElement[] {
  const labels = new Map<string, string>();
  const readLabels = (node: DomNode): void => {
    if (node.tag === 'LABEL' && node.attrs.for) labels.set(node.attrs.for, textOf(node));
    for (const child of node.children) readLabels(child);
  };
  readLabels(root);

  const out: SnapshotElement[] = [];
  const visit = (node: DomNode, path: string, wrappingLabel: string): SnapshotElement | null => {
    if (isHidden(node)) return null;
    const { attrs } = node;
    const text = textOf(node);
    const role = roleOf(node);
    const id = keyValue(node, 'id');
    const isField = FORM_FIELDS.has(node.tag);
    const label =
      attrs['aria-label'] || (isField ? ((id && labels.get(id)) ?? wrappingLabel) : '') || '';
    const inputButton = node.tag === 'INPUT' && role === 'button' ? attrs.value : undefined;
    const content = role && NAMED_BY_CONTENT.has(role) && !isField ? text : '';
    const element: SnapshotElement = {
      tag: node.tag,
      role,
      name: label || inputButton || attrs.alt || content || attrs.title || attrs.placeholder || '',
      text,
      label,
      testId: keyValue(node, 'data-testid'),
      id,
      attrs,
      path,
      children: [],
    };
    out.push(element);
    const childLabel = node.tag === 'LABEL' ? text : wrappingLabel;
    for (const child of node.children) {
      const childElement = visit(child, path ? `${path} > ${node.tag}` : node.tag, childLabel);
      if (childElement) element.children.push(childElement);
    }
    return element;
  };
  visit(root, '', '');
  return out;
}

function matchesText(actual: string | undefined, wanted: string, exact: boolean): boolean {
  if (!actual) return false;
  const value = collapse(actual);
  const target = collapse(wanted);
  return exact ? value === target : value.toLowerCase().includes(target.toLowerCase());
}

/** Elements a locator would resolve to, following Playwright's matching rules. */
export function resolveLocator(
  locator: RepairableLocator,
  elements: SnapshotElement[]
): SnapshotElement[] {
  switch (locator.kind) {
    case 'testId':
      return elements.filter((e) => e.testId === locator.value);
    case 'id':
      return elements.filter((e) => e.id === locator.value);
    case 'role':
      return elements.filter(
        (e) =>
          e.role === locator.role &&
          (locator.name === undefined || matchesText(e.name, locator.name, locator.exact))
      );
    case 'label':
      return elements.filter((e) => matchesText(e.label, locator.value, locator.exact));
    case 'placeholder':
      return elements.filter((e) => matchesText(e.attrs.placeholder, locator.value, locator.exact));
    case 'altText':
      return elements.filter((e) => matchesText(e.attrs.alt, locator.value, locator.exact));
    case 'title':
      return elements.filter((e) => matchesText(e.attrs.title, locator.value, locator.exact));
    case 'text': {
      const hit = (e: SnapshotElement) => matchesText(e.text, locator.value, locator.exact);
      // getByText targets the innermost element containing the text.
      return elements.filter((e) => hit(e) && !e.children.some(hit));
    }
  }
}
