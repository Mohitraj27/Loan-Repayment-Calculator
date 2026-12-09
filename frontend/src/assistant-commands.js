import { CURRENCIES } from './loan.js';

export class AssistantError extends Error {}

export const FIELD_LABELS = {
  principal: 'Loan amount',
  rate: 'Annual interest rate',
  fee: 'Processing fee',
  years: 'Term (years)',
  months: 'Additional months',
  freq: 'Repayment frequency',
  ccy: 'Currency',
  start: 'First installment date',
};

export const ASSISTANT_HELP = [
  'Loan fields',
  'summary · fields · what is the interest rate?',
  'set loan amount to 2500000 · set rate to 9.5 · set fee to 0.5',
  'set term to 20 years · set additional months to 3',
  'set frequency to quarterly · set currency to USD',
  'set start date to 2027-03-01',
  '',
  'Revisions',
  'add rate change 9.25 at 12',
  'add prepayment 50000 at 24 · add new installment 20000 at 12',
  'Keep installment (default) changes the term. Add "keep end date" to change the installment instead.',
  'list revisions · delete revision 2 · clear revisions',
  'change revision 1 to rate change 8 at 6',
  '',
  'Versions',
  'save version · list versions · load version 2 · delete version 1',
  '',
  'Presets',
  'load home loan · load car loan · load personal loan · load education loan',
  '',
  'Tabs, panel, and export',
  'go to revisions · show schedule by installment',
  'show balance chart · show interest chart · show payments chart',
  'show details · hide details',
  'export schedule as csv · export scenario as json',
  'undo · redo',
  'restart — clears the chat, current loan, revisions, and view selections; keeps saved versions',
].join('\n');

const FIELD_NAMES = [
  ['principal', ['loan amount', 'principal', 'amount']],
  ['rate', ['interest rate', 'annual rate', 'rate']],
  ['fee', ['processing fee', 'fee']],
  ['years', ['term in years', 'term years', 'years', 'term']],
  ['months', ['additional months', 'months']],
  ['freq', ['repayment frequency', 'frequency']],
  ['ccy', ['currency']],
  ['start', ['first installment date', 'first payment date', 'start date', 'start']],
].flatMap(([field, names]) => names.map(name => ({ field, name })))
  .sort((a, b) => b.name.length - a.name.length);

const FREQUENCY_WORDS = {
  monthly: 'monthly', month: 'monthly',
  fortnightly: 'fortnightly', fortnight: 'fortnightly',
  quarterly: 'quarterly', quarter: 'quarterly',
};

const NUMBER_UNITS = {
  rate: /\s*%$/,
  fee: /\s*%$/,
  years: /\s*(?:years?|yrs?)$/,
  months: /\s*months?$/,
};

const GROUPED_NUMBER = /^-?(?:\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})*,\d{3})(?:\.\d+)?$/;

const REVISION_TYPES = {
  'rate change': 'rate', 'interest rate': 'rate', rate: 'rate',
  prepayment: 'prepay', prepay: 'prepay', 'part payment': 'prepay',
  'new installment': 'emi', installment: 'emi', emi: 'emi',
};

const REVISION_PATTERN = /^(?<name>rate change|interest rate|rate|prepayment|prepay|part payment|new installment|installment|emi) (?:(?:of|to) )?(?<value>(?:[₹$€£] ?)?-?\d[\d.,]* ?%?) at (?:(?:installment|payment|emi) )?#?(?<at>\d+)(?: (?<mode>keep (?:installment|end date)))?$/;
const REVISION_FORMAT = 'Use a form like "rate change 9.25 at 12", "prepayment 50000 at 24", or "new installment 20000 at 12".';

const TAB_NAMES = { overview: 'Overview', revisions: 'Revisions', schedule: 'Schedule' };

function toNumber(text, label) {
  const cleaned = text.replace(/[₹$€£]/g, '').trim();
  if (cleaned.includes(',') && !GROUPED_NUMBER.test(cleaned)) {
    throw new AssistantError(`${label} can use commas only as thousands separators, for example 9.5 or 2,500,000.`);
  }
  const plain = cleaned.replace(/,/g, '');
  if (!/^-?(?:\d+(?:\.\d+)?|\.\d+)$/.test(plain)) {
    throw new AssistantError(`${label} must be a plain number, for example 9.5.`);
  }
  return Number(plain);
}

function findField(name) {
  return FIELD_NAMES.find(entry => entry.name === name)?.field ?? null;
}

function splitField(text) {
  const entry = FIELD_NAMES.find(({ name }) => text === name
    || (text.startsWith(name) && /^[\s=:]/.test(text.slice(name.length))));
  return entry ? { field: entry.field, rest: text.slice(entry.name.length) } : null;
}

function parseRevision(body) {
  const match = REVISION_PATTERN.exec(body);
  if (!match) throw new AssistantError(REVISION_FORMAT);
  const { name, value, at, mode } = match.groups;
  const type = REVISION_TYPES[name];
  if (type === 'emi' && mode === 'keep end date') {
    throw new AssistantError('A new installment keeps the term, so it cannot keep the end date. Leave out "keep end date".');
  }
  const amount = type === 'rate' ? value.replace(/ ?%$/, '') : value;
  return {
    type,
    at: Number(at),
    value: toNumber(amount, type === 'rate' ? 'Revised rate' : 'Revision amount'),
    mode: mode === 'keep end date' ? 'emi' : 'tenure',
  };
}

function parseHelp(text) {
  return /^(?:help|commands|what can (?:you|i) do)$/.test(text) ? { type: 'help' } : null;
}

function parseHistory(text) {
  const match = /^(undo|redo)(?: (?:that|last change|the last change))?$/.exec(text);
  return match ? { type: match[1] } : null;
}

function parsePreset(text) {
  const match = /^(?:load|use|select|set|switch to|open) (?:the )?(?:loan type (?:to )?)?(home|car|personal|education)(?: loan)?(?: (?:sample|preset))?$/.exec(text);
  return match ? { type: 'preset', name: match[1] } : null;
}

function parseVersion(text) {
  if (/^(?:save|store|create|add) (?:(?:the|a|my|this|current) )*(?:version|scenario)$/.test(text)) {
    return { type: 'version-save' };
  }
  if (/^(?:list|show|view) (?:(?:me|my|all|the|saved) )*(?:versions|scenarios)$/.test(text)) {
    return { type: 'version-list' };
  }
  const match = /^(load|restore|open|delete|remove) (?:version|scenario) ?#?(\d*)$/.exec(text);
  if (!match) return null;
  if (!match[2]) throw new AssistantError(`Name a version number, for example "${match[1]} version 2".`);
  const remove = match[1] === 'delete' || match[1] === 'remove';
  return { type: remove ? 'version-delete' : 'version-load', number: Number(match[2]) };
}

function parseRevisionCommand(text) {
  let match = /^(?:change|update|edit) (?:the )?revision ?#?(\d+) (?:to )?(.+)$/.exec(text);
  if (match) return { type: 'revision-edit', index: Number(match[1]), revision: parseRevision(match[2]) };

  match = /^(?:delete|remove) (?:the )?revision ?#?(\d+)$/.exec(text);
  if (match) return { type: 'revision-delete', index: Number(match[1]) };

  if (/^(?:clear|delete|remove) (?:all )?(?:the )?revisions$/.test(text)) return { type: 'revision-clear' };
  if (/^(?:list|show|view) (?:(?:me|my|all|the|current) )*revisions$/.test(text)) return { type: 'revision-list' };

  match = /^(?:add|new|create|make) (?:(?:a|an|new) )?(?:(?:revision|change) )?((?:rate|interest rate|prepayment|prepay|part payment|new installment|installment|emi)\b.*)$/.exec(text);
  if (match) return { type: 'revision-add', revision: parseRevision(match[1]) };

  return null;
}

function parseSchedule(text) {
  const match = /^(?:show|set|view|switch) (?:the )?schedule (?:by|as|in|to) (year|yearly|annual|installment|installments|period|periods)$/.exec(text);
  if (!match) return null;
  return { type: 'schedule', view: /^(?:year|yearly|annual)$/.test(match[1]) ? 'year' : 'installment' };
}

function parseTab(text) {
  const match = /^(?:(?:go to|goto|open|switch to|show|view) (?:the )?)?(overview|revisions|schedule)(?: tab)?$/.exec(text);
  return match ? { type: 'tab', tab: TAB_NAMES[match[1]] } : null;
}

function parseChart(text) {
  const match = /^(?:show|view|switch to) (?:the )?(balance|interest|payments) (?:chart|graph)$/.exec(text);
  return match ? { type: 'chart', metric: { balance: 'Balance', interest: 'Interest', payments: 'Payments' }[match[1]] } : null;
}

function parseDetails(text) {
  const match = /^(show|open|hide|close) (?:the )?(?:loan )?details(?: panel)?$/.exec(text);
  return match ? { type: 'details', open: match[1] === 'show' || match[1] === 'open' } : null;
}

function parseExport(text) {
  const match = /^(?:export|download)(?: (?:the |my )?(schedule|results|scenario))?(?: (?:as |in )?(csv|json))?$/.exec(text);
  if (!match) return null;
  const [, what, format] = match;
  return { type: 'export', format: format ?? (what === 'scenario' ? 'json' : 'csv') };
}

function parseSummary(text) {
  return /^(?:(?:show|give|get) (?:me )?)?(?:the )?(?:loan )?(?:summary|results|status|totals)$/.test(text)
    ? { type: 'summary' } : null;
}

function parseFieldList(text) {
  return /^(?:(?:list|show|read|view) (?:(?:me|my|the|all|current) )*)?(?:fields|inputs|values|form)$/.test(text)
    ? { type: 'fields' } : null;
}

function parseRead(text) {
  const match = /^(?:what(?:'s| is)|show|get|read|tell me) (?:the |my )?(.+)$/.exec(text);
  const field = match && findField(match[1]);
  return field ? { type: 'read', field } : null;
}

function parseSet(text) {
  const match = /^(?:set|change|update) (?:the |my )?(.+)$/.exec(text);
  const split = match && splitField(match[1]);
  if (!split) return null;

  const { field } = split;
  const label = FIELD_LABELS[field];
  const value = split.rest.replace(/^\s*(?:(?:to|is|as) |[=:]\s*)?/, '').trim();
  if (!value) throw new AssistantError(`Enter a value for ${label}.`);

  if (field === 'freq') {
    if (!Object.hasOwn(FREQUENCY_WORDS, value)) {
      throw new AssistantError('Repayment frequency must be monthly, fortnightly, or quarterly.');
    }
    return { type: 'set', field, value: FREQUENCY_WORDS[value] };
  }
  if (field === 'ccy') {
    const code = value.toUpperCase();
    if (!CURRENCIES.includes(code)) throw new AssistantError(`Currency must be one of ${CURRENCIES.join(', ')}.`);
    return { type: 'set', field, value: code };
  }
  if (field === 'start') {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new AssistantError('First installment date must look like 2027-01-05.');
    return { type: 'set', field, value };
  }
  const number = NUMBER_UNITS[field] ? value.replace(NUMBER_UNITS[field], '') : value;
  return { type: 'set', field, value: toNumber(number, label) };
}

const RULES = [
  parseHelp, text => text === 'restart' ? { type: 'restart' } : null,
  parseHistory, parsePreset, parseVersion, parseRevisionCommand, parseSchedule,
  parseTab, parseChart, parseDetails, parseExport, parseSummary, parseFieldList, parseRead, parseSet,
];

export function parseAssistantCommand(input) {
  const text = String(input).toLowerCase().replace(/’/g, "'").replace(/\s+/g, ' ').trim()
    .replace(/[.!?]+$/, '').trim();
  if (!text) return { type: 'help' };
  for (const rule of RULES) {
    const command = rule(text);
    if (command) return command;
  }
  throw new AssistantError("I didn't understand that. Type help to see what I can do.");
}
