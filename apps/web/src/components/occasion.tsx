// SPDX-License-Identifier: AGPL-3.0-only
// A group for one occasion (P3.39 part C, ADR 0101): what its pages and those
// of a team in it have in common. The server says who may do what.
import {
  GROUP_KINDS_NOT_IN_OCCASIONS,
  type GroupDetail,
  type GroupResponse,
  type Occasion,
} from "@laganda/shared";
import { formatDateTime, RoleBadge } from "@laganda/ui";
import { LinkButton, LinkRows, openerClass } from "@laganda/ui/links";
import { getLocale, getTranslations } from "next-intl/server";
import type { ReactNode } from "react";

import { getClubGroups, getMyPermissions } from "../server/data.ts";
import type { FormDraft } from "../server/form-drafts.ts";
import { ActionForm, inputClass, secondaryButtonClass } from "./action-form.tsx";
import { CheckList } from "./check-list.tsx";

/** "11 feb. 2027": a day of the club's calendar, in no time zone. */
export async function dayText(day: string): Promise<string> {
  return formatDateTime(`${day}T12:00:00Z`, {
    locale: await getLocale(),
    timeZone: "UTC",
    dateStyle: "medium",
  });
}

/** What everybody in it should know: it is over, or nobody leads it. */
export async function OccasionNotices({
  occasion,
  link = false,
}: {
  occasion: Occasion;
  /** With the way to move the last day, for whoever may. */
  link?: boolean;
}) {
  const t = await getTranslations("occasions");
  const box = "rounded-md bg-notice px-3 py-2 text-notice-fg";
  if (occasion.archived) {
    return (
      <p className={box} data-testid="occasion-archived">
        {t("archived")}
      </p>
    );
  }
  return (
    <>
      {occasion.ended ? (
        <div className="space-y-2">
          <p className={box} data-testid="occasion-ended">
            {t("ended", { day: await dayText(occasion.archivesOn) })}
          </p>
          {link && occasion.canManage ? (
            <LinkButton
              href={`/groups/${occasion.groupId}/occasion`}
              data-testid="occasion-move-last-day"
            >
              {t("changeLastDay")}
            </LinkButton>
          ) : null}
        </div>
      ) : null}
      {occasion.withoutLeader ? (
        <p className={box} data-testid="occasion-without-leader">
          {t("noLeader")}
        </p>
      ) : null}
    </>
  );
}

/** The teams on the group's start page: names, and what those asked have said for its leaders. */
export async function OccasionTeams({ occasion }: { occasion: Occasion }) {
  const t = await getTranslations("occasions");
  return (
    <section aria-labelledby="occasion-teams" className="space-y-2">
      <h2 id="occasion-teams" className="text-lg font-semibold">
        {t("teams")}
      </h2>
      <LinkRows
        testId="occasion-teams"
        items={occasion.groups.map((g) => ({
          key: g.group.id,
          href: `/groups/${g.group.id}`,
          label: g.group.name,
          hint: occasion.canManage ? t(`status.${g.status}`) : null,
        }))}
      />
      {occasion.canManage || occasion.groups.some((g) => g.canLeave) ? (
        <LinkButton href={`/groups/${occasion.groupId}/occasion`} data-testid="occasion-manage">
          {t("groupTitle")}
        </LinkButton>
      ) : null}
    </section>
  );
}

/** Something that cannot be undone at once: a press opens it, and says what happens (works without scripts). */
export function Confirm({
  label,
  text,
  testId,
  children,
}: {
  label: string;
  text: string;
  testId: string;
  /** The form that does it. */
  children: ReactNode;
}) {
  return (
    <details>
      <summary className={openerClass} data-testid={testId}>
        {label}
      </summary>
      <div className="mt-2 space-y-2 rounded-lg border border-border p-3">
        <p className="text-sm">{text}</p>
        {children}
      </div>
    </details>
  );
}

/** The team leaves: the same form on the team's page and on the temporary group's. */
export async function LeaveOccasion({
  teamId,
  occasionId,
}: {
  teamId: string;
  occasionId: string;
}) {
  const t = await getTranslations("occasions");
  return (
    <Confirm label={t("leave")} text={t("leaveConfirm")} testId="occasion-leave">
      <ActionForm action="occasion-leave">
        <input type="hidden" name="teamId" value={teamId} />
        <input type="hidden" name="occasionId" value={occasionId} />
        <button type="submit" className={secondaryButtonClass} data-testid="occasion-leave-confirm">
          {t("leave")}
        </button>
      </ActionForm>
    </Confirm>
  );
}

/** One team with its answer, and what the viewer may do about it. */
export async function OccasionTeamRow({
  occasion,
  entry,
}: {
  occasion: Occasion;
  entry: Occasion["groups"][number];
}) {
  const t = await getTranslations("occasions");
  const { group, status } = entry;
  const manages = occasion.canManage && !occasion.archived;
  const takeOut = (label: string, asked: boolean) => (
    <ActionForm action="occasion-remove-group">
      <input type="hidden" name="groupId" value={occasion.groupId} />
      <input type="hidden" name="memberGroupId" value={group.id} />
      {asked ? <input type="hidden" name="asked" value="1" /> : null}
      <button
        type="submit"
        className={secondaryButtonClass}
        aria-label={`${label}: ${group.name}`}
        data-testid={asked ? "occasion-take-back" : "occasion-remove-confirm"}
      >
        {label}
      </button>
    </ActionForm>
  );
  return (
    <li className="flex flex-wrap items-start gap-3 py-2" data-testid={`occasion-team-${group.id}`}>
      <span className="flex min-h-11 min-w-0 flex-1 flex-wrap items-center gap-2">
        <span className="font-medium break-words">{group.name}</span>
        <RoleBadge tone={status === "in" ? "accent" : "neutral"} label={t(`status.${status}`)} />
      </span>
      {manages && status === "asked" ? takeOut(t("takeBack"), true) : null}
      {manages && status === "in" ? (
        <Confirm label={t("remove")} text={t("leaveConfirm")} testId="occasion-remove">
          {takeOut(t("remove"), false)}
        </Confirm>
      ) : null}
      {!manages && entry.canLeave && status === "in" ? (
        <LeaveOccasion teamId={group.id} occasionId={occasion.groupId} />
      ) : null}
    </li>
  );
}

/** The groups that can be in one, those the viewer leads first. */
async function teamsToAsk(clubId: string, except: ReadonlySet<string>): Promise<GroupResponse[]> {
  const [groups, mine] = await Promise.all([getClubGroups(clubId), getMyPermissions(clubId)]);
  const leads = new Set(
    mine.groups
      .filter((g) => g.permissions.includes("group.activities.manage"))
      .map((g) => g.groupId),
  );
  const teams = groups.filter(
    (g) => !g.archived && !except.has(g.id) && !GROUP_KINDS_NOT_IN_OCCASIONS.includes(g.kind),
  );
  return [...teams.filter((g) => leads.has(g.id)), ...teams.filter((g) => !leads.has(g.id))];
}

/** The teams to tick: some are in it at once, the leaders of the others are asked. */
export async function TeamChoice({
  clubId,
  except = new Set(),
  ticked = new Set(),
  children,
}: {
  clubId: string;
  except?: ReadonlySet<string>;
  ticked?: ReadonlySet<string>;
  /** What there is to do with them: only when there is a team. */
  children?: ReactNode;
}) {
  const [t, teams] = await Promise.all([getTranslations("occasions"), teamsToAsk(clubId, except)]);
  if (teams.length === 0) return <p className="text-muted">{t("noTeams")}</p>;
  return (
    <>
      <CheckList
        name="memberGroupId"
        legend={t("teams")}
        hint={t("teamsHint")}
        options={teams.map((g) => ({ value: g.id, label: g.name, checked: ticked.has(g.id) }))}
        testId="occasion-choose-teams"
      />
      {children}
    </>
  );
}

/** Its last day, with what happens then. */
export async function LastDayField({
  value,
  min,
  max,
  draft = null,
}: {
  value: string;
  min: string;
  max: string;
  draft?: FormDraft | null;
}) {
  const t = await getTranslations("occasions");
  return (
    <label className="block max-w-xs space-y-1">
      <span className="text-sm">{t("lastDay")}</span>
      <input
        type="date"
        name="lastDay"
        required
        min={min}
        max={max}
        defaultValue={draft?.get("lastDay")?.[0] ?? value}
        className={inputClass}
        aria-describedby="occasion-last-day-hint"
        data-testid="occasion-last-day"
      />
      <span id="occasion-last-day-hint" className="block text-sm text-muted">
        {t("lastDayHint")}
      </span>
    </label>
  );
}

/** May ask and answer for this team: never for a section or a collection, which cannot be in one. */
export const answersOccasions = (group: GroupDetail): boolean =>
  group.canAnswerOccasions === true && !GROUP_KINDS_NOT_IN_OCCASIONS.includes(group.kind);
