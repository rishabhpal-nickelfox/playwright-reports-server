/**
 * Parses the single-call locators a repair can reason about. Chains, regular
 * expressions, `.filter()`, `.nth()` and arbitrary CSS return null: guessing at
 * those could silently retarget a test.
 */
export type AttributeKind = 'label' | 'placeholder' | 'altText' | 'title';

export type RepairableLocator =
  | { kind: 'testId'; value: string }
  | { kind: 'id'; value: string }
  | { kind: 'role'; role: string; name?: string; exact: boolean }
  | { kind: 'text' | AttributeKind; value: string; exact: boolean };

export type Quote = "'" | '"' | '`';

const TEXT_METHODS = {
  getByText: 'text',
  getByLabel: 'label',
  getByPlaceholder: 'placeholder',
  getByAltText: 'altText',
  getByTitle: 'title',
} as const;

const METHOD_BY_KIND = {
  text: 'getByText',
  label: 'getByLabel',
  placeholder: 'getByPlaceholder',
  altText: 'getByAltText',
  title: 'getByTitle',
} as const;

const STRING = String.raw`'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|\`(?:[^\`\\\n]|\\.)*\``;
const CALL_RE = new RegExp(
  String.raw`^(getByTestId|getByRole|getByText|getByLabel|getByPlaceholder|getByAltText|getByTitle|locator)\(\s*(${STRING})\s*(?:,\s*\{([^{}]*)\}\s*)?\)$`
);
const OPTION_RE = new RegExp(String.raw`^\s*(name|exact)\s*:\s*(${STRING}|true|false)\s*(?:,|$)`);
const CSS_ID_RE = /^#([A-Za-z_][\w-]*)$/;
const CSS_TEST_ID_RE = /^\[data-testid=(?:"([^"\\]+)"|'([^'\\]+)')\]$/;
const CALL_START_RE = /\b(?:getBy(?:TestId|Role|Text|Label|Placeholder|AltText|Title)|locator)\(/g;

function unquote(literal: string): string | null {
  const body = literal.slice(1, -1);
  if (literal[0] === '`' && body.includes('${')) return null;
  // Only quote and backslash escapes have an unambiguous meaning here.
  if (/\\[^'"`\\]/.test(body)) return null;
  return body.replace(/\\(.)/g, '$1');
}

function parseOptions(source: string | undefined): { name?: string; exact: boolean } | null {
  const out: { name?: string; exact: boolean } = { exact: false };
  let rest = source ?? '';
  while (rest.trim()) {
    const match = OPTION_RE.exec(rest);
    if (!match) return null;
    const [whole, key, value] = match;
    if (key === 'exact') {
      if (value !== 'true' && value !== 'false') return null;
      out.exact = value === 'true';
    } else {
      if (value === 'true' || value === 'false') return null;
      const name = unquote(value);
      if (name === null) return null;
      out.name = name;
    }
    rest = rest.slice(whole.length);
  }
  return out;
}

export function parseLocator(source: string): RepairableLocator | null {
  const match = CALL_RE.exec(source.trim());
  if (!match) return null;
  const [, method, literal, optionSource] = match;
  const value = unquote(literal);
  if (!value) return null;

  if (method === 'getByTestId' || method === 'locator') {
    if (optionSource !== undefined) return null;
    if (method === 'getByTestId') return { kind: 'testId', value };
    const id = CSS_ID_RE.exec(value);
    if (id) return { kind: 'id', value: id[1] };
    const testId = CSS_TEST_ID_RE.exec(value);
    return testId ? { kind: 'testId', value: testId[1] ?? testId[2] } : null;
  }

  const options = parseOptions(optionSource);
  if (!options) return null;
  if (method === 'getByRole') {
    return { kind: 'role', role: value, name: options.name, exact: options.exact };
  }
  if (options.name !== undefined) return null;
  const kind = TEXT_METHODS[method as keyof typeof TEXT_METHODS];
  return { kind, value, exact: options.exact };
}

export function formatLocator(locator: RepairableLocator, quote: Quote = "'"): string {
  const str = (value: string) => {
    const escaped = value.replace(/\\/g, '\\\\').replaceAll(quote, `\\${quote}`);
    return `${quote}${quote === '`' ? escaped.replaceAll('${', '\\${') : escaped}${quote}`;
  };
  switch (locator.kind) {
    case 'testId':
      return `getByTestId(${str(locator.value)})`;
    case 'id':
      return `locator(${str(`#${locator.value}`)})`;
    case 'role': {
      const options = [
        locator.name === undefined ? undefined : `name: ${str(locator.name)}`,
        locator.exact ? 'exact: true' : undefined,
      ].filter(Boolean);
      const suffix = options.length > 0 ? `, { ${options.join(', ')} }` : '';
      return `getByRole(${str(locator.role)}${suffix})`;
    }
    default: {
      const suffix = locator.exact ? ', { exact: true }' : '';
      return `${METHOD_BY_KIND[locator.kind]}(${str(locator.value)}${suffix})`;
    }
  }
}

export function sameLocator(a: RepairableLocator, b: RepairableLocator): boolean {
  return formatLocator(a) === formatLocator(b);
}

export interface LocatorCall {
  start: number;
  end: number;
  quote: Quote;
  locator: RepairableLocator;
}

/** Finds the repairable locator calls written on one line of source. */
export function findLocatorCalls(line: string): LocatorCall[] {
  const calls: LocatorCall[] = [];
  for (const match of line.matchAll(CALL_START_RE)) {
    const start = match.index;
    // Grow to each closing parenthesis until the call parses; names may contain parentheses.
    for (let end = line.indexOf(')', start); end !== -1; end = line.indexOf(')', end + 1)) {
      const locator = parseLocator(line.slice(start, end + 1));
      if (!locator) continue;
      const quote = line.slice(start + match[0].length).trimStart()[0] as Quote;
      calls.push({ start, end: end + 1, quote, locator });
      break;
    }
  }
  return calls;
}
