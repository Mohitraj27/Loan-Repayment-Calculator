import assert from 'node:assert/strict';
import test from 'node:test';
import { buildSchedule, normalizeInputs, scheduleCSV, scenarioJSON } from './loan.js';

const sample = {
  principal: 2500000, rate: 8.5, years: 20, months: 0,
  freq: 'monthly', start: '2027-01-05', fee: 0.5, ccy: 'INR',
};
const revisions = [
  { id: 1, type: 'rate', at: 25, value: 9.25, mode: 'tenure' },
  { id: 2, type: 'prepay', at: 36, value: 200000, mode: 'tenure' },
  { id: 3, type: 'rate', at: 61, value: 8, mode: 'emi' },
];

test('accepts unset required fields only when validating a draft', () => {
  const draft = { ...sample, principal: 0, years: 0, months: 0, start: '' };
  const draftOptions = { allowIncomplete: true };
  assert.equal(normalizeInputs(draft, draftOptions).principal, 0);
  assert.equal(normalizeInputs({ ...draft, principal: 2500000 }, draftOptions).start, '');
  assert.throws(() => buildSchedule(draft, []), /Loan amount/);
  assert.throws(() => normalizeInputs({ ...draft, principal: -1 }, draftOptions), /Loan amount/);
  assert.throws(() => normalizeInputs({ ...draft, months: 12 }, draftOptions), /Months/);
  assert.throws(() => normalizeInputs({ ...draft, start: '2027-02-30' }, draftOptions), /installment date/);
});

test('matches each step of the documented home-loan example', () => {
  const original = buildSchedule(sample, []);
  assert.equal(original.emi0, 21695.59);
  assert.equal(original.n, 240);
  assert.equal(original.interest, 2706935.87);
  assert.equal(original.paid, 5206935.87);
  assert.equal(original.fee, 12500);
  assert.equal(original.end, '2046-12-05');
  assert.deepEqual(
    [original.rows[0].int, original.rows[0].prin, original.rows[0].close],
    [17708.33, 3987.26, 2496012.74],
  );
  assert.equal(original.rows.at(-1).pay, 21689.86);

  const rateRise = buildSchedule(sample, revisions.slice(0, 1));
  assert.equal(rateRise.n, 273);
  assert.equal(rateRise.interest, 3405775.31);
  assert.equal(rateRise.rows[24].int, 18469.86);

  const prepayment = buildSchedule(sample, revisions.slice(0, 2));
  assert.equal(prepayment.n, 226);
  assert.equal(prepayment.interest, 2583646.69);
  assert.equal(prepayment.rows[35].close, 2155697.65);

  const final = buildSchedule(sample, revisions);
  assert.equal(final.n, 226);
  assert.equal(final.interest, 2351539.90);
  assert.equal(final.paid, 4851539.90);
  assert.equal(final.end, '2045-10-05');
  assert.equal(final.rows[60].pay, 20179.55);
  assert.equal(final.rows.reduce((sum, row) => sum + Math.round((row.prin + row.extra) * 100), 0), 250000000);
});

test('handles zero interest, early payoff and revisions after the loan ends', () => {
  const inputs = { ...sample, principal: 1200, rate: 0, years: 1, fee: 0 };
  const result = buildSchedule(inputs, [
    { id: 1, type: 'prepay', at: 1, value: 10000, mode: 'tenure' },
    { id: 2, type: 'rate', at: 5, value: 4, mode: 'tenure' },
  ]);
  assert.equal(result.emi0, 100);
  assert.equal(result.interest, 0);
  assert.equal(result.n, 1);
  assert.equal(result.rows[0].extra, 1100);
  assert.equal(result.rows[0].close, 0);
  assert.deepEqual(result.unapplied, [2]);
});

test('protects against negative amortisation and applies same-period revisions in order', () => {
  const inputs = { ...sample, principal: 10000, rate: 0, years: 10, fee: 0 };
  const guarded = buildSchedule(inputs, [
    { id: 1, type: 'rate', at: 1, value: 50, mode: 'tenure' },
    { id: 2, type: 'emi', at: 1, value: 1, mode: 'tenure' },
  ]);
  assert.equal(guarded.n, 120);
  assert.ok(guarded.rows[0].pay > guarded.rows[0].int);
  assert.equal(guarded.notes.length, 2);

  const ordered = buildSchedule({ ...inputs, principal: 1000, years: 1 }, [
    { id: 3, type: 'prepay', at: 1, value: 100, mode: 'tenure' },
    { id: 2, type: 'emi', at: 1, value: 110, mode: 'tenure' },
    { id: 1, type: 'rate', at: 1, value: 12, mode: 'tenure' },
  ]);
  assert.deepEqual(
    [ordered.rows[0].int, ordered.rows[0].pay, ordered.rows[0].extra, ordered.rows[0].close],
    [10, 110, 100, 800],
  );
});

test('a prepayment that keeps the end date lowers later installments', () => {
  const inputs = { ...sample, principal: 10000, rate: 8, years: 5, fee: 0 };
  const original = buildSchedule(inputs, []);
  const revised = buildSchedule(inputs, [
    { id: 1, type: 'prepay', at: 12, value: 2000, mode: 'emi' },
  ]);
  assert.equal(revised.n, original.n);
  assert.equal(revised.end, original.end);
  assert.ok(revised.rows[12].pay < revised.rows[11].pay);
});

test('keep-end-date revisions account for rounded interest and the actual final payment', () => {
  const inputs = {
    ...sample, principal: 366876.10, rate: 1.77, years: 5, months: 0,
    freq: 'quarterly', start: '2027-01-31',
  };
  const original = buildSchedule(inputs, []);
  for (const event of [
    { id: 1, type: 'rate', at: 16, value: 11.97, mode: 'emi' },
    { id: 2, type: 'prepay', at: 16, value: 7598.95, mode: 'emi' },
  ]) {
    const revised = buildSchedule(inputs, [event]);
    assert.equal(revised.n, original.n);
    assert.equal(revised.end, original.end);
  }
});

test('warns when cent precision makes the exact end date impossible', () => {
  const inputs = {
    ...sample, principal: 3524965.89, rate: 48.8, years: 31, months: 5,
    start: '2027-01-31',
  };
  const rate = { id: 1, type: 'rate', at: 2, value: 49.79, mode: 'emi' };
  const original = buildSchedule(inputs, []);
  const revised = buildSchedule(inputs, [rate]);
  const payment = revised.rows[1].pay;
  const oneCentLess = buildSchedule(inputs, [
    rate, { id: 2, type: 'emi', at: 2, value: payment - 0.01, mode: 'tenure' },
  ]);
  assert.ok(revised.n < original.n);
  assert.ok(oneCentLess.n > original.n);
  assert.ok(revised.notes.some(note => note.includes('rounding prevents keeping the exact end date')));
});

test('uses calendar month clamping and 14-day periods without shifting the original day', () => {
  const inputs = { ...sample, principal: 1200, rate: 0, years: 1, fee: 0, start: '2028-01-31' };
  assert.deepEqual(buildSchedule(inputs, []).rows.slice(0, 3).map(row => row.date),
    ['2028-01-31', '2028-02-29', '2028-03-31']);
  assert.deepEqual(buildSchedule({ ...inputs, freq: 'quarterly' }, []).rows.slice(0, 3).map(row => row.date),
    ['2028-01-31', '2028-04-30', '2028-07-31']);
  assert.deepEqual(buildSchedule({ ...inputs, freq: 'fortnightly' }, []).rows.slice(0, 3).map(row => row.date),
    ['2028-01-31', '2028-02-14', '2028-02-28']);
  assert.equal(buildSchedule({ ...inputs, years: 0, months: 1, freq: 'quarterly' }, []).n0, 1);
  assert.equal(buildSchedule({ ...inputs, years: 0, months: 1, freq: 'fortnightly' }, []).n0, 3);
});

test('settles the balance and warns when the 1,200-period limit is reached', () => {
  const result = buildSchedule({ ...sample, principal: 1000, rate: 1, years: 10, fee: 0 }, [
    { id: 1, type: 'emi', at: 1, value: 0.84, mode: 'tenure' },
  ]);
  assert.equal(result.n, 1200);
  assert.equal(result.rows.at(-1).close, 0);
  assert.ok(result.notes.some(note => note.includes('1,200')));
});

test('rejects invalid loans and revision values instead of returning misleading results', () => {
  for (const change of [
    { principal: 0 }, { rate: -1 }, { rate: 50.01 }, { years: 0, months: 0 },
    { years: 41 }, { months: 12 }, { fee: -1 }, { start: '2027-02-30' },
  ]) {
    assert.throws(() => buildSchedule({ ...sample, ...change }, []));
  }
  assert.throws(() => buildSchedule(sample, [{ id: 1, type: 'rate', at: 1, value: 51, mode: 'tenure' }]));
  assert.throws(() => buildSchedule(sample, [{ id: 1, type: 'emi', at: 0, value: 1, mode: 'tenure' }]));
});

test('exports every installment and the documented scenario shape', () => {
  const result = buildSchedule(sample, revisions);
  const csv = scheduleCSV(result);
  assert.equal(csv.trim().split('\n').length, result.n + 1);
  assert.match(csv, /^Installment,Date,Opening balance,Rate %,Payment,Interest,Principal,Prepayment,Closing balance,Revision/);
  const json = JSON.parse(scenarioJSON(sample, revisions, result));
  assert.deepEqual(json.inputs, sample);
  assert.deepEqual(json.revisions, revisions.map(({ id, ...revision }) => revision));
  assert.deepEqual(json.summary, {
    installment: 21695.59, totalInterest: 2351539.9, totalRepaid: 4851539.9,
    installments: 226, lastPayment: '2045-10-05',
  });
});
