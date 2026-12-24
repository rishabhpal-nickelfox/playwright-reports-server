import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { describe, it } from 'node:test';
import { actionBeforeAfterDom, parseTrace } from './trace-snapshot.js';
import type { TraceZip } from './trace-zip.js';

function traceZip(entries: unknown[]): TraceZip {
  const body = entries.map((e) => JSON.stringify(e)).join('\n');
  return {
    files: [{ type: 'File', path: '1-trace.trace', stream: () => Readable.from([body]) }],
  } as unknown as TraceZip;
}

const page = (label: string) => ['HTML', {}, ['BODY', {}, ['BUTTON', {}, label]]];
const failure = { type: 'after', callId: 'call@2', error: { message: 'Timeout' } };
const frame = { frameId: 'frame@1', isMainFrame: true };

async function failingActionDom(entries: unknown[]) {
  const { snapshots } = await parseTrace(traceZip(entries));
  assert.ok(snapshots);
  assert.equal(snapshots.failingCallId, 'call@2');
  return actionBeforeAfterDom(snapshots, 'call@2');
}

describe('parseTrace', () => {
  it('links snapshots to the failing action by snapshotName (trace format < 10)', async () => {
    const dom = await failingActionDom([
      {
        type: 'frame-snapshot',
        snapshot: { ...frame, snapshotName: 'before@call@2', html: page('a') },
      },
      failure,
      {
        type: 'frame-snapshot',
        snapshot: { ...frame, snapshotName: 'after@call@2', html: page('b') },
      },
    ]);
    assert.match(JSON.stringify(dom.before), /"a"/);
    assert.match(JSON.stringify(dom.after), /"b"/);
  });

  it('links snapshots to the failing action by callId and phase (trace format 10)', async () => {
    const dom = await failingActionDom([
      {
        type: 'frame-snapshot',
        snapshot: { ...frame, callId: 'call@2', phase: 'before', html: page('a') },
      },
      failure,
      {
        type: 'frame-snapshot',
        snapshot: { ...frame, callId: 'call@2', phase: 'after', html: page('b') },
      },
    ]);
    assert.match(JSON.stringify(dom.before), /"a"/);
    assert.match(JSON.stringify(dom.after), /"b"/);
  });

  it('resolves back-references by post-order node index', async () => {
    const first = [
      'HTML',
      {},
      ['BODY', {}, ['H1', {}, 'Account'], ['BUTTON', { id: 'save' }, 'Save']],
    ];
    // Post-order: 0 'Account', 1 H1, 2 'Save', 3 BUTTON, 4 BODY, 5 HTML.
    const second = ['HTML', {}, ['BODY', {}, [[1, 1]], [[1, 3]], ['P', {}, 'Saved']]];
    const dom = await failingActionDom([
      {
        type: 'frame-snapshot',
        snapshot: { ...frame, callId: 'call@2', phase: 'before', html: first },
      },
      failure,
      {
        type: 'frame-snapshot',
        snapshot: { ...frame, callId: 'call@2', phase: 'after', html: second },
      },
    ]);
    assert.deepEqual(dom.after, {
      tag: 'HTML',
      attrs: {},
      children: [
        {
          tag: 'BODY',
          attrs: {},
          children: [
            { tag: 'H1', attrs: {}, children: ['Account'] },
            { tag: 'BUTTON', attrs: { id: 'save' }, children: ['Save'] },
            { tag: 'P', attrs: {}, children: ['Saved'] },
          ],
        },
      ],
    });
  });

  it('reads screencast frames referenced by sha1 or by file', async () => {
    const { screencastFrames } = await parseTrace(
      traceZip([
        { type: 'screencast-frame', file: 'screencast/page@1-20.jpeg', timestamp: 20 },
        { type: 'screencast-frame', sha1: 'abc.jpeg', timestamp: 10 },
      ])
    );
    assert.deepEqual(screencastFrames, [
      { timestamp: 10, sha1: 'abc.jpeg' },
      { timestamp: 20, sha1: 'screencast/page@1-20.jpeg' },
    ]);
  });
});
