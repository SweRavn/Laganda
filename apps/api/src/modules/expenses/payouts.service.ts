// SPDX-License-Identifier: AGPL-3.0-only
// Paying claims (P3.9, ADR 0048 as amended).
//
// - Payout accounts: one per person and club, checked by the country pack,
//   sealed with the club's data key (AAD: the row's ID). Opened only for the
//   person's own view of the holder's name, a payment file, or a batch's
//   payment list. The fingerprint (a keyed hash) tells a changed account.
// - Batches (UB-1, UB-2, …): approved claims in no other batch, never the
//   caller's own (here, in the items' check and in the claim's), grouped to
//   one payment per claimant. The claims are locked in ID order, so a claim
//   goes into one batch and is paid once.
// - `bank_file`: the pack's pain.001, written on every download and never
//   stored (its SHA-256 is); `manual`: the payment list. Either is marked
//   paid with the bank's date. An account changed since the batch was made
//   stops both: the batch is cancelled and made again.
// - `swish`: a payment plugin's payouts; the provider's answers settle each
//   payment. Each is sent to the provider once, under its own ID. Without a
//   certain answer (ADR 0064, "only a certain answer ends a payment") it
//   stays pending, so its claims cannot be paid again: it is asked about for
//   as long as it takes, and after half an hour the payers are told and may
//   say how it ended. The payee's phone and personal identity number are read
//   for the call and nowhere else.
// - Paying posts one voucher (series D) and charges the desks chosen at the
//   approval.
// Accounts, holders and identity numbers never reach a log, an audit event,
// an export or an error: IDs and codes only.

import { createHash } from "node:crypto";

import {
  getCountryPack,
  isSupportedCountry,
  lastDigits,
  mileageRatePerKm,
  normalizeBankAccount,
  type PayoutRules,
  writePain001,
} from "@laganda/country-packs";
import { audit, type Database, outbox, savepoint, type TenantContext, type Tx } from "@laganda/db";
import { type PayoutState, PayoutStateSchema } from "@laganda/plugin-api";
import type { Logger } from "@laganda/server-kit";
import {
  type CancelPayoutBatchInput,
  CancelPayoutBatchSchema,
  localDate,
  type PayExpenseClaimInput,
  PayExpenseClaimSchema,
  PAYMENT_ATTENTION_MINUTES,
  PAYOUT_BATCH_MAX_CLAIMS,
  type PayoutAccountKind,
  type PayoutBatchInput,
  PayoutBatchInputSchema,
  payoutBatchLabel,
  type PayoutMethod,
  type PayoutNote,
  type PayPayoutBatchInput,
  PayPayoutBatchSchema,
  type PutPayoutAccountInput,
  PutPayoutAccountSchema,
  type SettlePayoutInput,
  SettlePayoutSchema,
  swishPhone,
  uuidv7,
} from "@laganda/shared";

import type { FieldEncryption } from "../../platform/crypto/field-encryption.ts";
import { DomainError, isDomainError } from "../../platform/domain/domain-error.ts";
import { actorPersonId, parseInput } from "../../platform/domain/run.ts";
import { errorCode } from "../../platform/logging/app-logger.ts";
import type { AccountingService, PostingInput, UnbookedItem } from "../accounting/index.ts";
import type { CashDesksService } from "../cash-desks/index.ts";
import type { ClubsService } from "../clubs/index.ts";
import type { FeesService } from "../fees/index.ts";
import { nextCheckAt } from "../payments/index.ts";
import type { PeopleService } from "../people/index.ts";
import type { PluginCaller, PluginRegistry, PluginsService } from "../plugins/index.ts";
import { CLAIM_SERIES, costLines, mergeLines, type PostingLine } from "./expense-posting.ts";
import * as claims from "./expenses.repository.ts";
import { claimText, zonedMidnight } from "./expenses.service.ts";
import * as unbooked from "./expenses.unbooked.ts";
import * as repo from "./payouts.repository.ts";

export type { BatchRow, ItemRow } from "./payouts.repository.ts";

/** Payouts started or asked about at once, per batch; batches per run of the job. */
const PARALLEL = 5;
const BATCHES_PER_RUN = 100;

/** Why a payout still waits: no certain answer, or another amount than asked for was paid. */
const NO_ANSWER = "payout.no_answer";
const AMOUNT_MISMATCH = "payout.amount_mismatch";
/** Why one ended without the provider: it was certainly never sent, or a payer said so. */
const PAYEE_MISSING = "payout.payee_missing";
const PROVIDER_UNAVAILABLE = "payout.provider_unavailable";
const SETTLED_UNPAID = "payout.settled_unpaid";

/** One payment to one person: the batch's items that share a payout ID. */
interface Payout {
  payoutId: string;
  personId: string;
  amountMinor: number;
  reference: string | null;
  started: boolean;
}

/** Whether a payer should look at a payout. */
export const payoutNeedsAttention = (i: { status: string; attentionAt: Date | null }): boolean =>
  i.status === "pending" && i.attentionAt !== null;

const accountAad = (id: string, field: "number" | "holder") =>
  `expense_payout_accounts:${id}:${field}`;

export interface PayoutsDeps {
  accounting: AccountingService;
  cashDesks: CashDesksService;
  clubs: ClubsService;
  fees: FeesService;
  people: PeopleService;
  plugins: PluginsService;
  registry: PluginRegistry;
  encryption: FieldEncryption;
  logger?: Pick<Logger, "warn">;
}

export interface MyAccountView {
  kinds: readonly PayoutAccountKind[];
  account: {
    kind: PayoutAccountKind;
    lastDigits: string;
    holder: string;
    changedAt: Date;
  } | null;
}

export interface PreviewPayment {
  personId: string;
  amountMinor: number;
  account: { kind: PayoutAccountKind; lastDigits: string } | null;
  notes: PayoutNote[];
  claims: claims.ClaimRow[];
}
export interface PreviewView {
  batch: repo.BatchRow | null;
  method: PayoutMethod;
  payOn: string;
  currency: string;
  payments: PreviewPayment[];
  ownClaims: number;
  more: boolean;
}
export interface BatchView {
  batch: repo.BatchRow;
  items: (repo.ItemRow & { notes: PayoutNote[] })[];
}
export interface PaymentListView {
  batch: repo.BatchRow;
  payments: {
    payoutId: string;
    personId: string;
    amountMinor: number;
    account: { kind: PayoutAccountKind; number: string; holder: string } | null;
  }[];
}

interface ClaimsPosting {
  source: "expense_claim_payment" | "expense_payout_batch";
  sourceId: string;
  date: string;
  text: string;
  from: "bank" | "cash";
}

export class PayoutsService {
  private readonly db: Database;
  private readonly deps: PayoutsDeps;
  private readonly now: () => Date;

  constructor(db: Database, deps: PayoutsDeps, now: () => Date = () => new Date()) {
    this.db = db;
    this.deps = deps;
    this.now = now;
  }

  // --- The person's own account ----------------------------------------------------------------

  myAccount(context: TenantContext): Promise<MyAccountView> {
    const me = actorPersonId(context);
    return this.db.withTenant(context, async (tx) => {
      await this.requireRelation(tx, context.clubId);
      return this.accountView(tx, context.clubId, me);
    });
  }

  /** Saves the caller's account; another number than before is told to them by email. */
  async putAccount(context: TenantContext, input: PutPayoutAccountInput): Promise<MyAccountView> {
    const data = parseInput(PutPayoutAccountSchema, input);
    const me = actorPersonId(context);
    return this.db.withTenant(context, async (tx) => {
      await this.requireRelation(tx, context.clubId);
      const { kinds } = await this.kindsOf(tx, context.clubId);
      if (!kinds.includes(data.kind)) throw new DomainError("payout_account_kind_unavailable");
      const number = normalizeBankAccount(data.kind, data.number);
      if (!number) throw new DomainError("payout_account_invalid");
      const { encryption } = this.deps;
      const fingerprint = encryption.blindIndex(
        "payout_account",
        `${context.clubId}:${data.kind}:${number}`,
      );
      const seal = async (id: string) => ({
        id,
        kind: data.kind,
        numberSealed: await encryption.encrypt(
          tx,
          context.clubId,
          number,
          accountAad(id, "number"),
        ),
        holderSealed: await encryption.encrypt(
          tx,
          context.clubId,
          data.holder,
          accountAad(id, "holder"),
        ),
        lastDigits: lastDigits(number),
        fingerprint,
      });
      const newId = uuidv7();
      const inserted = await repo.insertAccount(tx, { ...(await seal(newId)), personId: me });
      let changed = true;
      let accountId = newId;
      if (!inserted) {
        const before = (await repo.accountsOf(tx, [me])).get(me);
        if (!before) throw new DomainError("not_found");
        accountId = before.id;
        changed = before.fingerprint !== fingerprint;
        await repo.updateAccount(tx, await seal(before.id), changed);
      }
      await audit.record(tx, {
        action: "expense.payout_account.changed",
        resourceType: "expense_payout_account",
        resourceId: accountId,
        changedFields: changed ? ["number"] : ["holder"],
      });
      // The first account tells too: someone else at the keyboard may have added it.
      if (changed) {
        await outbox.publish(tx, "expense_payout_account.changed", {
          clubId: context.clubId,
          personId: me,
        });
      }
      return this.accountView(tx, context.clubId, me);
    });
  }

  async deleteAccount(context: TenantContext): Promise<void> {
    const me = actorPersonId(context);
    await this.db.withTenant(context, async (tx) => {
      const id = await repo.deleteAccount(tx, me);
      if (!id) throw new DomainError("not_found");
      await audit.record(tx, {
        action: "expense.payout_account.deleted",
        resourceType: "expense_payout_account",
        resourceId: id,
      });
    });
  }

  /** The person's own account in full, for their "download my data" (the export job). */
  async ownAccountInTx(
    tx: Tx,
    personId: string,
  ): Promise<{ kind: PayoutAccountKind; number: string; holder: string; changedAt: Date } | null> {
    const row = (await repo.accountsOf(tx, [personId])).get(personId);
    return row ? { ...(await this.open(tx, row)), changedAt: row.changedAt } : null;
  }

  private async accountView(tx: Tx, clubId: string, personId: string): Promise<MyAccountView> {
    const { kinds } = await this.kindsOf(tx, clubId);
    const row = (await repo.accountsOf(tx, [personId])).get(personId);
    return {
      kinds,
      account: row
        ? {
            kind: row.kind,
            lastDigits: row.lastDigits,
            holder: await this.deps.encryption.decrypt(
              tx,
              row.holderSealed,
              accountAad(row.id, "holder"),
            ),
            changedAt: row.changedAt,
          }
        : null,
    };
  }

  private async open(
    tx: Tx,
    row: repo.PayoutAccountRow,
  ): Promise<{ kind: PayoutAccountKind; number: string; holder: string }> {
    const { encryption } = this.deps;
    return {
      kind: row.kind,
      number: await encryption.decrypt(tx, row.numberSealed, accountAad(row.id, "number")),
      holder: await encryption.decrypt(tx, row.holderSealed, accountAad(row.id, "holder")),
    };
  }

  private async kindsOf(
    tx: Tx,
    clubId: string,
  ): Promise<{ kinds: readonly PayoutAccountKind[]; rules: PayoutRules | null }> {
    const club = await this.deps.clubs.getClubInTx(tx, clubId);
    const rules = isSupportedCountry(club.country)
      ? (getCountryPack(club.country).payouts ?? null)
      : null;
    return { kinds: rules?.accountKinds ?? [], rules };
  }

  private async requireRelation(tx: Tx, clubId: string): Promise<void> {
    if (!(await claims.inMyClubs(tx, clubId))) throw new DomainError("not_found");
  }

  // --- One claim, outside a batch --------------------------------------------------------------

  /** Marks one approved claim paid by hand (the till, a transfer made earlier). */
  async payClaim(
    context: TenantContext,
    claimId: string,
    input: PayExpenseClaimInput,
  ): Promise<claims.ClaimRow> {
    const data = parseInput(PayExpenseClaimSchema, input);
    const me = actorPersonId(context);
    return this.db.withTenant(context, async (tx) => {
      const [claim] = await claims.claims(tx, [claimId], true);
      if (claim?.clubId !== context.clubId) throw new DomainError("not_found");
      if (claim.claimantPersonId === me) throw new DomainError("claim_own");
      if (claim.payoutBatchId) throw new DomainError("claim_in_batch");
      if (!payable(claim)) throw new DomainError("claim_not_payable");
      const club = await this.deps.clubs.getClubInTx(tx, context.clubId);
      this.checkPaidOn(data.paidOn, claim.decidedAt!, club.timeZone);
      await this.settle(tx, [claim], {
        paidOn: data.paidOn,
        by: me,
        note: data.note,
        from: data.from,
      });
      const voucherId = await this.post(tx, [claim], {
        source: "expense_claim_payment",
        sourceId: claim.id,
        date: data.paidOn,
        text: claimText(claim),
        from: data.from,
      });
      if (voucherId) await claims.setPaidVoucher(tx, claim.id, voucherId);
      return (await claims.claim(tx, claimId))!;
    });
  }

  // --- Batches ---------------------------------------------------------------------------------

  batches(
    context: TenantContext,
    page: { cursor?: string | undefined; limit: number },
  ): Promise<{ items: repo.BatchRow[]; nextCursor: string | null }> {
    return this.db.withTenant(context, async (tx) => {
      const rows = await repo.batchesPage(tx, page.cursor ?? null, page.limit + 1);
      const items = rows.slice(0, page.limit);
      return { items, nextCursor: rows.length > page.limit ? items.at(-1)!.id : null };
    });
  }

  batch(context: TenantContext, batchId: string): Promise<BatchView> {
    return this.db.withTenant(context, async (tx) => {
      const batch = await repo.batch(tx, batchId);
      if (!batch) throw new DomainError("not_found");
      return this.batchView(tx, batch);
    });
  }

  private async batchView(tx: Tx, batch: repo.BatchRow): Promise<BatchView> {
    const items = await repo.items(tx, batch.id);
    const open = batch.status === "draft" || batch.status === "sent";
    const accounts = open
      ? await repo.accountsOf(tx, [...new Set(items.map((i) => i.personId))])
      : new Map<string, repo.PayoutAccountRow>();
    const taxFree = await this.taxFreeRate(tx, batch.clubId);
    return {
      batch,
      items: items.map((i) => {
        const account = accounts.get(i.personId);
        const notes: PayoutNote[] = [];
        if (open && batch.method !== "swish") {
          if (!account && !i.fingerprint) notes.push("no_account");
          else if (
            account?.fingerprint !== i.fingerprint ||
            (account && account.changedAt > i.decidedAt)
          ) {
            notes.push("account_changed");
          }
        }
        if (i.kind === "mileage" && taxFree !== null && (i.rateMinor ?? 0) > taxFree) {
          notes.push("taxable");
        }
        return { ...i, notes };
      }),
    };
  }

  /**
   * A preview (nothing written) or, confirmed, the batch. Confirmed twice
   * with one key it is made once: the club's settings row is the lock.
   */
  async createBatch(context: TenantContext, input: PayoutBatchInput): Promise<PreviewView> {
    const data = parseInput(PayoutBatchInputSchema, input);
    const me = actorPersonId(context);
    const provider = data.method === "swish" ? await this.payoutPlugin(context) : null;
    return this.db.withTenant(context, async (tx) => {
      const club = await this.deps.clubs.getClubInTx(tx, context.clubId);
      const today = localDate(this.now(), club.timeZone);
      const payOn = data.payOn ?? today;
      if (data.confirm) {
        await claims.lockSettings(tx, context.clubId);
        const before = data.idempotencyKey ? await repo.batchByKey(tx, data.idempotencyKey) : null;
        if (before) return this.previewOf(tx, before);
      }
      if (payOn < today) throw new DomainError("payout_date_invalid");
      const wanted = data.claimIds ? [...new Set(data.claimIds)] : null;
      let rows = wanted
        ? await claims.claims(tx, wanted, data.confirm)
        : await claims.payable(tx, context.clubId, {
            currency: club.currency,
            groupId: data.groupId ?? null,
            kind: data.kind ?? null,
            decidedBefore: data.decidedBefore
              ? zonedMidnight(data.decidedBefore, club.timeZone)
              : null,
            limit: PAYOUT_BATCH_MAX_CLAIMS + 1,
          });
      const more = rows.length > PAYOUT_BATCH_MAX_CLAIMS;
      rows = rows.slice(0, PAYOUT_BATCH_MAX_CLAIMS);
      if (wanted) {
        if (rows.length !== wanted.length) throw new DomainError("not_found");
        if (rows.some((c) => c.payoutBatchId !== null)) throw new DomainError("claim_in_batch");
        if (rows.some((c) => !payable(c) || c.currency !== club.currency)) {
          throw new DomainError("claim_not_payable");
        }
      }
      const others = rows.filter((c) => c.claimantPersonId !== me);
      if (data.confirm && others.length !== rows.length) throw new DomainError("claim_own");
      const payments = await this.paymentsOf(tx, context.clubId, others, data.method);
      const view: PreviewView = {
        batch: null,
        method: data.method,
        payOn,
        currency: club.currency,
        payments,
        ownClaims: rows.length - others.length,
        more,
      };
      if (!data.confirm) return view;
      const has = (note: PayoutNote) => payments.some((p) => p.notes.includes(note));
      if (data.method === "bank_file" && has("no_account")) {
        throw new DomainError("payout_account_missing");
      }
      if (data.method === "swish" && (has("no_phone") || has("no_personal_id"))) {
        throw new DomainError("payout_identity_missing");
      }
      const id = uuidv7();
      await repo.insertBatch(tx, {
        id,
        number: await repo.takeNumber(tx),
        method: data.method,
        provider,
        payOn,
        currency: club.currency,
        totalMinor: payments.reduce((sum, p) => sum + p.amountMinor, 0),
        paymentCount: payments.length,
        idempotencyKey: data.idempotencyKey ?? null,
        by: me,
      });
      const accounts = await repo.accountsOf(
        tx,
        payments.map((p) => p.personId),
      );
      await repo.insertItems(
        tx,
        id,
        me,
        payments.flatMap((p) => {
          const payoutId = uuidv7();
          const account = data.method === "swish" ? undefined : accounts.get(p.personId);
          return p.claims.map((c) => ({
            id: uuidv7(),
            claimId: c.id,
            personId: p.personId,
            payoutId,
            amountMinor: c.amountMinor,
            lastDigits: account?.lastDigits ?? null,
            fingerprint: account?.fingerprint ?? null,
          }));
        }),
      );
      await claims.setBatch(
        tx,
        others.map((c) => c.id),
        id,
      );
      await audit.record(tx, {
        action: "expense.payout_batch.created",
        resourceType: "expense_payout_batch",
        resourceId: id,
        changedFields: ["method", "pay_on", "total_minor", "claims"],
      });
      return { ...view, batch: (await repo.batch(tx, id))! };
    });
  }

  /** The batch a repeated confirmation made before, as the confirmation showed it. */
  private async previewOf(tx: Tx, batch: repo.BatchRow): Promise<PreviewView> {
    const items = await repo.items(tx, batch.id);
    const rows = await claims.claims(
      tx,
      items.map((i) => i.claimId),
    );
    return {
      batch,
      method: batch.method,
      payOn: batch.payOn,
      currency: batch.currency,
      payments: await this.paymentsOf(tx, batch.clubId, rows, batch.method),
      ownClaims: 0,
      more: false,
    };
  }

  /** One payment per claimant, in the claims' order, with what to look at first. */
  private async paymentsOf(
    tx: Tx,
    clubId: string,
    rows: readonly claims.ClaimRow[],
    method: PayoutMethod,
  ): Promise<PreviewPayment[]> {
    const byPerson = new Map<string, claims.ClaimRow[]>();
    for (const c of rows) {
      byPerson.set(c.claimantPersonId, [...(byPerson.get(c.claimantPersonId) ?? []), c]);
    }
    const personIds = [...byPerson.keys()];
    const accounts = await repo.accountsOf(tx, personIds);
    const payees =
      method === "swish"
        ? await this.deps.people.payeesInTx(tx, personIds, { identityNumbers: false })
        : null;
    const taxFree = await this.taxFreeRate(tx, clubId);
    return [...byPerson].map(([personId, own]) => {
      const account = accounts.get(personId);
      const notes: PayoutNote[] = [];
      if (payees) {
        const payee = payees.get(personId);
        if (!payee?.phone || !swishPhone(payee.phone)) notes.push("no_phone");
        if (!payee?.hasIdentityNumber) notes.push("no_personal_id");
      } else if (!account) notes.push("no_account");
      else if (own.some((c) => account.changedAt > c.decidedAt!)) notes.push("account_changed");
      if (
        taxFree !== null &&
        own.some((c) => c.lines.some((l) => l.kind === "drive" && l.unitAmountMinor > taxFree))
      ) {
        notes.push("taxable");
      }
      return {
        personId,
        amountMinor: own.reduce((sum, c) => sum + c.amountMinor, 0),
        account: account ? { kind: account.kind, lastDigits: account.lastDigits } : null,
        notes,
        claims: own,
      };
    });
  }

  /** The pack's tax-free mileage rate (minor units per km), or null. */
  private async taxFreeRate(tx: Tx, clubId: string): Promise<number | null> {
    const club = await this.deps.clubs.getClubInTx(tx, clubId);
    const rate = isSupportedCountry(club.country)
      ? getCountryPack(club.country).mileageRate
      : undefined;
    return rate ? mileageRatePerKm(rate) : null;
  }

  // --- The file and the list -------------------------------------------------------------------

  /** The payment file (pain.001), written now; the batch becomes sent. */
  async file(context: TenantContext, batchId: string): Promise<{ name: string; xml: string }> {
    return this.db.withTenant(context, async (tx) => {
      const { batch, items } = await this.openBatch(tx, context, batchId, ["bank_file"]);
      const { rules } = await this.kindsOf(tx, context.clubId);
      if (!rules?.fileFormats.includes("pain.001.001.03")) {
        throw new DomainError("payout_method_unavailable");
      }
      const debtor = await this.deps.fees.payoutDebtorInTx(tx);
      if (!debtor.account) throw new DomainError("payout_debtor_missing");
      const payments = await this.openAccounts(tx, items, { required: true });
      const label = payoutBatchLabel(batch.number);
      const compact = (id: string) => id.replaceAll("-", "");
      const xml = writePain001(
        {
          // The same IDs and time in every download: the bank sees a file sent twice.
          messageId: compact(batch.id),
          batchId: label,
          createdAt: batch.createdAt,
          payOn: batch.payOn,
          currency: batch.currency,
          debtor: {
            name: debtor.name,
            organisationNumber: debtor.organisationNumber,
            account: debtor.account,
          },
          payments: payments.map((p) => ({
            endToEndId: compact(p.payoutId),
            amountMinor: p.amountMinor,
            creditorName: p.account!.holder,
            account: { kind: p.account!.kind, number: p.account!.number },
            text: remittance(label, p.claimIds),
          })),
        },
        rules,
      );
      await repo.markSent(tx, batch.id, createHash("sha256").update(xml).digest("hex"));
      if (batch.status === "draft") await this.auditBatch(tx, batch.id, "sent");
      await audit.record(tx, {
        action: "expense.payout_file.downloaded",
        resourceType: "expense_payout_batch",
        resourceId: batch.id,
      });
      return { name: `${label}.xml`, xml };
    });
  }

  /** The full accounts, for paying by hand; every view is audited. */
  async paymentList(context: TenantContext, batchId: string): Promise<PaymentListView> {
    return this.db.withTenant(context, async (tx) => {
      const { batch, items } = await this.openBatch(tx, context, batchId, ["manual", "bank_file"]);
      const payments = await this.openAccounts(tx, items, { required: false });
      if (batch.method === "manual" && batch.status === "draft") {
        await repo.markSent(tx, batch.id, null);
        await this.auditBatch(tx, batch.id, "sent");
      }
      await audit.record(tx, {
        action: "expense.payment_list.viewed",
        resourceType: "expense_payout_batch",
        resourceId: batch.id,
      });
      return { batch: (await repo.batch(tx, batch.id))!, payments };
    });
  }

  /** Locked, open, of a method, and without a claim of the caller's own. */
  private async openBatch(
    tx: Tx,
    context: TenantContext,
    batchId: string,
    methods: readonly PayoutMethod[],
  ): Promise<{ batch: repo.BatchRow; items: repo.ItemRow[] }> {
    const batch = await repo.batch(tx, batchId, true);
    if (!batch) throw new DomainError("not_found");
    if (!methods.includes(batch.method)) throw new DomainError("payout_method_unavailable");
    if (batch.status !== "draft" && batch.status !== "sent") {
      throw new DomainError("payout_batch_closed");
    }
    const items = await repo.items(tx, batch.id);
    const me = actorPersonId(context);
    if (items.some((i) => i.personId === me)) throw new DomainError("claim_own");
    return { batch, items };
  }

  /** One payment per claimant with the account opened; a changed account stops it. */
  private async openAccounts(
    tx: Tx,
    items: readonly repo.ItemRow[],
    options: { required: boolean },
  ): Promise<(PaymentListView["payments"][number] & { claimIds: string[] })[]> {
    const rows = await repo.accountsOf(tx, [...new Set(items.map((i) => i.personId))]);
    const payments = new Map<
      string,
      PaymentListView["payments"][number] & { claimIds: string[] }
    >();
    for (const item of items) {
      const before = payments.get(item.payoutId);
      if (before) {
        before.amountMinor += item.amountMinor;
        before.claimIds.push(item.claimId);
        continue;
      }
      const row = rows.get(item.personId);
      if (row && item.fingerprint && row.fingerprint !== item.fingerprint) {
        throw new DomainError("payout_account_changed");
      }
      if (!row && options.required) throw new DomainError("payout_account_missing");
      payments.set(item.payoutId, {
        payoutId: item.payoutId,
        personId: item.personId,
        amountMinor: item.amountMinor,
        account: row ? await this.open(tx, row) : null,
        claimIds: [item.claimId],
      });
    }
    return [...payments.values()];
  }

  // --- Paid, cancelled -------------------------------------------------------------------------

  /** The bank paid (or the payments were made by hand) on this date. */
  async markPaid(
    context: TenantContext,
    batchId: string,
    input: PayPayoutBatchInput,
  ): Promise<BatchView> {
    const data = parseInput(PayPayoutBatchSchema, input);
    const me = actorPersonId(context);
    return this.db.withTenant(context, async (tx) => {
      const { batch, items } = await this.openBatch(tx, context, batchId, ["bank_file", "manual"]);
      const club = await this.deps.clubs.getClubInTx(tx, context.clubId);
      const latest = items.reduce(
        (max, i) => (i.decidedAt > max ? i.decidedAt : max),
        items[0]!.decidedAt,
      );
      this.checkPaidOn(data.paidOn, latest, club.timeZone);
      const rows = await claims.claims(
        tx,
        items.map((i) => i.claimId),
        true,
      );
      await this.settle(tx, rows, { paidOn: data.paidOn, by: me, note: null, from: "bank" });
      await repo.settleItems(tx, batch.id, "paid");
      await this.complete(tx, batch, rows, data.paidOn);
      return this.batchView(tx, (await repo.batch(tx, batch.id))!);
    });
  }

  /** A draft, or a sent file or list the bank did not pay: its claims are free again. */
  async cancel(
    context: TenantContext,
    batchId: string,
    input: CancelPayoutBatchInput,
  ): Promise<BatchView> {
    const data = parseInput(CancelPayoutBatchSchema, input);
    return this.db.withTenant(context, async (tx) => {
      const batch = await repo.batch(tx, batchId, true);
      if (!batch) throw new DomainError("not_found");
      const open = batch.status === "draft" || batch.status === "sent";
      if (!open) throw new DomainError("payout_batch_closed");
      // Started payouts are the provider's to answer.
      if (batch.method === "swish" && batch.status === "sent") {
        throw new DomainError("payout_batch_started");
      }
      const items = await repo.items(tx, batch.id);
      await repo.settleItems(tx, batch.id, "cancelled");
      await claims.setBatch(
        tx,
        items.map((i) => i.claimId),
        null,
      );
      await repo.markBatchCancelled(tx, batch.id, data.reason ?? null);
      await this.auditBatch(tx, batch.id, "cancelled");
      return this.batchView(tx, (await repo.batch(tx, batch.id))!);
    });
  }

  private checkPaidOn(paidOn: string, decidedAt: Date, timeZone: string): void {
    if (paidOn > localDate(this.now(), timeZone) || paidOn < localDate(decidedAt, timeZone)) {
      throw new DomainError("payout_date_invalid");
    }
  }

  private auditBatch(tx: Tx, batchId: string, event: "sent" | "paid" | "cancelled"): Promise<void> {
    return audit.record(tx, {
      action: `expense.payout_batch.${event}`,
      resourceType: "expense_payout_batch",
      resourceId: batchId,
      changedFields: ["status"],
    });
  }

  /** The claims are paid: once each, the desks charged, the claimants told. */
  private async settle(
    tx: Tx,
    rows: readonly claims.ClaimRow[],
    paid: { paidOn: string; by: string | null; note: string | null; from: "bank" | "cash" },
  ): Promise<void> {
    const ids = rows.map((c) => c.id);
    // Locked by the caller: a claim paid meanwhile stops the whole transaction.
    if ((await claims.markPaid(tx, ids, paid)) !== ids.length) {
      throw new DomainError("claim_not_payable");
    }
    await audit.recordMany(
      tx,
      ids.map((id) => ({
        action: "expense.claim.paid" as const,
        resourceType: "expense_claim",
        resourceId: id,
        changedFields: ["status", "paid_on"],
      })),
    );
    const notCharged: string[] = [];
    for (const c of rows) {
      if (!c.chargeCashDesk || !c.groupId) continue;
      const charged = await this.deps.cashDesks.chargeClaimInTx(tx, {
        claimId: c.id,
        groupId: c.groupId,
        personId: c.claimantPersonId,
        currency: c.currency,
        date: paid.paidOn,
        by: paid.by,
        receiptStatus: c.receiptStatus,
        explanation: c.explanation,
        lines: c.lines,
        projectId: c.projectId,
      });
      if (!charged) notCharged.push(c.id);
    }
    // Whose record the money ended in (the budget's outcome reads it).
    await claims.setNotCharged(tx, notCharged);
    await outbox.publish(tx, "expense_claim.paid", { clubId: rows[0]!.clubId, claimIds: ids });
  }

  private async complete(
    tx: Tx,
    batch: repo.BatchRow,
    paid: readonly claims.ClaimRow[],
    paidOn: string,
  ): Promise<void> {
    const voucherId = await this.post(tx, paid, {
      source: "expense_payout_batch",
      sourceId: batch.id,
      date: paidOn,
      text: payoutBatchLabel(batch.number),
      from: "bank",
    });
    await repo.markBatchPaid(tx, batch.id, paidOn, voucherId);
    await this.auditBatch(tx, batch.id, "paid");
  }

  /**
   * The payment's voucher: what the club owed each claimant (or, for a
   * claim not posted at approval, its costs) against the bank or the till.
   */
  private async post(
    tx: Tx,
    rows: readonly claims.ClaimRow[],
    posting: ClaimsPosting,
  ): Promise<string | null> {
    const { accounting } = this.deps;
    const total = rows.reduce((sum, c) => sum + c.amountMinor, 0);
    const book = await accounting.bookOnInTx(tx, posting.date);
    if (!book || total === 0 || rows.some((c) => c.currency !== book.currency)) return null;
    try {
      return await savepoint(tx, async () =>
        accounting.postInTx(tx, await this.postingOf(tx, rows, posting)),
      );
    } catch (error) {
      if (!isDomainError(error)) throw error;
      this.deps.logger?.warn(
        { source: posting.source, sourceId: posting.sourceId, code: error.code },
        "claims' payment not posted",
      );
      return null;
    }
  }

  private async postingOf(
    tx: Tx,
    rows: readonly claims.ClaimRow[],
    posting: ClaimsPosting,
  ): Promise<PostingInput> {
    const { accounting, cashDesks, clubs } = this.deps;
    const total = rows.reduce((sum, c) => sum + c.amountMinor, 0);
    const unposted = rows.filter((c) => !c.voucherId);
    const country = (await clubs.getClubInTx(tx, rows[0]!.clubId)).country;
    const categories =
      unposted.length > 0 ? await cashDesks.categoriesInTx(tx) : new Map<string, never>();
    const centres = new Map<string, string | null>();
    // The claim's own cost centre, else its group's.
    const byGroup = unposted.filter((c) => c.costCentreId === null);
    for (const groupId of new Set(byGroup.flatMap((c) => c.groupId ?? []))) {
      centres.set(groupId, await accounting.costCentreForGroupInTx(tx, groupId));
    }
    const owed = new Map<string, number>();
    const costs: PostingLine[] = [];
    for (const c of rows) {
      if (c.voucherId) {
        owed.set(c.claimantPersonId, (owed.get(c.claimantPersonId) ?? 0) + c.amountMinor);
      } else {
        costs.push(
          ...costLines(
            c,
            categories,
            country,
            c.costCentreId ?? ((c.groupId && centres.get(c.groupId)) || null),
          ),
        );
      }
    }
    const claimants = new Set(rows.map((c) => c.claimantPersonId));
    return {
      source: posting.source,
      sourceId: posting.sourceId,
      seriesCode: CLAIM_SERIES,
      date: posting.date,
      text: posting.text,
      counterpartPersonId: claimants.size === 1 ? [...claimants][0]! : null,
      attachmentDocumentIds: unposted.flatMap((c) => c.receiptIds),
      lines: [
        // One line per claimant.
        ...[...owed.values()]
          .filter((amountMinor) => amountMinor !== 0)
          .map((amountMinor) => ({ role: "member_payables" as const, amountMinor })),
        ...mergeLines(costs),
        { role: posting.from, amountMinor: -total },
      ],
    };
  }

  // --- Booked afterwards (issue 69) -------------------------------------------------------------

  /** Paid claims, one by one or in a batch, that no fiscal year covered. */
  registerWithAccounting(): void {
    this.deps.accounting.registerUnbooked({
      sources: ["expense_claim_payment", "expense_payout_batch"],
      rows: (window) => unbooked.payments(window),
      book: (tx, item) => this.bookAfterwards(tx, item),
    });
  }

  private async bookAfterwards(tx: Tx, item: UnbookedItem): Promise<string | null> {
    let posting: ClaimsPosting;
    let rows: claims.ClaimRow[];
    if (item.source === "expense_payout_batch") {
      const batch = await repo.batch(tx, item.itemId, true);
      if (!batch?.paidOn || batch.voucherId) return null;
      rows = await claims.claims(tx, await unbooked.paidInBatch(tx, batch.id), true);
      posting = {
        source: "expense_payout_batch",
        sourceId: batch.id,
        date: batch.paidOn,
        text: payoutBatchLabel(batch.number),
        from: "bank",
      };
    } else {
      rows = await claims.claims(tx, [item.itemId], true);
      const from = await unbooked.paidFrom(tx, item.itemId);
      const [claim] = rows;
      if (!claim?.paidOn || claim.payoutBatchId || !from) return null;
      posting = {
        source: "expense_claim_payment",
        sourceId: claim.id,
        date: claim.paidOn,
        text: claimText(claim),
        from,
      };
    }
    if (rows.every((c) => c.amountMinor === 0)) return null;
    // Its costs are booked with the claim; only a claim never booked has them here.
    const missed = new Set(item.missedClaims);
    if (rows.some((c) => !c.voucherId && missed.has(c.id))) {
      throw new DomainError("unbooked_claim_first");
    }
    const voucherId = await this.deps.accounting.postInTx(
      tx,
      await this.postingOf(tx, rows, posting),
    );
    if (!voucherId) return null;
    if (item.source === "expense_payout_batch") {
      await unbooked.setBatchVoucher(tx, item.itemId, voucherId);
    } else {
      await claims.setPaidVoucher(tx, item.itemId, voucherId);
    }
    return voucherId;
  }

  // --- Payouts through a plugin ----------------------------------------------------------------

  /** The club's enabled payment plugin that pays people out. */
  private async payoutPlugin(context: TenantContext): Promise<string> {
    const ids = await this.deps.plugins.enabledPluginIds(context);
    const paying = ids.flatMap((id) => {
      const method = this.deps.registry.get(id)?.payouts?.method;
      return method ? [{ id, method }] : [];
    });
    // Swish itself before the fake provider (never bundled in production).
    const id = (paying.find((p) => p.method === "swish") ?? paying[0])?.id;
    if (!id) throw new DomainError("payout_method_unavailable");
    return id;
  }

  /** Starts a batch's payouts; one already started asks about those under way. */
  async startPayouts(context: TenantContext, batchId: string): Promise<BatchView> {
    await this.db.withTenant(context, async (tx) => {
      const { batch, items } = await this.openBatch(tx, context, batchId, ["swish"]);
      if (batch.status === "sent") return;
      const payees = await this.deps.people.payeesInTx(
        tx,
        items.map((i) => i.personId),
        { identityNumbers: false },
      );
      for (const payee of payees.values()) {
        if (!payee.phone || !swishPhone(payee.phone) || !payee.hasIdentityNumber) {
          throw new DomainError("payout_identity_missing");
        }
      }
      await repo.markSent(tx, batch.id, null);
      await this.auditBatch(tx, batch.id, "sent");
    });
    await this.advance(context, batchId);
    return this.batch(context, batchId);
  }

  /** The job (every minute): payouts under way, across clubs. */
  async refreshDue(): Promise<number> {
    const due = await this.db.withSystem("expenses:payouts", {}, (tx) =>
      repo.dueBatches(tx, this.now(), BATCHES_PER_RUN),
    );
    for (const b of due) {
      try {
        await this.advance({ system: "expenses:payouts", clubId: b.clubId }, b.id);
      } catch (error) {
        this.deps.logger?.warn(
          { batchId: b.id, clubId: b.clubId, code: errorCode(error) },
          "payouts not refreshed",
        );
      }
    }
    return due.length;
  }

  /**
   * Starts each payout that was never started and asks about the rest (or
   * only one), the provider's calls outside any transaction.
   */
  private async advance(caller: PluginCaller, batchId: string, only?: string): Promise<void> {
    const loaded = await this.inClub(caller, async (tx) => {
      const batch = await repo.batch(tx, batchId);
      if (batch?.status !== "sent" || !batch.provider) return null;
      const payouts = new Map<string, Payout>();
      for (const i of await repo.items(tx, batchId)) {
        if (i.status !== "pending" || (only && i.payoutId !== only)) continue;
        const before = payouts.get(i.payoutId);
        if (before) before.amountMinor += i.amountMinor;
        else {
          payouts.set(i.payoutId, {
            payoutId: i.payoutId,
            personId: i.personId,
            amountMinor: i.amountMinor,
            reference: i.providerReference,
            started: i.startedAt !== null || i.providerReference !== null,
          });
        }
      }
      return { batch, provider: batch.provider, payouts: [...payouts.values()] };
    });
    if (!loaded) return;
    const { batch, provider, payouts } = loaded;
    const queue = [...payouts];
    const worker = async () => {
      for (let p = queue.shift(); p; p = queue.shift()) {
        if (p.started) {
          const state = await this.ask(caller, provider, p);
          await this.inClub(caller, (tx) => this.applyPayout(tx, batchId, p, state));
        } else await this.start(caller, provider, batch, p);
      }
    };
    await Promise.all(Array.from({ length: PARALLEL }, worker));
    await this.inClub(caller, (tx) => this.finish(tx, batchId));
  }

  /**
   * Sends one payout to the provider, once ever: it is marked as started, and
   * that is committed, before the call. Whoever comes after (another worker,
   * the job after a crash) asks about it instead. It ends here only when the
   * provider refused it or when it certainly never left this server.
   */
  private async start(
    caller: PluginCaller,
    provider: string,
    batch: repo.BatchRow,
    payout: Payout,
  ): Promise<void> {
    // The payee is read for this call only: never stored, never logged.
    const payee = await this.inClub(caller, async (tx) => {
      const current = await repo.batch(tx, batch.id, true);
      if (current?.status !== "sent") return null;
      if (!(await repo.markStarted(tx, batch.id, payout.payoutId, this.now()))) return null;
      const found = (
        await this.deps.people.payeesInTx(tx, [payout.personId], { identityNumbers: true })
      ).get(payout.personId);
      const phone = found?.phone ? swishPhone(found.phone) : null;
      const personalIdentityNumber = found?.personalIdentityNumber ?? null;
      if (phone && personalIdentityNumber) return { phone, personalIdentityNumber };
      this.deps.logger?.warn({ payoutId: payout.payoutId }, "payout without the payee's details");
      await this.failPayout(tx, batch.id, payout.payoutId, PAYEE_MISSING);
      return null;
    });
    if (!payee) return;
    let state: PayoutState | null = null;
    let sent = false;
    try {
      const result = await this.deps.plugins.run(
        caller,
        provider,
        (p, ctx) =>
          p.payouts!.start(ctx, {
            payoutId: payout.payoutId,
            amountMinor: payout.amountMinor,
            currency: batch.currency,
            message: payoutBatchLabel(batch.number),
            payee,
          }),
        PayoutStateSchema,
      );
      state = result.ok ? result.value : null;
      sent = result.sent;
    } catch (error) {
      // A DomainError comes before the plugin is called (turned off meanwhile).
      if (!isDomainError(error)) throw error;
    }
    await this.inClub(caller, async (tx) => {
      if (state || sent) return this.applyPayout(tx, batch.id, payout, state);
      await repo.batch(tx, batch.id, true);
      return this.failPayout(tx, batch.id, payout.payoutId, PROVIDER_UNAVAILABLE);
    });
  }

  /**
   * What the provider says about a started payout, by the reference it was
   * sent with; null when it could not be asked. Also when the club has turned
   * the plugin off meanwhile.
   */
  private async ask(
    caller: PluginCaller,
    provider: string,
    payout: Payout,
  ): Promise<PayoutState | null> {
    try {
      const result = await this.deps.plugins.run(
        caller,
        provider,
        (p, ctx) => {
          const payouts = p.payouts!;
          return payouts.status(ctx, payout.reference ?? payouts.reference(payout.payoutId));
        },
        PayoutStateSchema,
        { evenIfDisabled: true },
      );
      return result.ok ? result.value : null;
    } catch (error) {
      if (!isDomainError(error)) throw error;
      return null;
    }
  }

  /**
   * One payout's answer, or that there was none (null). Paid and refused end
   * it, once. Anything else leaves it pending, and after a while the payers
   * are told; at once when another amount was paid than asked for.
   */
  private async applyPayout(
    tx: Tx,
    batchId: string,
    payout: Payout,
    state: PayoutState | null,
  ): Promise<void> {
    const batch = await repo.batch(tx, batchId, true);
    if (batch?.status !== "sent") return;
    const own = await this.pendingOf(tx, batchId, payout.payoutId);
    if (own.length === 0) return;
    if (state?.status === "failed") {
      await this.failPayout(
        tx,
        batchId,
        payout.payoutId,
        state.errorCode ?? "payout.refused",
        state.reference,
      );
      return;
    }
    if (state?.status === "paid" && state.paidAmountMinor === payout.amountMinor) {
      await this.payoutPaid(tx, batch, payout.payoutId, own, batch.createdByPersonId, state);
      return;
    }
    // "unknown" does not end it: it may be on its way, or belong to other settings.
    const known = state !== null && state.status !== "unknown";
    const mismatch = state?.status === "paid";
    if (mismatch) {
      this.deps.logger?.warn({ payoutId: payout.payoutId }, "payout of another amount");
    }
    await repo.updatePayout(tx, batchId, payout.payoutId, {
      status: "pending",
      reference: known ? state.reference : null,
      errorCode: mismatch ? AMOUNT_MISMATCH : known ? state.errorCode : NO_ANSWER,
      attentionAt: await this.attention(tx, batch, own[0]!, mismatch),
    });
  }

  private async pendingOf(tx: Tx, batchId: string, payoutId: string): Promise<repo.ItemRow[]> {
    return (await repo.items(tx, batchId)).filter(
      (i) => i.payoutId === payoutId && i.status === "pending",
    );
  }

  /** Tells the payers, once per payout, when it is time (or `now`): the column to set, if any. */
  private async attention(
    tx: Tx,
    batch: repo.BatchRow,
    item: repo.ItemRow,
    now: boolean,
  ): Promise<Date | null> {
    if (item.attentionAt) return null;
    const since = item.startedAt ?? batch.sentAt;
    const waited = since ? this.now().getTime() - since.getTime() : 0;
    if (!now && waited <= PAYMENT_ATTENTION_MINUTES * 60_000) return null;
    await audit.record(tx, {
      action: "expense.payout.needs_attention",
      resourceType: "expense_payout_batch",
      resourceId: batch.id,
      changedFields: ["payout"],
    });
    await outbox.publish(tx, "expense_payout.needs_attention", {
      clubId: batch.clubId,
      batchId: batch.id,
      payoutId: item.payoutId,
    });
    return this.now();
  }

  /** The payout's claims are paid (the batch is locked). */
  private async payoutPaid(
    tx: Tx,
    batch: repo.BatchRow,
    payoutId: string,
    own: readonly repo.ItemRow[],
    by: string | null,
    state: PayoutState | null,
  ): Promise<void> {
    await repo.updatePayout(tx, batch.id, payoutId, {
      status: "paid",
      reference: state?.reference ?? null,
      errorCode: null,
    });
    const club = await this.deps.clubs.getClubInTx(tx, batch.clubId);
    const rows = await claims.claims(
      tx,
      own.map((i) => i.claimId),
      true,
    );
    await this.settle(tx, rows, {
      paidOn: localDate(this.now(), club.timeZone),
      by,
      note: null,
      from: "bank",
    });
  }

  /** The payout will not be paid: its claims can be put in another batch (the batch is locked). */
  private async failPayout(
    tx: Tx,
    batchId: string,
    payoutId: string,
    errorCode: string,
    reference: string | null = null,
  ): Promise<void> {
    const own = await this.pendingOf(tx, batchId, payoutId);
    if (own.length === 0) return;
    await repo.updatePayout(tx, batchId, payoutId, { status: "failed", reference, errorCode });
    await claims.setBatch(
      tx,
      own.map((i) => i.claimId),
      null,
    );
  }

  /**
   * A payer says how a payout without an answer ended, after looking in the
   * club's Swish or bank account. The provider is asked once more first, and
   * its answer goes before theirs: one it says is under way cannot be called
   * unpaid, since the person could then be paid twice.
   */
  async settlePayout(
    context: TenantContext,
    batchId: string,
    payoutId: string,
    input: SettlePayoutInput,
  ): Promise<BatchView> {
    const data = parseInput(SettlePayoutSchema, input);
    const me = actorPersonId(context);
    await this.db.withTenant(context, async (tx) => {
      const items = await repo.items(tx, batchId);
      if (!items.some((i) => i.payoutId === payoutId)) throw new DomainError("not_found");
      if (items.some((i) => i.personId === me)) throw new DomainError("claim_own");
    });
    await this.advance(context, batchId, payoutId);
    return this.db.withTenant(context, async (tx) => {
      const batch = (await repo.batch(tx, batchId, true))!;
      const own = await this.pendingOf(tx, batchId, payoutId);
      const first = own[0];
      if (first) {
        if (!payoutNeedsAttention(first)) throw new DomainError("payment_answer_expected");
        const uncertain = first.errorCode === NO_ANSWER || first.errorCode === AMOUNT_MISMATCH;
        if (data.outcome === "not_paid" && !uncertain) throw new DomainError("payout_under_way");
        await audit.record(tx, {
          action: "expense.payout.settled",
          resourceType: "expense_payout_batch",
          resourceId: batchId,
          changedFields: ["payout"],
        });
        if (data.outcome === "paid") await this.payoutPaid(tx, batch, payoutId, own, me, null);
        else await this.failPayout(tx, batchId, payoutId, SETTLED_UNPAID);
        await this.finish(tx, batchId);
      }
      return this.batchView(tx, (await repo.batch(tx, batchId))!);
    });
  }

  /** Every payout answered: the batch is paid (its voucher), or cancelled when none was. */
  private async finish(tx: Tx, batchId: string): Promise<void> {
    const batch = await repo.batch(tx, batchId, true);
    if (batch?.status !== "sent") return;
    const items = await repo.items(tx, batchId);
    if (items.some((i) => i.status === "pending")) {
      const now = this.now();
      await repo.setNextCheck(tx, batchId, nextCheckAt(batch.sentAt ?? now, now));
      return;
    }
    const paid = items.filter((i) => i.status === "paid").map((i) => i.claimId);
    if (paid.length === 0) {
      await repo.markBatchCancelled(tx, batchId, null);
      await this.auditBatch(tx, batchId, "cancelled");
      return;
    }
    const club = await this.deps.clubs.getClubInTx(tx, batch.clubId);
    await this.complete(
      tx,
      batch,
      await claims.claims(tx, paid),
      localDate(this.now(), club.timeZone),
    );
  }

  private inClub<T>(caller: PluginCaller, work: (tx: Tx) => Promise<T>): Promise<T> {
    return "system" in caller
      ? this.db.withSystem(caller.system, { clubId: caller.clubId }, work)
      : this.db.withTenant(caller, work);
  }
}

const payable = (c: claims.ClaimRow): boolean =>
  (c.status === "approved" || c.status === "exported") && c.amountMinor > 0;

/** The text to the payee: the batch, and how many claims it pays (never a name). */
const remittance = (label: string, claimIds: readonly string[]): string =>
  [label, ...claimIds.map((id) => id.slice(-6).toUpperCase())].join(" ");
