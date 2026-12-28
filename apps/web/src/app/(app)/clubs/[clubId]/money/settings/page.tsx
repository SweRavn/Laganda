// SPDX-License-Identifier: AGPL-3.0-only
// The settings of "Vart pengarna går" (D.2, ADR 0083): who sees the figures,
// how the shared costs are divided and the board's comment. For those who
// read the club's budget; those who manage it change them. A way of dividing
// is looked at first (a link: `?sharing=`), with the picture beside it, and
// used with one tap; nothing is saved by looking.
import {
  MONEY_FLOW_AUDIENCES,
  MONEY_FLOW_SHARINGS,
  type MoneyFlowSettings,
  type MoneyFlowSharing,
} from "@laganda/shared";
import { BackLink, Choices } from "@laganda/ui/links";
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";

import {
  ActionForm,
  buttonClass,
  inputClass,
  secondaryButtonClass,
} from "../../../../../../components/action-form.tsx";
import { budgetAccess } from "../../../../../../components/budgets.tsx";
import { FormError, Notice } from "../../../../../../components/form-error.tsx";
import { AboutFigures, MoneyPicture } from "../../../../../../components/money-flow.tsx";
import { PageHeading } from "../../../../../../components/page-heading.tsx";
import { TapChoice } from "../../../../../../components/tap-choice.tsx";
import { getMoneyFlowPreview, getMoneyFlowSettings } from "../../../../../../server/data.ts";
import { typedShares } from "../../../../../../server/money-flow-actions.ts";

type Query = Record<string, string | string[] | undefined>;
type Props = { params: Promise<{ clubId: string }>; searchParams: Promise<Query> };

export async function generateMetadata() {
  return { title: (await getTranslations())("moneyFlow.settings.title") };
}

const one = (value: string | string[] | undefined) => (typeof value === "string" ? value : null);

export default async function MoneySettingsPage({ params, searchParams }: Props) {
  const [{ clubId }, query, t] = await Promise.all([
    params,
    searchParams,
    getTranslations("moneyFlow"),
  ]);
  const access = await budgetAccess(clubId);
  if (!access.read) forbidden();
  const settings = await getMoneyFlowSettings(clubId);
  const path = `/clubs/${clubId}/money/settings`;
  const heading = (
    <div className="space-y-1">
      <BackLink href={`/clubs/${clubId}/money`}>{t("title")}</BackLink>
      <PageHeading helpTopic="money.settings">{t("settings.title")}</PageHeading>
    </div>
  );
  if (!settings) {
    return (
      <div className="space-y-4" data-testid="money-settings-page">
        {heading}
        <p className="text-muted">{t("unavailable")}</p>
      </div>
    );
  }
  return (
    <div className="space-y-8" data-testid="money-settings-page">
      {heading}
      <FormError code={query.error} />
      {query.saved ? <Notice>{t("settings.saved")}</Notice> : null}

      <section className="space-y-3" aria-labelledby="money-audience">
        <h2 id="money-audience" className="text-lg font-semibold">
          {t("settings.audience")}
        </h2>
        {access.manage ? (
          <ActionForm action="money-flow-audience" className="flex flex-wrap gap-2" back={path}>
            <input type="hidden" name="clubId" value={clubId} />
            {MONEY_FLOW_AUDIENCES.map((a) => (
              <TapChoice
                key={a}
                name="audience"
                value={a}
                chosen={settings.audience === a}
                testId={`money-audience-${a}`}
              >
                {t(`settings.audiences.${a}`)}
              </TapChoice>
            ))}
          </ActionForm>
        ) : (
          <p>{t(`settings.audiences.${settings.audience}`)}</p>
        )}
        <div className="max-w-prose space-y-1 text-sm">
          <p className="text-muted">{t("settings.audienceHelp")}</p>
          <p className="border-l-2 border-border pl-3" data-testid="money-members-sentence">
            {t("limited")}
          </p>
        </div>
      </section>

      <section className="space-y-3" aria-labelledby="money-comment-heading">
        <h2 id="money-comment-heading" className="text-lg font-semibold">
          <label htmlFor="money-comment-text">{t("settings.comment")}</label>
        </h2>
        <p className="max-w-prose text-sm text-muted">{t("settings.commentHelp")}</p>
        {access.manage ? (
          <ActionForm
            action="money-flow-comment-save"
            className="max-w-prose space-y-3"
            back={path}
          >
            <input type="hidden" name="clubId" value={clubId} />
            <textarea
              id="money-comment-text"
              name="comment"
              rows={4}
              maxLength={2000}
              defaultValue={settings.comment ?? ""}
              className={inputClass}
              data-testid="money-comment-text"
            />
            <button type="submit" className={buttonClass} data-testid="money-comment-save">
              {t("settings.save")}
            </button>
          </ActionForm>
        ) : (
          <p className="max-w-prose whitespace-pre-line">{settings.comment}</p>
        )}
      </section>

      {access.manage ? (
        <Sharing clubId={clubId} path={path} settings={settings} query={query} />
      ) : (
        <section className="space-y-2" aria-labelledby="money-sharing-heading">
          <h2 id="money-sharing-heading" className="text-lg font-semibold">
            {t("settings.sharing")}
          </h2>
          <p>{t(`settings.sharings.${settings.sharing}`)}</p>
        </section>
      )}
    </div>
  );
}

async function Sharing({
  clubId,
  path,
  settings,
  query,
}: {
  clubId: string;
  path: string;
  settings: MoneyFlowSettings;
  query: Query;
}) {
  const t = await getTranslations("moneyFlow");
  const sharing: MoneyFlowSharing =
    MONEY_FLOW_SHARINGS.find((s) => s === one(query.sharing)) ?? settings.sharing;
  // As typed in the form below, or as they are saved.
  const typed = typedShares(Object.entries(query).map(([k, v]) => [k, one(v) ?? ""]));
  const shares = new Map(
    typed ?? settings.groups.flatMap((g) => (g.share ? [[g.id, g.share] as const] : [])),
  );
  const saved =
    sharing === settings.sharing &&
    (sharing !== "shares" || settings.groups.every((g) => (shares.get(g.id) ?? null) === g.share));
  const flow = await getMoneyFlowPreview(clubId, {
    sharing,
    shares: sharing === "shares" ? [...shares] : null,
  });
  return (
    <section className="space-y-4" aria-labelledby="money-sharing-heading">
      <div className="space-y-1">
        <h2 id="money-sharing-heading" className="text-lg font-semibold">
          {t("settings.sharing")}
        </h2>
        <p className="max-w-prose text-sm text-muted">{t("settings.sharingHelp")}</p>
      </div>
      <Choices aria-label={t("settings.sharing")} data-testid="money-sharings">
        {MONEY_FLOW_SHARINGS.map((s) => (
          <a
            key={s}
            href={`${path}?sharing=${s}#money-sharing-heading`}
            aria-current={s === sharing ? "page" : undefined}
            data-testid={`money-sharing-${s}`}
          >
            {t(`settings.sharings.${s}`)}
          </a>
        ))}
      </Choices>
      {sharing === "shares" ? (
        <form method="get" className="max-w-md space-y-3" data-testid="money-shares">
          <input type="hidden" name="sharing" value="shares" />
          <p className="text-sm text-muted">{t("settings.sharesHelp")}</p>
          {settings.groups.map((g) => (
            <label key={g.id} className="flex items-center justify-between gap-3">
              <span className="min-w-0 break-words">{g.name}</span>
              <input
                type="number"
                name={`share.${g.id}`}
                min={1}
                max={1000}
                step={1}
                inputMode="numeric"
                defaultValue={shares.get(g.id) ?? ""}
                className={`${inputClass} max-w-24 shrink-0 text-right`}
              />
            </label>
          ))}
          <button type="submit" className={secondaryButtonClass} data-testid="money-shares-try">
            {t("settings.try")}
          </button>
        </form>
      ) : null}
      {saved ? (
        <p className="text-sm text-muted" data-testid="money-sharing-now">
          {t("settings.inUse")}
        </p>
      ) : sharing === "shares" && shares.size === 0 ? null : (
        <ActionForm
          action="money-flow-sharing"
          className="flex flex-wrap items-center gap-3"
          back={path}
        >
          <input type="hidden" name="clubId" value={clubId} />
          <input type="hidden" name="sharing" value={sharing} />
          {sharing === "shares"
            ? [...shares].map(([id, share]) => (
                <input key={id} type="hidden" name={`share.${id}`} value={share} />
              ))
            : null}
          <button type="submit" className={buttonClass} data-testid="money-sharing-use">
            {t("settings.use")}
          </button>
          <p className="text-sm text-muted">{t("settings.trying")}</p>
        </ActionForm>
      )}
      {flow ? (
        <div className="space-y-6">
          <MoneyPicture flow={flow} />
          {sharing === "shares" && shares.size === 0 ? null : <AboutFigures flow={flow} />}
        </div>
      ) : null}
    </section>
  );
}
