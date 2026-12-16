import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AnalysisResult, ReadingState } from '../src/shared';
import { diagramSelection } from '../src/ui/feature-reading-model';
import { callStepKey } from '../src/ui/function-sequence-model';
import { defaults } from '../src/ui/workbench-primitives';

const ids = ['first', 'repeat'];
const result = {
  nodes: [{ node_id: 'write', kind: 'function' }], evidence: [],
  function_walkthroughs: [{ id: 'save', steps: ids.map(id => ({ id, kind: 'call', to_node_id: 'write' })) }],
  reading_guide: {
    steps: ids.map(id => ({ id, node_ids: ['write'], evidence_ids: [] })),
    paths: [{ id: 'save', step_ids: ids, lanes: [], failure_ids: [], role_ids: [], files: [] }],
    roles: [], handoffs: [{ id: 'repeat', evidence_ids: [] }], files: [],
  },
} as unknown as AnalysisResult;

test('diagram navigation keeps the exact occurrence of a repeated function call', () => {
  const position: ReadingState = { ...defaults, entrance: 'walk', view: 'timeline', reading_path: 'save', selected: 'step:repeat' };
  const call = diagramSelection(result, position, 'functions', 'calls');
  assert.equal(call.selected, callStepKey('save', 'repeat'));
  assert.equal(call.function_path, 'save');
  const current = { ...position, ...call, view: 'functions' };
  assert.equal(diagramSelection(result, current, 'functions', 'time').selected, call.selected);
  assert.equal(diagramSelection(result, current, 'timeline').selected, position.selected);
  const collaboration = diagramSelection(result, current, 'collaboration');
  assert.equal(collaboration.selected, 'handoff:repeat');
  assert.equal(diagramSelection(result, { ...current, ...collaboration, view: 'collaboration' }, 'functions').selected, call.selected);
});

test('unmatched objects do not select a different step', () => {
  assert.deepEqual(diagramSelection(result, { ...defaults, selected: 'step:absent' }, 'functions'), {});
});
