import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { JUnitParseError, parseJUnit } from './junit.js';

const suite = (body: string, attrs = 'name="s"') => `<testsuite ${attrs}>${body}</testsuite>`;
const tests = (...xml: string[]) => parseJUnit(xml).files.flatMap((file) => file.tests);
const refuses = (xml: string, message: RegExp) =>
  assert.throws(
    () => parseJUnit([xml]),
    (error) => error instanceof JUnitParseError && message.test(error.message)
  );

describe('parseJUnit', () => {
  it("reads Playwright's own JUnit output", () => {
    const report = parseJUnit([
      `<testsuites id="" name="" tests="3" failures="1" skipped="1" errors="0" time="4.5">
<testsuite name="login.spec.ts" timestamp="2026-01-02T03:04:05.000Z" hostname="chromium" time="4.2">
<testcase name="auth › signs in" classname="login.spec.ts" time="1.25"></testcase>
<testcase name="auth › signs out" classname="login.spec.ts" time="2">
<failure message="login.spec.ts:9:5 signs out" type="FAILURE"><![CDATA[  [chromium] › login.spec.ts:9:5

    Error: expect(a < b && c)]]></failure>
</testcase>
<testcase name="later" classname="login.spec.ts" time="0"><skipped></skipped></testcase>
</testsuite></testsuites>`,
    ]);

    assert.equal(report.duration, 4500);
    assert.equal(report.startTime, Date.parse('2026-01-02T03:04:05Z'));
    assert.deepEqual(report.stats, {
      total: 3,
      expected: 1,
      unexpected: 1,
      flaky: 0,
      skipped: 1,
      ok: false,
    });
    assert.equal(report.files.length, 1);
    assert.equal(report.files[0].fileName, 'login.spec.ts');
    const [passed, failed] = report.files[0].tests;
    assert.equal(passed.duration, 1250);
    assert.deepEqual(passed.path, []);
    assert.match(failed.results?.[0].message ?? '', /^login\.spec\.ts:9:5 signs out\n/);
    assert.match(failed.results?.[0].message ?? '', /expect\(a < b && c\)/);
  });

  it('reads pytest output, which has a class name but no file', () => {
    const [test] = tests(
      `<?xml version="1.0" encoding="utf-8"?><testsuites>${suite(
        '<testcase classname="tests.test_cart.TestCart" name="test_total[1-2]" time="0.01"><error message="failed on setup">trace</error></testcase>'
      )}</testsuites>`
    );
    assert.equal(test.title, 'test_total[1-2]');
    assert.equal(test.outcome, 'unexpected');
    assert.equal(test.results?.[0].message, 'failed on setup\ntrace');
  });

  it('reports a Surefire test that passed on retry as flaky', () => {
    const [flaky, failed] = tests(
      suite(`<testcase classname="A" name="x"><flakyFailure message="slow"/></testcase>
        <testcase classname="A" name="y"><failure message="no"/><rerunFailure message="no again"/></testcase>`)
    );
    assert.equal(flaky.outcome, 'flaky');
    assert.deepEqual(
      flaky.results?.map((r) => r.status),
      ['failed', 'passed']
    );
    assert.equal(failed.outcome, 'unexpected');
    assert.equal(failed.results?.length, 2);
  });

  it('separates a Java stack trace from its message', () => {
    const [test] = tests(
      suite(
        '<testcase classname="A" name="x"><failure message="boom">boom\n\tat com.acme.A.x(A.java:5)</failure></testcase>'
      )
    );
    assert.equal(test.results?.[0].message, 'boom\n    at com.acme.A.x(A.java:5)');
  });

  it('merges files, nested suites and inherited file names', () => {
    const report = parseJUnit([
      `<testsuites>${suite(
        suite('<testcase name="a" line="7" time="1"/>', 'name="inner"'),
        'name="outer" file="src\\a.test.js"'
      )}</testsuites>`,
      suite('<testcase name="b" file="b.test.js" time="1,000.5"/>'),
    ]);
    assert.deepEqual(
      report.files.map((f) => f.fileName),
      ['src/a.test.js', 'b.test.js']
    );
    assert.deepEqual(report.files[0].tests[0].location, { file: 'src/a.test.js', line: 7 });
    assert.equal(report.duration, 1_001_500);
  });

  it('gives a test the same id in every run, whatever its result', () => {
    const [before] = tests(suite('<testcase classname="A" name="x" time="1"/>'));
    const [after] = tests(
      suite(
        '<testcase classname="A" name="x" time="9"><failure/></testcase>',
        'name="s" hostname="ci-7"'
      )
    );
    assert.equal(before.testId, after.testId);
  });

  it("tells apart tests that differ only by suite, as in Node's own output", () => {
    const cart = '<testcase name="adds" classname="test" file="/a.test.js"/>';
    const both = tests(
      `<testsuites>${suite(cart, 'name="cart"')}${suite(cart, 'name="other"')}</testsuites>`
    );
    assert.deepEqual(
      both.map((t) => [t.title, t.path]),
      [
        ['adds', ['cart', 'test']],
        ['adds', ['other', 'test']],
      ]
    );
    const [alone] = tests(suite(cart, 'name="other"'));
    assert.equal(alone.testId, both[1].testId);
  });

  it('keeps tests that share a name apart without calling them flaky', () => {
    const repeated = tests(
      suite(
        '<testcase classname="A" name="x"/><testcase classname="A" name="x"><failure/></testcase>'
      )
    );
    assert.deepEqual(
      repeated.map((t) => t.title),
      ['x', 'x (2)']
    );
    assert.notEqual(repeated[0].testId, repeated[1].testId);
    assert.deepEqual(
      repeated.map((t) => t.outcome),
      ['expected', 'unexpected']
    );
  });

  it('uses the upload time when the timestamp has no zone or is in the future', () => {
    const now = Date.parse('2026-06-01T00:00:00Z');
    for (const timestamp of ['2026-05-01T10:00:00', '2030-01-01T00:00:00Z', 'yesterday']) {
      const xml = suite('<testcase name="a"/>', `name="s" timestamp="${timestamp}"`);
      assert.equal(parseJUnit([xml], now).startTime, now, timestamp);
    }
  });

  it('decodes entities once and leaves CDATA alone', () => {
    const [test] = tests(
      suite(
        '<testcase name="a &amp;lt; b &#x26; c"><failure>&lt;p&gt;<![CDATA[<!DOCTYPE html>&amp;]]></failure></testcase>'
      )
    );
    assert.equal(test.title, 'a &lt; b & c');
    assert.equal(test.results?.[0].message, '<p><!DOCTYPE html>&amp;');
  });

  it('does not expand entities declared by the document', () => {
    const [test] = tests(
      `<!DOCTYPE t [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;">]>${suite('<testcase name="x &b;"/>')}`
    );
    assert.equal(test.title, 'x &b;');
  });

  it('refuses anything that is not a complete JUnit report', () => {
    refuses('', /not valid XML/);
    refuses('{"tests": []}', /not valid XML/);
    refuses('<testsuite name="s"><testcase name="a"/>', /not valid XML/);
    refuses('<html><body/></html>', /not a JUnit report/);
    refuses('<testsuites/>', /no test cases/);
    refuses('<testsuite>'.repeat(5000) + '</testsuite>'.repeat(5000), /nested/i);
  });
});
