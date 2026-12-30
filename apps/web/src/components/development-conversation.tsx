// SPDX-License-Identifier: AGPL-3.0-only
// The conversation in a plan for one person's development (P3.41 part B,
// ADR 0103 decision 7): a message with what its writer may do with it, and
// the form for a new one. Rendered on the server; works without JavaScript.
import { enumKey } from "@laganda/i18n";
import {
  CHAT_REPORT_NOTE_MAX_LENGTH,
  CHAT_REPORT_REASONS,
  DEVELOPMENT_PLAN_LIMITS,
  type DevelopmentConversation,
  type DevelopmentMessage,
  type DevelopmentPlan,
} from "@laganda/shared";
import { formatDateTime, PersonName } from "@laganda/ui";
import { foldClass, openerClass } from "@laganda/ui/links";

import { ActionForm, buttonClass, inputClass, secondaryButtonClass } from "./action-form.tsx";
import { cardClass, developmentLabels, planHref, unnamed } from "./development.tsx";

export const conversationHref = (planId: string) => `${planHref(planId)}/conversation`;

/** Why nobody writes there; one this version does not know is a closed plan. */
export async function ConversationClosed({ closed }: Pick<DevelopmentConversation, "closed">) {
  const { t } = await developmentLabels();
  if (closed === null) return null;
  const why = (["waiting", "no_guardian", "no_team", "chat"] as const).find((c) => c === closed);
  return (
    <p className={cardClass} data-testid="conversation-closed">
      {t(`developmentConversation.closed.${why ?? "closed"}`)}
    </p>
  );
}

export async function WriteMessage({ plan }: { plan: DevelopmentPlan }) {
  const { t } = await developmentLabels();
  const goals = plan.goals.filter((g) => g.status === "active");
  return (
    <ActionForm
      action="development-message-add"
      className="max-w-prose space-y-4"
      guard
      testId="message-form"
    >
      <input type="hidden" name="planId" value={plan.id} />
      <label className="block space-y-1">
        <span className="block text-sm font-medium">{t("chat.placeholder")}</span>
        <textarea
          name="text"
          rows={3}
          required
          maxLength={DEVELOPMENT_PLAN_LIMITS.message}
          className={inputClass}
          data-testid="message-text"
        />
      </label>
      {goals.length > 0 ? (
        <label className="block space-y-1">
          <span className="block text-sm font-medium">{t("developmentConversation.goal")}</span>
          <select name="goalId" className={inputClass} data-testid="message-goal">
            <option value="">{t("developmentConversation.noGoal")}</option>
            {goals.map((g) => (
              <option key={g.id} value={g.id}>
                {g.text}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <button type="submit" className={buttonClass} data-testid="message-send">
        {t("chat.send")}
      </button>
    </ActionForm>
  );
}

export async function MessageRow({
  plan,
  message: m,
  canWrite,
}: {
  plan: DevelopmentPlan;
  message: DevelopmentMessage;
  canWrite: boolean;
}) {
  const labels = await developmentLabels();
  const { t, locale, timeZone } = labels;
  const at = (value: string) =>
    formatDateTime(value, { locale, timeZone, dateStyle: "medium", timeStyle: "short" });
  const goal = plan.goals.find((g) => g.id === m.goalId);
  const ids = (
    <>
      <input type="hidden" name="planId" value={plan.id} />
      <input type="hidden" name="messageId" value={m.id} />
    </>
  );
  return (
    <li className={cardClass} data-testid="message">
      <div className="text-sm">
        <p>
          {m.mine ? (
            <span className="font-medium">{t("developmentPlans.followups.you")}</span>
          ) : m.author ? (
            <PersonName person={m.author} protectedLabel={t("protected.tooltip")} />
          ) : (
            <span className="font-medium">{unnamed(labels, m.writtenAs)}</span>
          )}
          <span className="text-muted">
            {` · ${at(m.createdAt)}${m.editedAt && !m.hidden ? ` · ${t("chat.edited")}` : ""}`}
          </span>
        </p>
        {goal ? (
          <p className="break-words text-muted">
            {t("developmentPlans.followups.about", { goal: goal.text })}
          </p>
        ) : null}
      </div>
      {m.hidden ? (
        <p className="text-muted">
          {t(m.hidden === "sender" ? "chat.hiddenBySender" : "chat.hiddenByModerator")}
        </p>
      ) : (
        <p className="max-w-prose whitespace-pre-wrap break-words">{m.text}</p>
      )}
      {m.earlier.length > 0 ? (
        <details>
          <summary className={foldClass} data-testid="message-earlier">
            {t("chat.versions")}
          </summary>
          <ul className="mt-2 space-y-2 text-sm">
            {m.earlier.map((v) => (
              <li key={v.writtenAt}>
                <p className="text-muted">{at(v.writtenAt)}</p>
                <p className="max-w-prose whitespace-pre-wrap break-words">{v.text}</p>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      {m.mine && !m.hidden ? (
        <div className="flex flex-wrap items-start gap-3">
          {canWrite ? (
            <details>
              <summary className={foldClass} data-testid="message-change-open">
                {t("chat.edit")}
              </summary>
              <ActionForm
                action="development-message-update"
                className="mt-2 max-w-prose space-y-3"
                guard
              >
                {ids}
                <textarea
                  name="text"
                  rows={3}
                  required
                  maxLength={DEVELOPMENT_PLAN_LIMITS.message}
                  defaultValue={m.text}
                  aria-label={t("chat.edit")}
                  className={inputClass}
                  data-testid="message-change-text"
                />
                <p className="text-sm text-muted">{t("developmentConversation.changeText")}</p>
                <button type="submit" className={buttonClass} data-testid="message-change">
                  {t("chat.save")}
                </button>
              </ActionForm>
            </details>
          ) : null}
          <details>
            <summary className={foldClass} data-testid="message-remove-open">
              {t("chat.delete")}
            </summary>
            <ActionForm action="development-message-remove" className="mt-2 max-w-prose space-y-2">
              {ids}
              <p className="text-sm">{t("developmentConversation.removeText")}</p>
              <button type="submit" className={secondaryButtonClass} data-testid="message-remove">
                {t("developmentConversation.removeConfirm")}
              </button>
            </ActionForm>
          </details>
        </div>
      ) : null}
      {m.mine ? null : (
        <details>
          <summary className={openerClass} data-testid="message-report-open">
            {t("chat.report")}
          </summary>
          <ActionForm
            action="development-message-report"
            className="mt-2 max-w-prose space-y-3"
            guard
          >
            {ids}
            <p className="text-sm">{t("developmentConversation.reportText")}</p>
            <label className="block space-y-1">
              <span className="block text-sm font-medium">{t("chat.reportTitle")}</span>
              <select name="reason" className={inputClass} data-testid="message-report-reason">
                {CHAT_REPORT_REASONS.map((r) => (
                  <option key={r} value={r}>
                    {t(enumKey("chat.reportReasons", r))}
                  </option>
                ))}
              </select>
            </label>
            <label className="block space-y-1">
              <span className="block text-sm font-medium">{t("chat.reportNote")}</span>
              <textarea
                name="note"
                rows={2}
                maxLength={CHAT_REPORT_NOTE_MAX_LENGTH}
                className={inputClass}
              />
            </label>
            <button type="submit" className={secondaryButtonClass} data-testid="message-report">
              {t("chat.reportSend")}
            </button>
          </ActionForm>
        </details>
      )}
    </li>
  );
}
