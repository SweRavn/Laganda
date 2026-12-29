// SPDX-License-Identifier: AGPL-3.0-only
// "Kallelse för serien" (P2.10, ADR 0056 decisions 3 and 4, ADR 0101): the
// series' standing call-up (its players, then guests, found in the whole
// club), which every coming session starts from, and the grid of its next eight sessions, more on request. A
// cell is one tap: an exception for that session. A session whose call-up
// went out is changed on its own call-up page, where removing someone asks
// for the reason. Works without client JavaScript.
import { PersonName } from "@laganda/ui";
import { GoLink, LinkButton } from "@laganda/ui/links";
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
import { getCallablePeople, getSeries, getSeriesInvitees } from "../../../../../server/data.ts";

type Props = {
  params: Promise<{ seriesId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("seriesInvitees.title") };
}

export default async function SeriesInviteesPage({ params, searchParams }: Props) {
  const [{ seriesId }, query] = await Promise.all([params, searchParams]);
  const cursor = typeof query.after === "string" ? query.after : undefined;
  const q = typeof query.q === "string" ? query.q.trim().slice(0, 60) : "";
  const people = typeof query.people === "string" ? query.people : undefined;
  const [t, series, grid] = await Promise.all([
    getTranslations(),
    getSeries(seriesId),
    getSeriesInvitees(seriesId, cursor, people),
  ]);
  if (!grid) notFound();
  // Anybody in the club, as the leaders of the series' group may look for them.
  const listed = new Set(grid.people.map((p) => p.person.id));
  const group = series.groups[0];
  const found =
    q && group && series.canManage
      ? ((await getCallablePeople(group.id, q, []))?.items ?? []).filter(
          (o) => !listed.has(o.person.id),
        )
      : [];
  const protectedLabel = t("protected.tooltip");
  const editable = series.canManage;
  const players = grid.people.filter((p) => !p.guest);
  const guests = grid.people.filter((p) => p.guest);
  // A large section: a page of people at a time (P3.39 part B).
  const paged = people !== undefined || Boolean(grid.nextPersonCursor);
  const list = (members: typeof grid.people) => (
    <ul className="divide-y divide-border rounded-lg border border-border bg-raised">
      {members.map((p) => (
        <li key={p.person.id} className="px-3 py-2">
          <label className="flex flex-wrap items-center gap-2">
            <input
              type="checkbox"
              name="invite"
              value={p.person.id}
              defaultChecked={grid.inviteesOnly ? p.inSeries : !p.guest}
              disabled={!editable}
              className="h-5 w-5"
              data-testid={p.guest ? "series-invite-guest" : "series-invite"}
            />
            <PersonName person={p.person} protectedLabel={protectedLabel} />
          </label>
        </li>
      ))}
    </ul>
  );
  const anySent = grid.sessions.some((s) => s.callUpSentAt !== null);

  return (
    <div className="space-y-6">
      <PageHeading helpTopic="activities.callup">{t("seriesInvitees.title")}</PageHeading>
      {query.saved ? <Notice>{t("invitees.saved")}</Notice> : null}
      <FormError code={query.error} />

      <ActionForm action="set-series-invitees" className="space-y-4" testId="series-invitees-form">
        <input type="hidden" name="seriesId" value={series.id} />
        <p className="text-sm text-muted">{t("seriesInvitees.selectedHint")}</p>
        {paged ? (
          <>
            <input
              type="hidden"
              name="offered"
              value={grid.people.map((c) => c.person.id).join(",")}
            />
            <p className="text-sm text-muted">
              {t("sectionActivity.page", { count: grid.people.length })}
            </p>
          </>
        ) : null}
        {list(players)}
        {guests.length > 0 ? (
          <section aria-labelledby="series-guests" className="space-y-2">
            <h2 id="series-guests" className="text-lg font-semibold">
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
            picked={grid.followsGroups === false}
            disabled={!editable}
          />
        </fieldset>
        {editable && anySent ? (
          <label className="block space-y-1">
            <span className="font-medium">{t("invitees.reason")}</span>
            <span className="block text-sm text-muted">{t("seriesInvitees.reasonHint")}</span>
            <textarea
              name="revocationReason"
              maxLength={500}
              rows={2}
              className={inputClass}
              data-testid="series-invitees-reason"
            />
          </label>
        ) : null}
        {editable ? (
          <button type="submit" className={buttonClass} data-testid="series-invitees-save">
            {t("invitees.save")}
          </button>
        ) : null}
      </ActionForm>
      {paged ? (
        <p className="flex flex-wrap gap-3">
          {grid.nextPersonCursor ? (
            <LinkButton
              href={`/activity-series/${series.id}/invitees?people=${grid.nextPersonCursor}`}
              data-testid="invitees-next"
            >
              {t("sectionActivity.next")}
            </LinkButton>
          ) : null}
          {people ? (
            <LinkButton href={`/activity-series/${series.id}/invitees`}>
              {t("sectionActivity.first")}
            </LinkButton>
          ) : null}
        </p>
      ) : null}

      {editable ? (
        <section aria-labelledby="series-others" className="space-y-3">
          <h2 id="series-others" className="text-lg font-semibold">
            {t("invitees.others")}
          </h2>
          <form method="get" className="flex flex-wrap gap-2" data-testid="series-invitees-search">
            <input
              type="search"
              name="q"
              defaultValue={q}
              maxLength={60}
              placeholder={t("invitees.searchPlaceholder")}
              aria-label={t("invitees.searchPlaceholder")}
              className={`${inputClass} max-w-xs`}
              data-testid="series-invitees-q"
            />
            <button type="submit" className={secondaryButtonClass}>
              {t("invitees.search")}
            </button>
          </form>
          {q && found.length === 0 ? <p className="text-muted">{t("invitees.noneFound")}</p> : null}
          {found.length > 0 ? (
            <ul className="divide-y divide-border rounded-lg border border-border bg-raised">
              {found.map((o) => (
                <li
                  key={o.person.id}
                  className="flex flex-wrap items-center justify-between gap-2 px-3 py-2"
                  data-testid="series-invite-found"
                >
                  <span>
                    <PersonName person={o.person} protectedLabel={protectedLabel} />
                    <span className="block text-sm text-muted">
                      {o.groups.map((g) => g.name).join(", ")}
                    </span>
                  </span>
                  <ActionForm action="set-series-invitee">
                    <input type="hidden" name="seriesId" value={series.id} />
                    <input type="hidden" name="personId" value={o.person.id} />
                    <input type="hidden" name="calledUp" value="true" />
                    <button
                      type="submit"
                      className={secondaryButtonClass}
                      data-testid="series-invite-call"
                    >
                      {t("invitees.call")}
                    </button>
                  </ActionForm>
                </li>
              ))}
            </ul>
          ) : null}
        </section>
      ) : null}

      <section aria-labelledby="series-grid" className="space-y-2">
        <h2 id="series-grid" className="text-lg font-semibold">
          {t("seriesInvitees.grid")}
        </h2>
        <p className="text-sm text-muted">{t("seriesInvitees.gridHint")}</p>
        <div className="overflow-x-auto">
          <table className="text-sm" data-testid="series-grid">
            <thead>
              <tr>
                <th className="p-2 text-left">
                  <span className="sr-only">{t("seriesInvitees.person")}</span>
                </th>
                {grid.sessions.map((s) => (
                  <th key={s.activityId} className="p-2 text-left font-normal">
                    <GoLink href={`/activities/${s.activityId}/invitees`}>
                      <ClubTime
                        value={s.startsAt}
                        timeZone={series.timeZone}
                        dateStyle="medium"
                        timeStyle="short"
                      />
                    </GoLink>
                    {s.callUpSentAt ? (
                      <span className="block text-xs text-muted">{t("seriesInvitees.sent")}</span>
                    ) : s.callUpGoesOutAt ? (
                      <span className="block text-xs text-muted" data-testid="series-goes-out">
                        {t("invitees.goesOut")}{" "}
                        <ClubTime
                          value={s.callUpGoesOutAt}
                          timeZone={series.timeZone}
                          dateStyle="medium"
                          timeStyle="short"
                        />
                      </span>
                    ) : null}
                    {s.detached ? (
                      <span className="block text-xs text-muted">
                        {t("seriesInvitees.detached")}
                      </span>
                    ) : null}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {grid.people.map((p) => (
                <tr key={p.person.id} className="border-t border-border">
                  <th scope="row" className="p-2 text-left font-normal">
                    <PersonName person={p.person} protectedLabel={protectedLabel} />
                  </th>
                  {grid.sessions.map((s) => {
                    const cell = s.cells.find((c) => c.personId === p.person.id);
                    const on = cell?.calledUp ?? false;
                    const mark = on ? "✓" : "–";
                    const label = `${on ? t("seriesInvitees.on") : t("seriesInvitees.off")}${
                      cell?.override ? ` (${t("seriesInvitees.exception")})` : ""
                    }`;
                    return (
                      <td key={s.activityId} className="p-1 text-center">
                        {editable && !s.detached && !s.callUpSentAt && s.status === "scheduled" ? (
                          <ActionForm action="set-invitee">
                            <input type="hidden" name="activityId" value={s.activityId} />
                            <input type="hidden" name="personId" value={p.person.id} />
                            <input type="hidden" name="calledUp" value={on ? "false" : "true"} />
                            <button
                              type="submit"
                              aria-label={label}
                              title={label}
                              className={`h-8 w-8 rounded border ${
                                on ? "border-accent bg-accent/10" : "border-border"
                              } ${cell?.override ? "font-bold" : ""}`}
                              data-testid="series-cell"
                            >
                              {mark}
                            </button>
                          </ActionForm>
                        ) : (
                          <span aria-label={label} title={label}>
                            {mark}
                          </span>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {grid.nextCursor ? (
          <LinkButton
            href={`/activity-series/${series.id}/invitees?after=${grid.nextCursor}${people ? `&people=${people}` : ""}`}
          >
            {t("seriesInvitees.more")}
          </LinkButton>
        ) : null}
      </section>
    </div>
  );
}
