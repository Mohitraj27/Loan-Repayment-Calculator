export const FREQUENCIES = {
  monthly: { periods: 12, label: 'Monthly' },
  fortnightly: { periods: 26, label: 'Fortnightly' },
  quarterly: { periods: 4, label: 'Quarterly' },
};

export const CURRENCIES = ['INR', 'USD', 'EUR', 'GBP', 'AED'];

export const DEFAULT_INPUTS = {
  principal: 2500000, rate: 8.5, years: 20, months: 0,
  freq: 'monthly', start: '2027-01-05', fee: 0.5, ccy: 'INR',
};

export class LoanValidationError extends Error {}

function number(value, label) {
  if ((typeof value !== 'number' && typeof value !== 'string')
    || (typeof value === 'string' && !value.trim()) || !Number.isFinite(Number(value))) {
    throw new LoanValidationError(`${label} must be a number.`);
  }
  return Number(value);
}

function cents(value, label) {
  const result = Math.round(value * 100);
  if (!Number.isSafeInteger(result)) {
    throw new LoanValidationError(`${label} is too large to calculate accurately.`);
  }
  return result;
}

function localDate(year, month, day) {
  const date = new Date(0);
  date.setHours(12, 0, 0, 0);
  date.setFullYear(year, month - 1, day);
  return date;
}

function parseDate(value) {
  const match = typeof value === 'string' && /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) throw new LoanValidationError('Choose a valid first installment date.');
  const [, yearText, monthText, dayText] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const date = localDate(year, month, day);
  if (year < 1 || date.getFullYear() !== year || date.getMonth() + 1 !== month || date.getDate() !== day) {
    throw new LoanValidationError('Choose a valid first installment date.');
  }
  return { year, month, day };
}

function dueDate(start, freq, index) {
  const { year, month, day } = start;
  let date;
  if (freq === 'fortnightly') {
    date = localDate(year, month, day);
    date.setDate(date.getDate() + 14 * index);
  } else {
    const totalMonths = year * 12 + month - 1 + index * (freq === 'quarterly' ? 3 : 1);
    const targetYear = Math.floor(totalMonths / 12);
    const targetMonth = totalMonths % 12 + 1;
    const lastDay = localDate(targetYear, targetMonth + 1, 0).getDate();
    date = localDate(targetYear, targetMonth, Math.min(day, lastDay));
  }
  if (date.getFullYear() > 9999) {
    throw new LoanValidationError('The repayment schedule extends beyond the supported date range.');
  }
  return `${String(date.getFullYear()).padStart(4, '0')}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export function normalizeInputs(inputs, { allowIncomplete = false } = {}) {
  if (!inputs || typeof inputs !== 'object' || Array.isArray(inputs)) {
    throw new LoanValidationError('Enter the loan details.');
  }
  const principal = number(inputs.principal, 'Loan amount');
  const rate = number(inputs.rate, 'Annual interest rate');
  const years = number(inputs.years, 'Years');
  const months = number(inputs.months, 'Months');
  const fee = number(inputs.fee, 'Processing fee');
  if (!(allowIncomplete && principal === 0) && (principal <= 0 || cents(principal, 'Loan amount') < 1)) {
    throw new LoanValidationError('Loan amount must be at least 0.01.');
  }
  if (rate < 0 || rate > 50) throw new LoanValidationError('Annual interest rate must be between 0% and 50%.');
  if (!Number.isInteger(years) || years < 0 || years > 40) {
    throw new LoanValidationError('Years must be a whole number from 0 to 40.');
  }
  if (!Number.isInteger(months) || months < 0 || months > 11 || (!allowIncomplete && years * 12 + months < 1)) {
    throw new LoanValidationError('Months must be from 0 to 11, and the term must be at least one month.');
  }
  if (!Object.hasOwn(FREQUENCIES, inputs.freq)) throw new LoanValidationError('Choose a valid repayment frequency.');
  if (!allowIncomplete || inputs.start !== '') parseDate(inputs.start);
  if (fee < 0) throw new LoanValidationError('Processing fee cannot be negative.');
  if (!CURRENCIES.includes(inputs.ccy)) throw new LoanValidationError('Choose a supported currency.');
  return { principal: cents(principal, 'Loan amount') / 100, rate, years, months, freq: inputs.freq, start: inputs.start, fee, ccy: inputs.ccy };
}

export function normalizeRevisions(events) {
  if (!Array.isArray(events)) throw new LoanValidationError('Revisions must be a list.');
  const ids = new Set();
  return events.map(event => {
    if (!event || typeof event !== 'object' || !Number.isSafeInteger(event.id) || ids.has(event.id)) {
      throw new LoanValidationError('Each revision must have a unique ID.');
    }
    ids.add(event.id);
    if (!['rate', 'prepay', 'emi'].includes(event.type)) throw new LoanValidationError('Choose a valid revision type.');
    const at = number(event.at, 'Installment number');
    const value = number(event.value, 'Revision value');
    if (!Number.isSafeInteger(at) || at < 1) throw new LoanValidationError('Installment number must be a whole number of at least 1.');
    if (!['tenure', 'emi'].includes(event.mode) || (event.type === 'emi' && event.mode !== 'tenure')) {
      throw new LoanValidationError('Choose a valid revision option.');
    }
    if (event.type === 'rate' && (value < 0 || value > 50)) {
      throw new LoanValidationError('A revised rate must be between 0% and 50%.');
    }
    if (event.type !== 'rate' && (value <= 0 || cents(value, 'Revision amount') < 1)) {
      throw new LoanValidationError('A payment amount must be at least 0.01.');
    }
    return { id: event.id, type: event.type, at, value: event.type === 'rate' ? value : cents(value, 'Revision amount') / 100, mode: event.mode };
  });
}

function installment(balance, rate, periods) {
  const value = rate === 0 ? balance / periods : balance * rate / -Math.expm1(-periods * Math.log1p(rate));
  const payment = Math.ceil(value);
  if (!Number.isSafeInteger(payment)) throw new LoanValidationError('The installment is too large to calculate accurately.');
  return payment;
}

function projectedPeriods(balance, rate, payment, limit) {
  for (let period = 1; period <= limit; period += 1) {
    const interest = Math.round(balance * rate);
    const due = balance + interest;
    if (!Number.isSafeInteger(due)) throw new LoanValidationError('The repayment totals are too large to calculate accurately.');
    if (due - payment <= Math.max(payment * 0.01, 100)) return period;
    if (payment <= interest) return limit + 1;
    balance -= payment - interest;
  }
  return limit + 1;
}

function installmentForEndDate(balance, rate, target, capacity) {
  const minimum = Math.max(1, Math.floor(balance * rate) + 1, Math.round(balance * rate) + 1);
  const quoted = Math.max(minimum, installment(balance, rate, target));
  const count = payment => Math.min(projectedPeriods(balance, rate, payment, target), capacity);
  const quotedCount = count(quoted);
  if (quotedCount === target) return { payment: quoted, exact: true };

  let candidate;
  if (quotedCount < target) {
    if (count(minimum) < target) return { payment: minimum, exact: false };
    let low = minimum;
    let high = quoted;
    while (low < high) {
      const middle = Math.floor(low + (high - low + 1) / 2);
      if (count(middle) >= target) low = middle;
      else high = middle - 1;
    }
    candidate = low;
  } else {
    let low = quoted;
    let high = balance + Math.round(balance * rate);
    if (!Number.isSafeInteger(high)) throw new LoanValidationError('The repayment totals are too large to calculate accurately.');
    while (low < high) {
      const middle = Math.floor(low + (high - low) / 2);
      if (count(middle) <= target) high = middle;
      else low = middle + 1;
    }
    candidate = low;
  }
  if (count(candidate) === target) return { payment: candidate, exact: true };

  const adjacent = candidate + (quotedCount < target ? 1 : -1);
  const actualCount = payment => Math.min(projectedPeriods(balance, rate, payment, capacity), capacity);
  const closest = [candidate, adjacent].sort((a, b) => (
    Math.abs(actualCount(a) - target) - Math.abs(actualCount(b) - target)
    || Math.abs(a - quoted) - Math.abs(b - quoted)
  ))[0];
  return { payment: closest, exact: false };
}

function toAmount(value) {
  return value / 100;
}

export function buildSchedule(rawInputs, rawEvents = []) {
  const inputs = normalizeInputs(rawInputs);
  const events = normalizeRevisions(rawEvents);
  const periods = FREQUENCIES[inputs.freq].periods;
  const planned = Math.max(1, Math.ceil((inputs.years * 12 + inputs.months) * periods / 12));
  const start = parseDate(inputs.start);
  const initialBalance = cents(inputs.principal, 'Loan amount');
  let balance = initialBalance;
  let annualRate = inputs.rate;
  let rate = annualRate / (100 * periods);
  let payment = installment(balance, rate, planned);
  const notes = [];
  if (payment <= Math.round(balance * rate)) {
    payment = Math.round(balance * rate) + 1;
    notes.push('The initial installment was increased by rounding so it covers the interest charged.');
  }
  const emi0 = payment;
  const byPeriod = new Map();
  const priority = { rate: 0, emi: 1, prepay: 2 };
  for (const event of events) {
    const group = byPeriod.get(event.at) ?? [];
    group.push(event);
    byPeriod.set(event.at, group);
  }
  for (const group of byPeriod.values()) group.sort((a, b) => priority[a.type] - priority[b.type]);

  const rows = [];
  let interestTotal = 0;
  let paidTotal = 0;
  for (let k = 1; k <= 1200 && balance > 0; k += 1) {
    const opening = balance;
    const group = byPeriod.get(k) ?? [];
    for (const event of group) {
      if (event.type === 'rate') {
        const newRate = event.value / (100 * periods);
        const cannotCover = payment <= Math.max(balance * newRate, Math.round(balance * newRate));
        if (event.mode === 'emi' || cannotCover) {
          const capacity = 1200 - k + 1;
          const remaining = Math.min(projectedPeriods(balance, rate, payment, capacity), capacity);
          const revised = installmentForEndDate(balance, newRate, remaining, capacity);
          payment = revised.payment;
          if (!revised.exact) {
            notes.push(`Revision at installment ${k}: rounding prevents keeping the exact end date; the closest feasible installment was used.`);
          }
          if (cannotCover && event.mode === 'tenure') {
            notes.push(`Revision at installment ${k}: the installment was raised to cover the new interest${revised.exact ? ' and keep the end date' : ''}.`);
          }
        }
        annualRate = event.value;
        rate = newRate;
      } else if (event.type === 'emi') {
        const revised = cents(event.value, 'Installment');
        if (revised <= Math.max(balance * rate, Math.round(balance * rate))) {
          notes.push(`Revision at installment ${k}: the new installment was ignored because it does not cover interest.`);
        } else {
          payment = revised;
        }
      }
    }

    const interest = Math.round(opening * rate);
    const amountDue = opening + interest;
    const tolerance = Math.max(payment * 0.01, 100);
    const mustSettle = amountDue - payment <= tolerance;
    if (k === 1200 && !mustSettle) notes.push('The remaining balance is settled at the 1,200-installment limit.');
    const paid = mustSettle || k === 1200 ? amountDue : payment;
    const principal = paid - interest;
    balance = opening - principal;
    let extra = 0;
    for (const event of group) {
      if (event.type !== 'prepay' || balance <= 0) continue;
      const amount = Math.min(balance, cents(event.value, 'Prepayment'));
      const capacity = 1200 - k;
      const remaining = event.mode === 'emi' && balance > amount
        ? Math.min(projectedPeriods(balance, rate, payment, capacity), capacity) : 0;
      balance -= amount;
      extra += amount;
      if (event.mode === 'emi' && balance > 0) {
        const revised = installmentForEndDate(balance, rate, remaining, capacity);
        payment = revised.payment;
        if (!revised.exact) {
          notes.push(`Revision at installment ${k}: rounding prevents keeping the exact end date; the closest feasible installment was used.`);
        }
      }
    }
    interestTotal += interest;
    paidTotal += paid + extra;
    if (![amountDue, balance, interestTotal, paidTotal].every(Number.isSafeInteger)) {
      throw new LoanValidationError('The repayment totals are too large to calculate accurately.');
    }
    rows.push({
      k, date: dueDate(start, inputs.freq, k - 1), open: toAmount(opening), rate: annualRate,
      pay: toAmount(paid), int: toAmount(interest), prin: toAmount(principal),
      extra: toAmount(extra), close: toAmount(balance), changed: group.length > 0,
    });
  }

  const fee = Math.round(initialBalance * inputs.fee / 100);
  if (!Number.isSafeInteger(fee)) throw new LoanValidationError('The processing fee is too large to calculate accurately.');
  return {
    rows, emi0: toAmount(emi0), n0: planned, n: rows.length, p: periods,
    interest: toAmount(interestTotal), paid: toAmount(paidTotal), fee: toAmount(fee),
    end: rows.at(-1).date, notes, unapplied: events.filter(event => event.at > rows.length).map(event => event.id),
  };
}

export function scheduleCSV(result) {
  const header = 'Installment,Date,Opening balance,Rate %,Payment,Interest,Principal,Prepayment,Closing balance,Revision';
  return [header, ...result.rows.map(row => [
    row.k, row.date, row.open.toFixed(2), row.rate, row.pay.toFixed(2), row.int.toFixed(2),
    row.prin.toFixed(2), row.extra.toFixed(2), row.close.toFixed(2), row.changed ? 'Yes' : '',
  ].join(','))].join('\n');
}

export function scenarioJSON(inputs, events, result) {
  return JSON.stringify({
    inputs: normalizeInputs(inputs),
    revisions: normalizeRevisions(events).map(({ id, ...event }) => event),
    summary: {
      installment: result.emi0, totalInterest: result.interest, totalRepaid: result.paid,
      installments: result.n, lastPayment: result.end,
    },
  }, null, 2);
}
