# D.1 — Open costs of Laganda

> Designed 2026-12-28 (ADR 0099). Together with P3.26 part F. Part A is built;
> what it decided is in the ADR.

## Context
Read first: `CLAUDE.md`, `MANIFESTO.md`, **ADR 0099**, ADR 0045, ADR 0084,
`docs/hosting-and-billing.md`.

What exists: plans, subscriptions, invoices and dunning (P1.13, with
`BILLING_ENABLED`), the console with capabilities, actions and its log
(P3.26), club statistics without names (`ops.club_stats`).

## Goal
The operator sees in the console how many months the money lasts, decides when
clubs begin to pay, and everybody can see the same figures.

## User stories
- As the operator, I write that the company has paid in twelve months' buffer,
  and that the servers cost an amount a month from January. The console says
  how many months are left.
- As the operator, I confirm December: storage cost more than expected, I
  correct it, and publish the month.
- As the operator, I am told when nine months remain, try different prices
  against today's clubs, and choose the date when invoicing starts.
- As Eva (treasurer), I read three months before the first invoice what the
  club will pay and how it was worked out.
- As anyone, I read on the public page what the service costs and how long the
  money lasts.

## Data model
Operator-owned (`ops`), no club, no person; history on (it says who wrote what).
Part A made `cost_entries` and `cost_settings` with what it needs, and
`cost_income` and `cost_status`, which the worker counts every night.
- `ops.cost_entries` (`month date`, `flow` `contribution | cost`, `kind`,
  `amount_minor`, `currency`, `state` `expected | confirmed`, `given boolean`
  for work, `note` never published, `repeats_from` for what repeats).
- `ops.cost_settings` (one row: the two warnings, the limit, the upper limit,
  notice in days, `invoicing_from date`, `public boolean`, free up to, amount
  per member, cap), and `ops.cost_months` (`month`, `published_at`).
Income is a sum over paid invoices. Never deleted by retention: no personal
data.

## API
| Method | Path | Capability |
|---|---|---|
| GET | `/ops/costs?from&to` | `billing` |
| POST, PATCH, DELETE | `/ops/costs/entries` | `billing`; a published month only by a correction |
| PUT | `/ops/costs/settings` | `billing` |
| POST | `/ops/costs/months/{month}/publish` | `billing` |
| GET | `/ops/costs/price-preview` | `billing`; sizes and sums, no club names |
| PUT, DELETE | `/ops/costs/invoicing-start` | `billing`, second factor, reason |
| GET | `/open-costs` | public, cached |

## Parts
- **A — The account:** entries, repeating costs, margin, warnings (the
  console's first page and the operator's notice), help. Useful at once and
  independent of billing. **Before launch.**
- **B — The public page:** published months. After A.
- **C — Invoicing:** prices, preview, start date, the message to club
  managers, the figures on the invoice. After A, before the first invoice.

## Acceptance criteria
- [x] The margin agrees with a table of cases: a buffer only, costs only
  expected, a corrected month, given work, a month without entries.
- [ ] Without the capability every endpoint answers 403; the public one shows
  only published months and never a note.
- [ ] With `BILLING_ENABLED=true` and no start date, or one ahead, no invoice
  is made and no club is limited.
- [ ] The start cannot be set nearer than the notice period.
- [x] Each warning is sent once, and again only if the margin has been above
  it in between.
- [ ] The word list, the help and the texts in sv, en and nb never call the
  buffer a guarantee.

## Out of scope
Holding or moving money, connecting to a bank, the company's own bookkeeping.
