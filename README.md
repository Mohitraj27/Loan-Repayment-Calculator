# Loan Repayment Calculator

A browser-based calculator for reducing-balance loans. Enter a loan amount, annual rate, term, repayment frequency and first payment date to see the installment, interest, payoff date and complete schedule. The design and calculation rules are documented in [Loan Repayment Calculator Design and Logic.docx](<./Loan Repayment Calculator Design and Logic.docx>).

![Loan Repayment Calculator dashboard showing the loan details, repayment overview, payoff chart, and open Loan Repayment Assistant listing a sample revision](./screenshots/loan-repayment-dashboard.png)

A fresh plan starts with zeroes in the numeric fields and no first installment date. The field examples aren't applied automatically. Enter a positive amount, a term of at least one month, and a first installment date to calculate a schedule, or choose a sample loan.

Use **Loan details** to show or hide the sidebar. Under **Export results**, choose CSV or JSON and select **Download** to save a file. On small screens, select **Hide** to return to the dashboard. **Overview** shows the repayment summary, balance chart and saved scenarios in one view. Save, compare, load or delete versions beside the chart (below it on phones). Long comparisons scroll inside their card without moving the overview. Switch to **Revisions** or **Schedule** without changing your scenario.

The cost breakdown shows principal, interest and the upfront fee as percentages of the total. In **Your payoff journey**, switch between outstanding balance, cumulative interest and cumulative repayments to compare the current and original plans. Repayments include prepayments but exclude the upfront fee. Below the graph, two bars compare the principal share of the first and last regular payments, excluding extra prepayments.

Add rate changes, prepayments or a new installment at a chosen installment number to explore how your plan changes. Rate changes and prepayments can either keep the installment or keep the end date. Compare the revised plan with the original chart, save and compare versions, and undo or redo scenario changes.

Action confirmations, warnings and errors appear as dismissible toasts below the notification bell at the top right. Open **Notifications** in the header to review messages from this visit, newest first. Clearing the list does not change your loan.

The **Loan Repayment Assistant** chat opens by default at the bottom right. Use **Expand chat window** in the chat header for more space and **Restore chat size** to switch back. Close it with **×** or Escape while focused inside the panel, and use the launcher to reopen it. Type commands such as `set rate to 9.25%`, `add rate change 8.5 at 12 keep end date`, `list revisions`, `save version`, `load version 1`, `go to schedule`, `export schedule as csv` or `undo`. Type `help` to see every command. Chat changes pass through the same validation as the form, so invalid input is rejected with a message. The assistant is rule-based and runs entirely in the browser; it does not use an AI service.

Calculations run locally in the browser. The current scenario and saved versions are kept in browser localStorage when available; if storage is blocked, they last only until the page is reloaded or closed. Storage is unencrypted and specific to the browser and device, so avoid sensitive details on shared devices. The app does not upload calculator inputs.

Send `restart` in the assistant to clear the chat, reset the current loan and revisions, and restore the dashboard's default selections. Saved versions are kept. `undo` can recover the prior loan and revisions, but not the cleared chat.

## Run on Windows

Use Python 3.11+ with SQLite FTS5 and Node.js 20.19+ or 22.12+. From this folder in PowerShell:

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
npm.cmd --prefix frontend ci
npm.cmd --prefix frontend run build
.\.venv\Scripts\python.exe -m uvicorn backend.main:app --host 127.0.0.1 --port 8000 --no-access-log
```

Open [the app](http://127.0.0.1:8000). For frontend development, run `npm.cmd --prefix frontend run dev`; the calculator does not need a backend API.

## Streamlit demo

After installing `requirements.txt`, run:

```powershell
.\.venv\Scripts\python.exe -m streamlit run streamlit_app.py
```

For Streamlit Community Cloud, select this repository and branch and set **Main file path** to `streamlit_app.py`. The checked-in `frontend/streamlit_build` is required. After editing the React interface or engine, rebuild it with `npm.cmd --prefix frontend run build:streamlit` and commit the updated build.

## Calculation assumptions

- The nominal annual rate is divided by 12, 26 or 4 for monthly, fortnightly or quarterly payments. A term that does not contain a whole number of periods is rounded up to the next period.
- Formula installments are rounded up to 0.01 and interest is rounded to 0.01 each period. A revised installment may be adjusted to preserve the actual end date; if cent precision makes that impossible, the app shows a note. The last installment settles the remaining balance. Calendar-month dates retain the original day where possible; fortnightly dates advance by 14 days.
- Prepayments are made after the regular installment and cannot exceed the remaining balance. Revisions on the same installment apply in rate, new installment, then prepayment order. A revision after payoff has no effect.
- The upfront processing fee is shown separately and is excluded from total repaid and interest. The currency changes formatting only; it does not convert amounts.
- A schedule is capped at 1,200 installments. If a changed rate or installment cannot cover interest, the app shows a warning and applies the safeguards described in the design document.
- Estimates assume payments are on time and exclude daily interest, penalties, taxes, APR and insurance. Confirm actual terms and amounts with your lender.

## Validate

```powershell
.\.venv\Scripts\python.exe -m pip install -r requirements-dev.txt
.\.venv\Scripts\python.exe -m pytest -q
npm.cmd --prefix frontend test
npm.cmd --prefix frontend run build
npm.cmd --prefix frontend run build:streamlit
```
