import React, { useEffect, useRef, useState } from 'react';
import { AssistantError, parseAssistantCommand } from './assistant-commands.js';
import { LoanValidationError } from './loan.js';

const COMMAND_EXAMPLE = 'set loan amount to 2500000';
const GREETING = `Hi, I'm your Loan Repayment Assistant. Try "${COMMAND_EXAMPLE}", "set term to 20 years", and "set start date to 2027-01-05", or type "load home loan" to try a sample. Type "help" for more commands.`;
const WELCOME = { id: 0, role: 'assistant', text: GREETING };
const SUGGESTIONS = ['summary', 'list revisions', 'save version', 'show schedule by installment', 'help', 'restart'];

export default function LoanAssistant({ run }) {
  const [open, setOpen] = useState(true);
  const [expanded, setExpanded] = useState(false);
  const [text, setText] = useState('');
  const [messages, setMessages] = useState([WELCOME]);
  const nextMessage = useRef(1);
  const launcher = useRef(null);
  const input = useRef(null);
  const log = useRef(null);
  const focusOnOpen = useRef(false);
  const sizeAction = expanded ? 'Restore chat size' : 'Expand chat window';

  useEffect(() => {
    if (open && focusOnOpen.current) {
      focusOnOpen.current = false;
      input.current.focus();
    }
  }, [open]);

  useEffect(() => {
    if (open) log.current.scrollTop = log.current.scrollHeight;
  }, [messages, open]);

  function post(role, message) {
    const id = nextMessage.current++;
    setMessages(current => [...current, { id, role, text: message }]);
  }

  function submit(event) {
    event.preventDefault();
    const message = text.trim();
    if (!message) return;
    setText('');
    post('user', message);
    try {
      const command = parseAssistantCommand(message);
      const reply = run(command);
      if (command.type === 'restart') setMessages([WELCOME]);
      post('assistant', reply);
    } catch (error) {
      if (!(error instanceof AssistantError || error instanceof LoanValidationError)) throw error;
      post('error', error.message);
    }
  }

  function close() {
    setOpen(false);
    launcher.current.focus();
  }

  return <>
    <button ref={launcher} type="button" className="assistant-launcher" aria-label="Loan Repayment Assistant"
      aria-expanded={open} aria-controls="loan-assistant-panel" onClick={() => {
        if (open) close();
        else {
          focusOnOpen.current = true;
          setOpen(true);
        }
      }}>
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
        strokeLinejoin="round" aria-hidden="true">
        <path d="M5 6.5A2.5 2.5 0 0 1 7.5 4h9A2.5 2.5 0 0 1 19 6.5v6a2.5 2.5 0 0 1-2.5 2.5H11l-4.5 4v-4h-1A2.5 2.5 0 0 1 5 12.5z" />
      </svg>
      <span>Loan Repayment Assistant</span>
    </button>
    <section id="loan-assistant-panel" className={expanded ? 'assistant-panel assistant-panel-expanded' : 'assistant-panel'}
      aria-labelledby="assistant-title" hidden={!open}
      onKeyDown={event => {
        if (event.key === 'Escape') close();
      }}>
      <header className="assistant-header">
        <div>
          <h2 id="assistant-title">Loan Repayment Assistant</h2>
          <p>Change loan fields, revisions, versions, and tabs.</p>
        </div>
        <div className="assistant-header-actions">
          <button type="button" className="assistant-header-button" aria-label={sizeAction} title={sizeAction}
            onClick={() => setExpanded(current => !current)}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
              strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d={expanded ? 'M4 9h5V4m11 5h-5V4M4 15h5v5m11-5h-5v5' : 'M4 9V4h5m6 0h5v5M4 15v5h5m6 0h5v-5'} />
            </svg>
          </button>
          <button type="button" className="assistant-header-button" aria-label="Close assistant" onClick={close}>×</button>
        </div>
      </header>
      <div className="assistant-log" role="log" ref={log}>
        {messages.map(message => <div key={message.id} className={`assistant-message ${message.role}`}>{message.text}</div>)}
      </div>
      <div className="assistant-suggestions">
        {SUGGESTIONS.map(suggestion => <button key={suggestion} type="button" className="chip"
          onClick={() => {
            setText(suggestion);
            input.current.focus();
          }}>{suggestion}</button>)}
      </div>
      <form className="assistant-form" onSubmit={submit}>
        <input ref={input} type="text" value={text} autoComplete="off" placeholder={`Try: ${COMMAND_EXAMPLE}`}
          aria-label="Message the Loan Repayment Assistant" onChange={event => setText(event.target.value)}
          onKeyDown={event => {
            // Keep Ctrl/Cmd+Z for this text field instead of undoing the loan change.
            if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') event.stopPropagation();
          }} />
        <button type="submit" className="button primary" disabled={!text.trim()}>Send</button>
      </form>
      <p className="assistant-footer">Loan data stays in this browser.</p>
    </section>
  </>;
}
