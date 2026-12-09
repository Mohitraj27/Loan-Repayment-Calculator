import assert from 'node:assert/strict';
import test from 'node:test';
import { AssistantError, parseAssistantCommand } from './assistant-commands.js';

test('reads units, currency symbols and lakh grouping in set commands', () => {
  assert.deepEqual(parseAssistantCommand('set loan amount to \u20b925,00,000'), { type: 'set', field: 'principal', value: 2500000 });
  assert.deepEqual(parseAssistantCommand('set interest rate to 9.5%'), { type: 'set', field: 'rate', value: 9.5 });
  assert.deepEqual(parseAssistantCommand('set term to 20 years'), { type: 'set', field: 'years', value: 20 });
  assert.deepEqual(parseAssistantCommand('change rate to 9'), { type: 'set', field: 'rate', value: 9 });
});

test('rejects commas that are not thousands separators', () => {
  assert.throws(() => parseAssistantCommand('set loan amount to 25,0,00'), /thousands separators/);
});

test('adds a revision that keeps the end date only when asked', () => {
  assert.deepEqual(parseAssistantCommand('add rate change 9.25 at 12'), {
    type: 'revision-add', revision: { type: 'rate', at: 12, value: 9.25, mode: 'tenure' },
  });
  assert.deepEqual(parseAssistantCommand('add rate change 9.25 at 12 keep end date'), {
    type: 'revision-add', revision: { type: 'rate', at: 12, value: 9.25, mode: 'emi' },
  });
});

test('rejects a new installment that tries to keep the end date', () => {
  assert.throws(() => parseAssistantCommand('add new installment 20000 at 12 keep end date'), /cannot keep the end date/);
});

test('requires an explicit verb before adding a revision', () => {
  assert.throws(() => parseAssistantCommand('rate change 9 at 12'), AssistantError);
});

test('edits a revision by number', () => {
  assert.deepEqual(parseAssistantCommand('change revision 2 to prepayment 50000 at 24'), {
    type: 'revision-edit', index: 2, revision: { type: 'prepay', at: 24, value: 50000, mode: 'tenure' },
  });
});

test('requires a version number to load or delete a version', () => {
  assert.throws(() => parseAssistantCommand('load version'), /Name a version number/);
  assert.deepEqual(parseAssistantCommand('delete version 1'), { type: 'version-delete', number: 1 });
});

test('opens charts and tabs from natural phrases', () => {
  assert.deepEqual(parseAssistantCommand('show balance chart'), { type: 'chart', metric: 'Balance' });
  assert.deepEqual(parseAssistantCommand('go to revisions'), { type: 'tab', tab: 'Revisions' });
  assert.deepEqual(parseAssistantCommand('show schedule by installment'), { type: 'schedule', view: 'installment' });
});

test('recognizes restart as a standalone command', () => {
  assert.deepEqual(parseAssistantCommand(' Restart! '), { type: 'restart' });
  assert.throws(() => parseAssistantCommand('restart version 1'), AssistantError);
});

test('answers unknown input with a pointer to help', () => {
  assert.throws(() => parseAssistantCommand('make me a sandwich'), (error) => {
    assert.ok(error instanceof AssistantError);
    assert.match(error.message, /Type help/);
    return true;
  });
});
