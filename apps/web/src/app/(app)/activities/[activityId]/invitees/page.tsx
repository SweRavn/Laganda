// SPDX-License-Identifier: AGPL-3.0-only
// A call-up (#19, ADR 0036, ADR 0056 as amended for P2.10, ADR 0101): the
// group's players, then guests (its own, and those called up from elsewhere)
// under their own heading, whether those who join later are called up too,
// and a search of the club's active members to call up more. It says when
// the call-up goes out; until then changes are silent; after it, removing someone is a revocation
// with a reason the person and their guardians see. Those who plan the
// activity change it; the other leaders see it. Works without client
// JavaScript.
import { isUuid } from "@laganda/shared";
import { PersonName } from "@laganda/ui";
import { BackLink, LinkButton, TextLink } from "@laganda/ui/links";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import {
  ActionForm,
  buttonClass,
  inputClass,
  secondaryButtonClass,
} from "../../../../../components/action-form.tsx";
import { CallUpModeChoice } from "../../../../../components/call-up-list.tsx";
import { ClubTime } from "../../../../../components/club-time.tsx";
import { FormError, Notice } from "../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { getActivity, getInvitees } from "../../../../../server/data.ts";

type Candidate = NonNullable<Awaited<ReturnType<typeof getInvitees>>>["candidates"][number];

type Props = {
  params: Promise<{ activityId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("invitees.title") };
}

export default async function InviteesPage({ params, searchParams }: Props) {
  const [{ activityId }, query] = await Promise.all([params, searchParams]);
  const q = typeof query.q === "string" ? query.q.trim().slice(0, 60) : "";
  const after = typeof query.after === "string" && isUuid(query.after) ? query.after : undefined;
  const [t, activity, invitees] = await Promise.all([
    getTranslations(),
    getActivity(activityId),
    getInvitees(activityId, q || undefined, after),
  ]);
  if (!invitees) notFound();
  const open =
    activity.status === "scheduled" &&
    Date.parse(activity.startsAt) > Date.now() &&
    invitees.editable !== false;
  const editable = activity.canManage && open;
  const protectedLabel = t("protected.tooltip");
  const announced = invitees.announced === true;
  // A guest is on only when called up; without a call-up the players are.
  const isOn = (c: Candidate) => (invitees.inviteesOnly ? c.invited : c.guest !== true);
  const players = invitees.candidates.filter((c) => c.guest !== true);
  const guests = invitees.candidates.filter((c) => c.guest === true);
  // A large section: a page of people at a time (P3.39 part B).
  const paged = after !== undefined || Boolean(invitees.nextCursor);
  const list = (people: readonly Candidate[]) => (
    <ul className="divide-y divide-border rounded-lg border border-border bg-raised">
      {people.map((c) => (
        <li key={c.person.id} className="px-3 py-2">
          <label className="flex flex-wrap items-center gap-2">
            <input
              type="checkbox"
              name="invite"
              value={c.person.id}
              defaultChecked={isOn(c)}
              disabled={!editable}
              className="h-5 w-5"
              data-testid="invite"
            />
            <PersonName person={c.person} protectedLabel={protectedLabel} />
            {c.guest ? (
              <span className="text-sm text-muted" data-testid="invitee-guest">
                {c.groups && c.groups.length > 0
                  ? c.groups.map((g) => g.name).join(", ")
                  : t("invitees.guest")}
              </span>
            ) : null}
          </label>
        </li>
      ))}
    </ul>
  );
  const names = new Map(invitees.candidates.map((c) => [c.person.id, c.person]));

  return (
    <div className="space-y-6">
      <p className="text-sm text-muted">
        <BackLink href={`/activities/${activity.id}`}>{activity.title}</BackLink>
        {" · "}
        <ClubTime
          value={activity.startsAt}
          timeZone={activity.timeZone}
          dateStyle="full"
          timeStyle="short"
        />
      </p>
      <PageHeading helpTopic="activities.callup">{t("invitees.title")}</PageHeading>
      {query.saved ? <Notice>{t("invitees.saved")}</Notice> : null}
      <FormError code={query.error} />
      <p className="text-sm" data-testid="invitees-sent">
        {invitees.callUpSentAt ? (
          <>
            {t("invitees.sentAt")}{" "}
            <ClubTime
              value={invitees.callUpSentAt}
              timeZone={activity.timeZone}
              dateStyle="medium"
              timeStyle="short"
            />
            {announced ? ` ${t("invitees.sentHint")}` : ` ${t("invitees.graceHint")}`}
          </>
        ) : (
          <>
            {invitees.callUpGoesOutAt ? (
              <>
                {t("invitees.goesOut")}{" "}
                <ClubTime
                  value={invitees.callUpGoesOutAt}
                  timeZone={activity.timeZone}
                  dateStyle="full"
                  timeStyle="short"
                />
                {". "}
              </>
            ) : null}
            {t("invitees.notSent")}{" "}
            {editable ? (
              <TextLink
                href={`/activities/${activity.id}?edit=1&more=1`}
                data-testid="invitees-change-when"
              >
                {t("invitees.changeWhen")}
              </TextLink>
            ) : null}
          </>
        )}
      </p>
      {invitees.seriesId ? (
        <p className="text-sm text-muted">
          {t("invitees.followsSeries")}{" "}
          <LinkButton href={`/activity-series/${invitees.seriesId}/invitees`}>
            {t("invitees.seriesLink")}
          </LinkButton>
        </p>
      ) : null}
      {invitees.inviteesOnly ? (
        <p data-testid="invitees-count">{t("invitees.count", { count: invitees.invitedCount })}</p>
      ) : null}
      {!activity.canManage ? <p className="text-sm text-muted">{t("invitees.readOnly")}</p> : null}
      {activity.canManage && !open ? <p>{t("invitees.closed")}</p> : null}

      <ActionForm action="set-invitees" className="space-y-6" testId="invitees-form">
        <input type="hidden" name="activityId" value={activity.id} />
        {paged ? (
          <>
            <input
              type="hidden"
              name="offered"
              value={invitees.candidates.map((c) => c.person.id).join(",")}
            />
            <p className="text-sm text-muted">
              {t("sectionActivity.page", { count: invitees.candidates.length })}
            </p>
          </>
        ) : null}
        <section aria-labelledby="invitees-players" className="space-y-2">
          <h2 id="invitees-players" className="text-lg font-semibold">
            {t("invitees.players")}
          </h2>
          {players.length === 0 ? (
            <p className="text-muted">{t("invitees.noCandidates")}</p>
          ) : (
            list(players)
          )}
        </section>
        {guests.length > 0 ? (
          <section aria-labelledby="invitees-guests" className="space-y-2">
            <h2 id="invitees-guests" className="text-lg font-semibold">
              {t("callUp.guests")}
            </h2>
            <p className="text-sm text-muted">{t("callUp.guestsHint")}</p>
            {list(guests)}
          </section>
        ) : null}
        <fieldset className="space-y-2">
          <legend className="font-medium">{t("callUp.later")}</legend>
          <CallUpModeChoice
            name="callUpMode"
            picked={invitees.followsGroups === false}
            disabled={!editable}
          />
        </fieldset>
        {editable && announced ? (
          <label className="block space-y-1">
            <span className="font-medium">{t("invitees.reason")}</span>
            <span className="block text-sm text-muted">{t("invitees.reasonHint")}</span>
            <textarea
              name="revocationReason"
              maxLength={500}
              rows={2}
              className={inputClass}
              data-testid="invitees-reason"
            />
          </label>
        ) : null}
        {editable ? (
          <button type="submit" className={buttonClass} data-testid="invitees-save">
            {t("invitees.save")}
          </button>
        ) : null}
      </ActionForm>
      {paged ? (
        <p className="flex flex-wrap gap-3">
          {invitees.nextCursor ? (
            <LinkButton
              href={`/activities/${activity.id}/invitees?after=${invitees.nextCursor}`}
              data-testid="invitees-next"
            >
              {t("sectionActivity.next")}
            </LinkButton>
          ) : null}
          {after ? (
            <LinkButton href={`/activities/${activity.id}/invitees`}>
              {t("sectionActivity.first")}
            </LinkButton>
          ) : null}
        </p>
      ) : null}

      {editable ? (
        <section aria-labelledby="invitees-others" className="space-y-3">
          <h2 id="invitees-others" className="text-lg font-semibold">
            {t("invitees.others")}
          </h2>
          <form method="get" className="flex flex-wrap gap-2" data-testid="invitees-search">
            <input
              type="search"
              name="q"
              defaultValue={q}
              minLength={1}
              maxLength={60}
              placeholder={t("invitees.searchPlaceholder")}
              aria-label={t("invitees.searchPlaceholder")}
              className={`${inputClass} max-w-xs`}
              data-testid="invitees-q"
            />
            <button type="submit" className={secondaryButtonClass}>
              {t("invitees.search")}
            </button>
          </form>
          {q && (invitees.others ?? []).length === 0 ? (
            <p className="text-muted">{t("invitees.noneFound")}</p>
          ) : null}
          <ul className="divide-y divide-border rounded-lg border border-border bg-raised">
            {(invitees.others ?? []).map((o) => (
              <li
                key={o.person.id}
                className="flex flex-wrap items-center justify-between gap-2 px-3 py-2"
                data-testid="invitees-other"
              >
                <span>
                  <PersonName person={o.person} protectedLabel={protectedLabel} />
                  <span className="block text-sm text-muted">
                    {o.groups.map((g) => g.name).join(", ")}
                  </span>
                </span>
                <ActionForm action="set-invitee">
                  <input type="hidden" name="activityId" value={activity.id} />
                  <input type="hidden" name="personId" value={o.person.id} />
                  <input type="hidden" name="calledUp" value="true" />
                  <button
                    type="submit"
                    className={secondaryButtonClass}
                    data-testid="invitees-call"
                  >
                    {t("invitees.call")}
                  </button>
                </ActionForm>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {(invitees.revocations ?? []).length > 0 ? (
        <section aria-labelledby="invitees-revoked" className="space-y-2">
          <h2 id="invitees-revoked" className="text-lg font-semibold">
            {t("invitees.revoked")}
          </h2>
          <ul className="space-y-2" data-testid="invitees-revocations">
            {(invitees.revocations ?? []).map((r) => {
              const person = r.person ?? names.get(r.personId);
              return (
                <li key={r.personId} className="rounded-lg border border-border p-3 text-sm">
                  {person ? <PersonName person={person} protectedLabel={protectedLabel} /> : null}
                  <p>“{r.reason}”</p>
                  <p className="text-muted">
                    {r.revokedBy ? (
                      <>
                        <PersonName person={r.revokedBy} protectedLabel={protectedLabel} />
                        {" · "}
                      </>
                    ) : null}
                    <ClubTime
                      value={r.revokedAt}
                      timeZone={activity.timeZone}
                      dateStyle="medium"
                      timeStyle="short"
                    />
                  </p>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
