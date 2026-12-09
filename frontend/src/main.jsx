import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  buildSchedule, CURRENCIES, DEFAULT_INPUTS, FREQUENCIES, LoanValidationError,
  normalizeInputs, normalizeRevisions, scenarioJSON, scheduleCSV,
} from './loan.js';
import './style.css';
import Notifications from './notifications.jsx';
import LoanAssistant from './assistant.jsx';
import { ASSISTANT_HELP, AssistantError, FIELD_LABELS } from './assistant-commands.js';

if (import.meta.env.MODE === 'streamlit') import('./streamlit.js');

const PRESETS = [
  { label: 'Home', inputs: DEFAULT_INPUTS },
  { label: 'Car', inputs: { ...DEFAULT_INPUTS, principal: 1000000, rate: 9.5, years: 5, fee: 1 } },
  { label: 'Personal', inputs: { ...DEFAULT_INPUTS, principal: 500000, rate: 12, years: 4, fee: 1 } },
  { label: 'Education', inputs: { ...DEFAULT_INPUTS, principal: 1500000, rate: 10, years: 10 } },
];
const NEW_REVISION = { type: 'rate', at: 0, value: 0, mode: 'tenure' };
const REVISION_NAMES = { rate: 'Rate change', prepay: 'Prepayment', emi: 'New installment' };
const REVISION_EXAMPLES = { rate: 9.25, prepay: 50000, emi: 20000 };
const DASHBOARD_TABS = ['Overview', 'Revisions', 'Schedule'];
const WIDE_LAYOUT = '(min-width: 840px)';
const PLAN_SETUP = 'Enter a loan amount, a term of at least one month, and the first installment date, or load a sample loan.';

function NumericField({ label, example, full, value, ...inputProps }) {
  const id = useId();
  const hint = `e.g. ${example}`;
  const showHint = value === 0 || value === '0';
  return <label className={`field${full ? ' full' : ''}`}>
    <span id={id}>{label}</span>
    <input type="number" {...inputProps} value={value} placeholder={hint}
      aria-labelledby={id} aria-describedby={showHint ? `${id}-example` : undefined} />
    {showHint && <small className="field-example" id={`${id}-example`}>{hint}</small>}
  </label>;
}

function DashboardTabs({ active, select }) {
  function navigate(event, index) {
    const last = DASHBOARD_TABS.length - 1;
    const next = {
      ArrowRight: index === last ? 0 : index + 1,
      ArrowLeft: index === 0 ? last : index - 1,
      Home: 0, End: last,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    event.currentTarget.parentElement.children[next].focus();
    select(DASHBOARD_TABS[next]);
  }
  return <div className="dashboard-tabs" role="tablist" aria-label="Repayment dashboard">
    {DASHBOARD_TABS.map((name, index) => <button key={name} type="button" role="tab" id={`tab-${index}`}
      aria-controls="dashboard-panel" aria-selected={active === name} tabIndex={active === name ? 0 : -1}
      onKeyDown={event => navigate(event, index)} onClick={() => select(name)}>{name}</button>)}
  </div>;
}

function freshScenario() {
  return {
    inp: { ...DEFAULT_INPUTS, principal: 0, rate: 0, fee: 0, years: 0, months: 0, start: '' },
    events: [],
  };
}

function scheduleReady(inputs) {
  return inputs.principal > 0 && (inputs.years > 0 || inputs.months > 0) && inputs.start !== '';
}

function readScenario(value) {
  if (!value || typeof value !== 'object' || !value.inp || typeof value.inp !== 'object') {
    throw new LoanValidationError('Invalid saved scenario.');
  }
  const inp = {};
  for (const key of Object.keys(DEFAULT_INPUTS)) {
    const field = value.inp[key];
    if (typeof field !== 'string' && typeof field !== 'number') throw new LoanValidationError('Invalid saved input.');
    inp[key] = field;
  }
  return { inp, events: normalizeRevisions(value.events) };
}

function readStoredData() {
  const restored = { scenario: freshScenario(), versions: [], notice: '' };
  let stateText;
  let versionText;
  try {
    stateText = window.localStorage.getItem('lrc.state');
    versionText = window.localStorage.getItem('lrc.versions');
  } catch {
    restored.notice = 'Browser storage is unavailable. Your scenario and versions will last only for this visit.';
    return restored;
  }
  const notices = [];
  if (stateText !== null) {
    try {
      restored.scenario = readScenario(JSON.parse(stateText));
    } catch {
      notices.push('The saved scenario could not be read; a blank plan is shown instead.');
    }
  }
  if (versionText !== null) {
    try {
      const versions = JSON.parse(versionText);
      if (!Array.isArray(versions)) throw new LoanValidationError('Invalid saved versions.');
      const labels = new Set();
      restored.versions = versions.map(version => {
        if (!version || typeof version.label !== 'string' || typeof version.savedAt !== 'string'
          || labels.has(version.label) || Number.isNaN(Date.parse(version.savedAt))) {
          throw new LoanValidationError('Invalid saved version.');
        }
        labels.add(version.label);
        const state = readScenario(version.state);
        buildSchedule(state.inp, state.events);
        return { label: version.label, savedAt: version.savedAt, state };
      });
    } catch {
      notices.push('The saved versions could not be read.');
    }
  }
  restored.notice = notices.join(' ');
  return restored;
}

function formatDate(value) {
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(0);
  date.setHours(12, 0, 0, 0);
  date.setFullYear(year, month - 1, day);
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }).format(date);
}

function termLabel(count, frequency) {
  const periods = FREQUENCIES[frequency].periods;
  const years = Math.floor(count / periods);
  const remainder = count % periods;
  const unit = frequency === 'fortnightly' ? 'fortnight' : 'month';
  const rest = frequency === 'quarterly' ? remainder * 3 : remainder;
  return [
    years ? `${years} ${years === 1 ? 'year' : 'years'}` : '',
    rest ? `${rest} ${unit}${rest === 1 ? '' : 's'}` : '',
  ].filter(Boolean).join(' ');
}

function formatMoney(value, code) {
  const currency = CURRENCIES.includes(code) ? code : 'INR';
  return new Intl.NumberFormat(currency === 'INR' ? 'en-IN' : 'en-US', {
    style: 'currency', currency, minimumFractionDigits: 2, maximumFractionDigits: 2,
  }).format(value);
}

function formatInput(key, value, money) {
  if (key === 'freq') return FREQUENCIES[value]?.label ?? String(value);
  if (key === 'ccy') return String(value);
  if (key === 'start') return /^\d{4}-\d{2}-\d{2}$/.test(value) ? formatDate(value) : 'empty';
  const number = typeof value === 'number' ? value : value.trim() === '' ? NaN : Number(value);
  if (!Number.isFinite(number)) return 'empty';
  if (key === 'principal') return money(number);
  if (key === 'rate' || key === 'fee') return `${number}%`;
  if (key === 'years') return `${number} ${number === 1 ? 'year' : 'years'}`;
  if (key === 'months') return `${number} ${number === 1 ? 'month' : 'months'}`;
  return String(number);
}

function describeRevision(event, money) {
  const amount = event.type === 'rate' ? `${event.value}%` : money(event.value);
  const mode = event.type === 'emi' ? '' : event.mode === 'tenure' ? ', keep installment' : ', keep end date';
  return `${REVISION_NAMES[event.type]} ${amount} at installment ${event.at}${mode}`;
}

function sumAmounts(rows, field) {
  return rows.reduce((total, row) => total + Math.round(row[field] * 100), 0) / 100;
}

function yearlySchedule(rows) {
  const years = [];
  for (const row of rows) {
    const year = row.date.slice(0, 4);
    let group = years.at(-1);
    if (!group || group.year !== year) {
      group = { year, open: row.open, prin: 0, int: 0, extra: 0, pay: 0, close: row.close, changed: false };
      years.push(group);
    }
    for (const key of ['prin', 'int', 'extra', 'pay']) {
      group[key] = Math.round((group[key] + row[key]) * 100) / 100;
    }
    group.close = row.close;
    group.changed ||= row.changed;
  }
  return years;
}

function BalanceChart({ result, original, events, money, metric, setMetric }) {
  const title = { Balance: 'Balance over time', Interest: 'Cumulative interest paid', Payments: 'Cumulative repayments' }[metric];
  const plot = useRef(null);
  const [{ width, height }, setSize] = useState({ width: 460, height: 220 });
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      if (width > 0 && height > 0) setSize({ width, height });
    });
    observer.observe(plot.current);
    return () => observer.disconnect();
  }, []);
  const left = 3;
  const right = 18;
  const top = 18;
  const bottom = 34;
  const maxPeriod = Math.max(result.n, original.n);
  const cumulative = metric !== 'Balance';
  const series = schedule => {
    let cents = 0;
    return [cumulative ? 0 : schedule.rows[0].open, ...schedule.rows.map(row => {
      if (!cumulative) return row.close;
      cents += metric === 'Interest' ? Math.round(row.int * 100) : Math.round(row.pay * 100) + Math.round(row.extra * 100);
      return cents / 100;
    })];
  };
  const current = series(result);
  const baseline = series(original);
  const maximum = Math.max(...current, ...baseline);
  const x = period => left + period / maxPeriod * (width - left - right);
  const y = value => top + (1 - (maximum ? value / maximum : 0)) * (height - top - bottom);
  const path = values => values.map((value, k) => `${k ? 'L' : 'M'} ${x(k)} ${y(value)}`).join(' ');
  return <section className="pane chart-card" aria-labelledby="chart-title">
    <div className="section-heading">
      <div><span className="eyebrow">YOUR PAYOFF JOURNEY</span><h2 id="chart-title">{title}</h2></div>
      <div className="segmented" role="group" aria-label="Payoff chart">
        {['Balance', 'Interest', 'Payments'].map(option => <button key={option} type="button" aria-pressed={metric === option}
          onClick={() => setMetric(option)}>{option}</button>)}
      </div>
    </div>
      <div className="chart-legend"><span><i className="legend-line current" /> Current plan</span><span><i className="legend-line original" /> Original plan</span></div>
    <div className="chart-wrap">
      <div className="chart-axis"><span>{maximum > 0 && money(maximum)}</span><span>0</span></div>
      <svg ref={plot} viewBox={`0 0 ${width} ${height}`} role="img"
        aria-label={`${title}: ${money(current[0])} to ${money(current.at(-1))} over ${result.n} installments. Original plan ends at ${money(baseline.at(-1))}. Numbered markers indicate revisions.`}>
        {(maximum ? [0, 0.5, 1] : [0]).map(level => <line key={level} className="chart-grid" x1={left} x2={width - right}
          y1={y(maximum * level)} y2={y(maximum * level)} />)}
        <path className="chart-original" d={path(baseline)} />
        <path className="chart-current" d={path(current)} />
        {events.map((event, index) => {
          const row = result.rows[event.at - 1];
          if (!row) return null;
          const overlap = events.slice(0, index).filter(previous => previous.at === event.at).length;
          const direction = x(row.k) > width / 2 ? -1 : 1;
          const cx = Math.max(left + 10, Math.min(width - right - 10, x(row.k) + direction * overlap * 16));
          const cy = Math.max(top + 10, y(current[row.k]) - 12);
          return <g key={event.id} className="revision-marker">
            <title>{`Revision ${index + 1}: ${REVISION_NAMES[event.type]}, installment ${event.at}`}</title>
            <circle cx={cx} cy={cy} r="10" /><text x={cx} y={cy + 3.5} textAnchor="middle">{index + 1}</text>
          </g>;
        })}
        <text className="chart-label" x={left} y={height - 5}>Start</text>
        <text className="chart-label" x={width - right} y={height - 5} textAnchor="end">{maxPeriod} installments</text>
      </svg>
    </div>
    <div className="payment-mix">
      <strong>Principal share of each regular payment</strong>
      {(result.n === 1 ? [result.rows[0]] : [result.rows[0], result.rows[result.n - 1]]).map(row => {
        const share = row.prin / row.pay * 100;
        const breakdown = `Principal ${money(row.prin)}, interest ${money(row.int)}`;
        return <div key={row.k} className="payment-mix-row" title={breakdown}>
          <span>Payment {row.k}</span>
          <div className="mini-split" role="img" aria-label={breakdown}><span style={{ width: `${share}%` }} /></div>
          <b>{share.toFixed(1)}%</b>
        </div>;
      })}
    </div>
  </section>;
}

function Schedule({ result, currency, money, view, setView }) {
  const yearly = useMemo(() => yearlySchedule(result.rows), [result]);
  const principal = sumAmounts(result.rows, 'prin');
  const extra = sumAmounts(result.rows, 'extra');
  const regular = sumAmounts(result.rows, 'pay');
  return <section className="pane schedule-card" aria-labelledby="schedule-title">
    <div className="section-heading">
      <div><span className="eyebrow">THE DETAILS</span><h2 id="schedule-title">Repayment schedule</h2>
        <p>Every payment, from the first installment to your last.</p></div>
      <div className="segmented" role="group" aria-label="Schedule view">
        <button type="button" aria-pressed={view === 'year'} onClick={() => setView('year')}>By year</button>
        <button type="button" aria-pressed={view === 'installment'} onClick={() => setView('installment')}>By installment</button>
      </div>
    </div>
    <div className="table-scroll schedule-scroll">
      {view === 'year' ? <table>
        <thead><tr><th scope="col">Year</th><th scope="col">Opening</th><th scope="col">Principal</th><th scope="col">Interest</th>
          <th scope="col">Prepayment</th><th scope="col">Total paid</th><th scope="col">Closing</th><th scope="col">Split</th></tr></thead>
        <tbody>{yearly.map(row => {
          const total = row.prin + row.extra + row.int;
          const principalShare = total ? (row.prin + row.extra) / total * 100 : 0;
          return <tr key={row.year} className={row.changed ? 'revision-row' : ''}>
            <th scope="row">{row.year}{row.changed && <span className="revision-dot" aria-label="Revision applied" />}</th>
            <td>{money(row.open)}</td><td>{money(row.prin)}</td><td>{money(row.int)}</td><td>{money(row.extra)}</td>
            <td>{money(row.pay + row.extra)}</td><td>{money(row.close)}</td>
            <td><div className="mini-split" aria-label={`Principal and prepayments ${principalShare.toFixed(0)}%, interest ${(100 - principalShare).toFixed(0)}%`}>
              <span style={{ width: `${principalShare}%` }} /></div></td>
          </tr>;
        })}</tbody>
        <tfoot><tr><th scope="row">Total</th><td>—</td><td>{money(principal)}</td><td>{money(result.interest)}</td>
          <td>{money(extra)}</td><td>{money(result.paid)}</td><td>{money(result.rows.at(-1).close)}</td><td /></tr></tfoot>
      </table> : <table>
        <thead><tr><th scope="col">#</th><th scope="col">Due date</th><th scope="col">Opening</th><th scope="col">Rate</th>
          <th scope="col">Payment</th><th scope="col">Interest</th><th scope="col">Principal</th><th scope="col">Prepayment</th><th scope="col">Closing</th></tr></thead>
        <tbody>{result.rows.map(row => <tr key={row.k} className={row.changed ? 'revision-row' : ''}>
          <th scope="row">{row.k}{row.changed && <span className="revision-dot" aria-label="Revision applied" />}</th>
          <td>{formatDate(row.date)}</td><td>{money(row.open)}</td><td>{row.rate}%</td><td>{money(row.pay)}</td>
          <td>{money(row.int)}</td><td>{money(row.prin)}</td><td>{money(row.extra)}</td><td>{money(row.close)}</td>
        </tr>)}</tbody>
        <tfoot><tr><th scope="row" colSpan="4">Total ({currency})</th><td>{money(regular)}</td><td>{money(result.interest)}</td>
          <td>{money(principal)}</td><td>{money(extra)}</td><td>{money(result.rows.at(-1).close)}</td></tr></tfoot>
      </table>}
    </div>
    <p className="table-note"><span className="revision-dot" /> A highlighted row contains a revision. The total paid includes prepayments, but excludes the upfront processing fee.</p>
  </section>;
}

function App() {
  const [tab, setTab] = useState('Overview');
  const [detailsOpen, setDetailsOpen] = useState(() => window.matchMedia(WIDE_LAYOUT).matches);
  const [scheduleView, setScheduleView] = useState('year');
  const [chartMetric, setChartMetric] = useState('Balance');
  const [downloadFormat, setDownloadFormat] = useState('csv');
  const detailsToggle = useRef(null);
  const [stored] = useState(readStoredData);
  const [history, setHistory] = useState(() => ({ past: [], present: stored.scenario, future: [] }));
  const [versions, setVersions] = useState(stored.versions);
  const [scenarioDirty, setScenarioDirty] = useState(false);
  const [versionsDirty, setVersionsDirty] = useState(false);
  const [storageNotice, setStorageNotice] = useState(stored.notice);
  const [draft, setDraft] = useState(NEW_REVISION);
  const [editingId, setEditingId] = useState(null);
  const [draftError, setDraftError] = useState('');
  const [notifications, setNotifications] = useState([]);
  const nextNotification = useRef(0);
  const notify = useCallback((type, message) => {
    const entry = { id: ++nextNotification.current, type, message, time: new Date() };
    setNotifications(current => [...current, entry]);
  }, []);
  const scenario = history.present;
  const lastId = useRef(Date.now());

  useEffect(() => {
    const media = window.matchMedia(WIDE_LAYOUT);
    const adapt = event => setDetailsOpen(event.matches);
    media.addEventListener('change', adapt);
    return () => media.removeEventListener('change', adapt);
  }, []);

  const commit = useCallback(update => {
    setHistory(current => {
      const next = update(current.present);
      if (JSON.stringify(next) === JSON.stringify(current.present)) return current;
      return { past: [...current.past.slice(-99), current.present], present: next, future: [] };
    });
    setScenarioDirty(true);
  }, []);
  const undo = useCallback(() => {
    setHistory(current => current.past.length ? {
      past: current.past.slice(0, -1), present: current.past.at(-1),
      future: [current.present, ...current.future].slice(0, 100),
    } : current);
    setScenarioDirty(true);
  }, []);
  const redo = useCallback(() => {
    setHistory(current => current.future.length ? {
      past: [...current.past, current.present].slice(-100), present: current.future[0],
      future: current.future.slice(1),
    } : current);
    setScenarioDirty(true);
  }, []);

  useEffect(() => {
    const onKeyDown = event => {
      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'z') {
        event.preventDefault();
        if (event.shiftKey) redo();
        else undo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [undo, redo]);

  useEffect(() => {
    if (!scenarioDirty) return;
    try {
      window.localStorage.setItem('lrc.state', JSON.stringify(scenario));
    } catch {
      setStorageNotice('Browser storage is unavailable. Your scenario and versions will last only for this visit.');
    }
  }, [scenario, scenarioDirty]);
  useEffect(() => {
    if (!versionsDirty) return;
    try {
      window.localStorage.setItem('lrc.versions', JSON.stringify(versions));
    } catch {
      setStorageNotice('Browser storage is unavailable. Your scenario and versions will last only for this visit.');
    }
  }, [versions, versionsDirty]);

  const calculation = useMemo(() => {
    try {
      const inputs = normalizeInputs(scenario.inp, { allowIncomplete: true });
      if (!scheduleReady(inputs)) return {};
      return {
        inputs,
        result: buildSchedule(scenario.inp, scenario.events),
        original: buildSchedule(scenario.inp, []),
        error: '',
      };
    } catch (error) {
      if (!(error instanceof LoanValidationError)) throw error;
      return { error: error.message };
    }
  }, [scenario]);
  const currency = CURRENCIES.includes(scenario.inp.ccy) ? scenario.inp.ccy : 'INR';
  const money = useCallback(value => formatMoney(value, currency), [currency]);
  const versionResults = useMemo(() => versions.map(version => ({
    ...version, result: buildSchedule(version.state.inp, version.state.events),
  })), [versions]);
  const { result, original, inputs } = calculation;
  const previousNotices = useRef(new Set());
  useEffect(() => {
    const current = new Set();
    for (const [type, message] of [
      ['warning', storageNotice], ['error', calculation.error],
      ...(result?.notes ?? []).map(note => ['warning', note]),
    ]) {
      if (!message || current.has(message)) continue;
      current.add(message);
      if (!previousNotices.current.has(message)) notify(type, message);
    }
    previousNotices.current = current;
  }, [storageNotice, calculation.error, result, notify]);

  function reportDraftError(message) {
    setDraftError(message);
    notify('error', message);
  }

  function setInput(key, value) {
    commit(current => ({ ...current, inp: { ...current.inp, [key]: value } }));
  }

  function resetDraft() {
    setDraft(NEW_REVISION);
    setEditingId(null);
    setDraftError('');
  }

  function nextRevisionId(events) {
    let id = Math.max(Date.now(), lastId.current + 1);
    while (events.some(item => item.id === id)) id += 1;
    lastId.current = id;
    return id;
  }

  function applyScenario(next) {
    const inputs = normalizeInputs(next.inp, { allowIncomplete: true });
    if (scheduleReady(inputs)) buildSchedule(next.inp, next.events);
    commit(() => next);
  }

  function restartScenario() {
    commit(freshScenario);
    resetDraft();
    setTab('Overview');
    setDetailsOpen(window.matchMedia(WIDE_LAYOUT).matches);
    setScheduleView('year');
    setChartMetric('Balance');
    setDownloadFormat('csv');
    return 'Restarted. Chat, current loan details, revisions, and view selections were reset. Saved versions were kept.';
  }

  function usePreset(preset) {
    commit(() => ({ inp: { ...preset.inputs }, events: [] }));
    resetDraft();
    return `${preset.label} loan sample loaded. Previous revisions were cleared.`;
  }

  function saveRevision(event) {
    event.preventDefault();
    if (editingId !== null && !scenario.events.some(item => item.id === editingId)) {
      reportDraftError('This revision no longer exists. Cancel editing and add it again.');
      return;
    }
    const id = editingId ?? nextRevisionId(scenario.events);
    try {
      const revision = normalizeRevisions([{ ...draft, id }])[0];
      commit(current => ({
        ...current,
        events: editingId === null ? [...current.events, revision] : current.events.map(item => item.id === id ? revision : item),
      }));
      setDraft(NEW_REVISION);
      setEditingId(null);
      setDraftError('');
      notify('success', editingId === null ? 'Revision added.' : 'Revision updated.');
    } catch (error) {
      if (!(error instanceof LoanValidationError)) throw error;
      reportDraftError(error.message);
    }
  }

  function editRevision(event) {
    setDraft({ type: event.type, at: event.at, value: event.value, mode: event.mode });
    setEditingId(event.id);
    setDraftError('');
  }

  function removeRevision(id) {
    commit(current => ({ ...current, events: current.events.filter(event => event.id !== id) }));
    if (editingId === id) {
      setDraft(NEW_REVISION);
      setEditingId(null);
      setDraftError('');
    }
    notify('success', 'Revision removed.');
  }

  function saveVersion() {
    if (!result) return '';
    const nextNumber = Math.max(0, ...versions.map(version => Number(/^Version (\d+)$/.exec(version.label)?.[1] ?? 0))) + 1;
    const state = { inp: normalizeInputs(scenario.inp), events: normalizeRevisions(scenario.events) };
    setVersions(current => [...current, { label: `Version ${nextNumber}`, savedAt: new Date().toISOString(), state }]);
    setVersionsDirty(true);
    return `Version ${nextNumber} saved in this browser.`;
  }

  function findVersion(number) {
    const version = versions.find(item => item.label === `Version ${number}`);
    if (!version) throw new AssistantError(`There is no Version ${number}. Type list versions to see saved versions.`);
    return version;
  }

  function deleteVersion(label) {
    setVersions(current => current.filter(item => item.label !== label));
    setVersionsDirty(true);
    return `${label} deleted.`;
  }

  function loadVersion(version) {
    commit(() => ({ inp: { ...version.state.inp }, events: version.state.events.map(event => ({ ...event })) }));
    resetDraft();
    return `${version.label} loaded.`;
  }

  function downloadResults(format = downloadFormat) {
    const csv = format === 'csv';
    const text = csv ? scheduleCSV(result) : scenarioJSON(scenario.inp, scenario.events, result);
    const blob = new Blob([text], { type: csv ? 'text/csv;charset=utf-8' : 'application/json' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = csv ? 'repayment-schedule.csv' : 'loan-scenario.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    return `Download requested: ${link.download}`;
  }

  function requireResult() {
    if (!result) throw new AssistantError(calculation.error || PLAN_SETUP);
    return result;
  }

  function revisionAt(index) {
    const event = scenario.events[index - 1];
    if (!event) throw new AssistantError(`There is no revision ${index}. Type list revisions to see them.`);
    return event;
  }

  function runAssistantCommand(command) {
    switch (command.type) {
      case 'help':
        return ASSISTANT_HELP;
      case 'restart':
        return restartScenario();
      case 'undo':
        if (!history.past.length) throw new AssistantError('Nothing to undo.');
        undo();
        return 'Undid your last change.';
      case 'redo':
        if (!history.future.length) throw new AssistantError('Nothing to redo.');
        redo();
        return 'Redid the change.';
      case 'summary': {
        const current = requireResult();
        return [
          `Starting installment: ${money(current.emi0)}`,
          `Total interest: ${money(current.interest)}`,
          `Total repaid: ${money(current.paid)}`,
          `Processing fee: ${money(current.fee)}`,
          `Loan term: ${termLabel(current.n, inputs.freq)} (${current.n} installments)`,
          `Last installment: ${formatDate(current.end)}`,
          `Revisions: ${scenario.events.length}`,
        ].join('\n');
      }
      case 'fields':
        return Object.entries(FIELD_LABELS)
          .map(([field, label]) => `${label}: ${formatInput(field, scenario.inp[field], money)}`)
          .join('\n');
      case 'read':
        return `${FIELD_LABELS[command.field]}: ${formatInput(command.field, scenario.inp[command.field], money)}`;
      case 'set':
        applyScenario({ ...scenario, inp: { ...scenario.inp, [command.field]: command.value } });
        return `${FIELD_LABELS[command.field]} set to ${formatInput(command.field, command.value, money)}.`;
      case 'revision-add': {
        const [revision] = normalizeRevisions([{ ...command.revision, id: nextRevisionId(scenario.events) }]);
        applyScenario({ ...scenario, events: [...scenario.events, revision] });
        return `Added ${describeRevision(revision, money)}.`;
      }
      case 'revision-edit': {
        const current = revisionAt(command.index);
        const [revision] = normalizeRevisions([{ ...command.revision, id: current.id }]);
        applyScenario({ ...scenario, events: scenario.events.map(event => event.id === current.id ? revision : event) });
        if (editingId === current.id) resetDraft();
        return `Updated revision ${command.index}: ${describeRevision(revision, money)}.`;
      }
      case 'revision-delete': {
        const current = revisionAt(command.index);
        applyScenario({ ...scenario, events: scenario.events.filter(event => event.id !== current.id) });
        if (editingId === current.id) resetDraft();
        return `Deleted revision ${command.index}.`;
      }
      case 'revision-clear':
        if (!scenario.events.length) return 'There are no revisions to clear.';
        applyScenario({ ...scenario, events: [] });
        if (editingId !== null) resetDraft();
        return 'Cleared all revisions.';
      case 'revision-list':
        if (!scenario.events.length) return 'There are no revisions yet. Type add rate change 9.25 at 12 to add one.';
        return scenario.events.map((event, index) => {
          const late = result?.unapplied.includes(event.id) ? ' (after the loan ends, so no effect)' : '';
          return `${index + 1}. ${describeRevision(event, money)}${late}`;
        }).join('\n');
      case 'preset': {
        const preset = PRESETS.find(item => item.label.toLowerCase() === command.name);
        return usePreset(preset);
      }
      case 'version-save':
        requireResult();
        return saveVersion();
      case 'version-list':
        if (!versionResults.length) return 'No versions are saved yet. Type save version to save the current scenario.';
        return versionResults.map(version => {
          const ccy = version.state.inp.ccy;
          return `${version.label}: starting installment ${formatMoney(version.result.emi0, ccy)}, `
            + `total interest ${formatMoney(version.result.interest, ccy)}, ${version.result.n} installments`;
        }).join('\n');
      case 'version-load':
        return loadVersion(findVersion(command.number));
      case 'version-delete':
        return deleteVersion(findVersion(command.number).label);
      case 'tab':
        setTab(command.tab);
        return `Opened the ${command.tab} tab.`;
      case 'chart':
        requireResult();
        setChartMetric(command.metric);
        setTab('Overview');
        return `Showing the ${command.metric.toLowerCase()} chart.`;
      case 'schedule':
        requireResult();
        setScheduleView(command.view);
        setTab('Schedule');
        return `Showing the schedule by ${command.view === 'year' ? 'year' : 'installment'}.`;
      case 'details':
        setDetailsOpen(command.open);
        return `Loan details ${command.open ? 'shown' : 'hidden'}.`;
      case 'export':
        requireResult();
        setDownloadFormat(command.format);
        return downloadResults(command.format);
      default:
        throw new AssistantError("I didn't understand that. Type help to see what I can do.");
    }
  }

  const interestDifference = result && Math.round((original.interest - result.interest) * 100) / 100;
  const periodDifference = result && original.n - result.n;
  const costParts = result ? [
    { label: 'Principal', color: 'principal', amount: inputs.principal },
    { label: 'Interest', color: 'interest', amount: result.interest },
    { label: 'Fee', color: 'fee', amount: result.fee },
  ].map(part => ({ ...part, share: part.amount / (inputs.principal + result.interest + result.fee) * 100 })) : [];

  return <>
    <header className="site-header">
      <div className="header-inner">
        <div className="header-title"><h1>Loan Repayment Calculator</h1></div>
        <Notifications entries={notifications} clear={() => setNotifications([])} />
      </div>
    </header>
    <main className={`app-layout${detailsOpen ? ' details-open' : ''}`}>
      <button ref={detailsToggle} type="button" className="sidebar-toggle" aria-expanded={detailsOpen}
        aria-controls="loan-details" onClick={() => setDetailsOpen(open => !open)}>
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
          <rect x="3" y="4" width="18" height="16" rx="3" /><path d="M9 4v16" />
        </svg>
        Loan details <span className="toggle-action">{detailsOpen ? 'Hide' : 'Show'}</span>
      </button>
      <aside className="loan-card" id="loan-details" aria-label="Your loan details" hidden={!detailsOpen}
        onKeyDown={event => {
          if (event.key === 'Escape' && event.target.tagName !== 'SELECT') {
            setDetailsOpen(false);
            detailsToggle.current.focus();
          }
        }}>
        <div className="preset-block"><span className="field-label">Select your Loan Type</span>
          <div className="preset-buttons">{PRESETS.map(preset => <button type="button" className="chip" key={preset.label}
            onClick={() => notify('info', usePreset(preset))}>{preset.label}</button>)}</div>
          <small>Loading a sample clears your revisions.</small>
        </div>
        <div className="fields">
          <NumericField full label="Loan amount" example={DEFAULT_INPUTS.principal} min="0" step="0.01" inputMode="decimal"
            value={scenario.inp.principal} onChange={event => setInput('principal', event.target.value)} />
          <NumericField label="Annual interest rate (%)" example={DEFAULT_INPUTS.rate} min="0" max="50" step="0.01" inputMode="decimal"
            value={scenario.inp.rate} onChange={event => setInput('rate', event.target.value)} />
          <NumericField label="Processing fee (%)" example={DEFAULT_INPUTS.fee} min="0" step="0.01" inputMode="decimal"
            value={scenario.inp.fee} onChange={event => setInput('fee', event.target.value)} />
          <NumericField label="Term (years)" example={DEFAULT_INPUTS.years} min="0" max="40" step="1" inputMode="numeric"
            value={scenario.inp.years} onChange={event => setInput('years', event.target.value)} />
          <NumericField label="Additional months" example={3} min="0" max="11" step="1" inputMode="numeric"
            value={scenario.inp.months} onChange={event => setInput('months', event.target.value)} />
          <label className="field"><span>Repayment frequency</span><select value={scenario.inp.freq}
            onChange={event => setInput('freq', event.target.value)}>{Object.entries(FREQUENCIES).map(([key, item]) =>
              <option value={key} key={key}>{item.label}</option>)}</select></label>
          <label className="field"><span>Currency</span><select value={scenario.inp.ccy}
            onChange={event => setInput('ccy', event.target.value)}>{CURRENCIES.map(code => <option key={code} value={code}>{code}</option>)}</select></label>
          <label className="field full"><span id="first-installment-label">First installment date</span>
            <input type="date" value={scenario.inp.start} aria-labelledby="first-installment-label"
              aria-describedby={!scenario.inp.start ? 'first-installment-example' : undefined}
              onChange={event => setInput('start', event.target.value)} />
            {!scenario.inp.start && <small className="field-example" id="first-installment-example">e.g. {formatDate(DEFAULT_INPUTS.start)}</small>}
          </label>
        </div>
        <p className="input-note">Partial periods are rounded up. Currency changes formatting only; no conversion is applied.</p>
        {calculation.error && <div className="notice error" role="alert">{calculation.error}</div>}
        <div className="history-actions"><button type="button" className="button" onClick={undo} disabled={!history.past.length}
          title="Ctrl+Z">Undo</button><button type="button" className="button" onClick={redo} disabled={!history.future.length}
          title="Ctrl+Shift+Z">Redo</button><small>Up to 100 changes</small></div>
        <section className="export-card" aria-labelledby="export-title">
          <h2 id="export-title">Export results</h2>
          <p className="export-hint">{downloadFormat === 'json'
            ? 'Inputs, revisions and results, to reload or share.'
            : 'Every installment in a spreadsheet-ready file.'}</p>
          <div className="export-download">
            <label className="field"><span>Format</span>
              <select value={downloadFormat} onChange={event => setDownloadFormat(event.target.value)}>
                <option value="csv">Schedule CSV</option><option value="json">Scenario JSON</option>
              </select></label>
            <button type="button" className="button primary export-button" disabled={!result} onClick={() => notify('info', downloadResults())}>
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.2"
                strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 4v11M7 11l5 5 5-5M5 20h14" /></svg>
              Download
            </button>
          </div>
        </section>
      </aside>

      <DashboardTabs active={tab} select={setTab} />
      <div className="main-content">
        <div key={tab} className={`dashboard-panel${tab === 'Overview' ? ' overview-panel' : ''}`} id="dashboard-panel" role="tabpanel"
          aria-labelledby={`tab-${DASHBOARD_TABS.indexOf(tab)}`} tabIndex={0}>
        {calculation.error && !detailsOpen && <div className="notice error" role="alert">{calculation.error}{' '}
          <button type="button" className="text-button" onClick={() => {
            setDetailsOpen(true);
            detailsToggle.current.focus();
          }}>Edit loan details</button></div>}
        {!result && ['Overview', 'Schedule'].includes(tab) &&
          <section className="pane empty-state"><h2>Your plan will appear here</h2><p>{PLAN_SETUP}</p></section>}
        {tab === 'Overview' && result &&
          <section className="pane overview-card" aria-labelledby="overview-title">
            <div className="overview-head">
              <h2 id="overview-title">Repayment overview</h2>
              <span className="plan-tag">{FREQUENCIES[inputs.freq].label} plan</span>
            </div>
            <div className="summary-grid"><div className="hero-amount"><span>Starting installment</span><strong>{money(result.emi0)}</strong>
              <small>per {inputs.freq === 'monthly' ? 'month' : inputs.freq === 'fortnightly' ? 'fortnight' : 'quarter'} before any revisions</small></div>
            <div className="metrics-grid">
              <div><span>Total interest</span><strong>{money(result.interest)}</strong><small>{(result.interest / inputs.principal * 100).toFixed(1)}% of loan amount</small></div>
              <div><span>Total repaid</span><strong>{money(result.paid)}</strong><small>Excludes processing fee</small></div>
              <div><span>Loan term</span><strong>{termLabel(result.n, inputs.freq)}</strong><small>{result.n} installments</small></div>
              <div><span>Last installment</span><strong>{formatDate(result.end)}</strong><small>Processing fee: {money(result.fee)}</small></div>
            </div></div>
            <div className="cost-split"><div className="split-heading"><strong>Where your money goes</strong><span>Including upfront fee</span></div>
              <div className="split-bar" role="img" aria-label={`Principal ${money(inputs.principal)}, interest ${money(result.interest)}, processing fee ${money(result.fee)}.`}>
                {costParts.map(part => <span key={part.color} className={`split-${part.color}`} style={{ width: `${part.share}%` }} />)}
              </div>
              <div className="split-legend">{costParts.map(part => <span key={part.color}><i className={`${part.color}-color`} />
                {part.label} {money(part.amount)} <b>({part.share.toFixed(2)}%)</b></span>)}</div></div>
            {scenario.events.length > 0 && <div className="impact">
              <span className="impact-icon" aria-hidden="true">↗</span><div><strong>Revision impact vs. original</strong>
                <p>{money(Math.abs(interestDifference))} interest {interestDifference >= 0 ? 'saved' : 'added'} · {' '}
                  {Math.abs(periodDifference)} {Math.abs(periodDifference) === 1 ? 'installment' : 'installments'} {periodDifference >= 0 ? 'fewer' : 'more'}</p></div></div>}
            {!!result.notes.length && <div className="notice warning" role="status"><strong>Plan notes</strong><ul>{result.notes.map((note, index) => <li key={index}>{note}</li>)}</ul></div>}
          </section>}

        {tab === 'Revisions' && <section className="pane revision-card" aria-labelledby="revisions-title">
          <div className="section-heading">
            <div><span className="eyebrow">EXPLORE WHAT-IFS</span><h2 id="revisions-title">Plan revisions</h2>
              <p>See how a rate change, prepayment, or new installment affects your loan.</p></div>
            <span className="count-tag">{scenario.events.length} {scenario.events.length === 1 ? 'revision' : 'revisions'}</span>
          </div>
          <form className="revision-form" onSubmit={saveRevision} noValidate>
            <label className="field"><span>Revision type</span><select value={draft.type} onChange={event => setDraft(current => ({
              ...current, type: event.target.value, value: 0, mode: event.target.value === 'emi' ? 'tenure' : current.mode,
            }))}>{Object.entries(REVISION_NAMES).map(([key, name]) => <option value={key} key={key}>{name}</option>)}</select></label>
            <NumericField label="At installment #" example={25} min="1" step="1" inputMode="numeric"
              value={draft.at} onChange={event => setDraft(current => ({ ...current, at: event.target.value }))} />
            <NumericField label={draft.type === 'rate' ? 'New annual rate (%)' : draft.type === 'prepay' ? 'Prepayment amount' : 'New installment amount'}
              example={REVISION_EXAMPLES[draft.type]} min={draft.type === 'rate' ? '0' : '0.01'} max={draft.type === 'rate' ? '50' : undefined}
              step="0.01" inputMode="decimal" value={draft.value}
              onChange={event => setDraft(current => ({ ...current, value: event.target.value }))} />
            {draft.type !== 'emi' && <label className="field"><span>After the change</span><select value={draft.mode}
              onChange={event => setDraft(current => ({ ...current, mode: event.target.value }))}>
              <option value="tenure">Keep installment; change term</option><option value="emi">Keep end date; change installment</option>
            </select></label>}
            <div className="revision-submit"><button type="submit" className="button primary">{editingId === null ? 'Add revision' : 'Save revision'}</button>
              {editingId !== null && <button type="button" className="button" onClick={resetDraft}>Cancel</button>}</div>
            {draftError && <p className="form-error" role="alert">{draftError}</p>}
          </form>
          {scenario.events.length ? <ol className="revision-list">{scenario.events.map((event, index) => <li key={event.id}>
            <span className="revision-number">{index + 1}</span><div className="revision-details"><strong>{REVISION_NAMES[event.type]}</strong>
              <span>Installment {event.at} · {event.type === 'rate' ? `${event.value}%` : money(event.value)}
                {event.type !== 'emi' && ` · ${event.mode === 'tenure' ? 'Keep installment' : 'Keep end date'}`}</span>
              {result?.unapplied.includes(event.id) && <span className="late-tag">After loan ends</span>}</div>
            <div className="row-actions"><button type="button" className="text-button" onClick={() => editRevision(event)} aria-label={`Edit revision ${index + 1}`}>Edit</button>
              <button type="button" className="text-button danger" onClick={() => removeRevision(event.id)} aria-label={`Delete revision ${index + 1}`}>Delete</button></div>
          </li>)}</ol> : <p className="empty-revisions">No revisions yet. Add one above to compare it with your original plan.</p>}
          <p className="input-note">Changes at the same installment apply in this order: rate, new installment, then prepayment. Prepayments are made after the regular payment.</p>
        </section>}

        {tab === 'Schedule' && result &&
          <Schedule result={result} currency={currency} money={money} view={scheduleView} setView={setScheduleView} />}

        {tab === 'Overview' && <div className="overview-lower">
          {result && <BalanceChart result={result} original={original} events={scenario.events} money={money}
            metric={chartMetric} setMetric={setChartMetric} />}
          <section className="pane versions-card" aria-labelledby="versions-title">
          <div className="section-heading"><div><span className="eyebrow">SAVE AND COMPARE</span><h2 id="versions-title">Your scenarios</h2></div>
            <button type="button" className="button primary" title="Save this scenario in this browser" onClick={() => notify('success', saveVersion())} disabled={!result}>Save current version</button></div>
          {versionResults.length ? <div className="table-scroll versions-scroll"><table className="versions-table">
            <thead><tr><th scope="col">Compare</th>{versionResults.map(version => <th scope="col" key={version.label}>
              {version.label}<small>{new Date(version.savedAt).toLocaleString()}</small></th>)}</tr></thead>
            <tbody>{[
              ['Starting installment', item => item.result.emi0],
              ['Total interest', item => item.result.interest],
              ['Total repaid', item => item.result.paid],
              ['Processing fee', item => item.result.fee],
              ['Installments', item => item.result.n],
              ['Last payment', item => formatDate(item.result.end)],
            ].map(([label, value], index) => <tr key={label}><th scope="row">{label}</th>{versionResults.map(version => {
              const output = value(version);
              const display = index < 4 ? formatMoney(output, version.state.inp.ccy) : output;
              return <td key={version.label}>{display}</td>;
            })}</tr>)}
            <tr><th scope="row">Actions</th>{versionResults.map(version => <td key={version.label}>
              <div className="row-actions"><button type="button" className="text-button" onClick={() => notify('info', loadVersion(version))}
                aria-label={`Load ${version.label}`}>Load</button><button type="button" className="text-button danger"                 onClick={() => notify('success', deleteVersion(version.label))} aria-label={`Delete ${version.label}`}>Delete</button></div></td>)}</tr></tbody>
          </table></div> : <p className="empty-revisions">No saved versions yet. Save your current plan to compare it later.</p>}
          </section>
        </div>}

        {tab === 'Overview' && <p className="disclaimer">Illustrative reducing-balance estimates only. Interest is calculated per repayment period; late charges, penalties, taxes, and day-count interest are not included. Confirm actual terms with your lender.</p>}
        </div>
      </div>
    </main>
    <LoanAssistant run={runAssistantCommand} />
  </>;
}

createRoot(document.getElementById('root')).render(<App />);
