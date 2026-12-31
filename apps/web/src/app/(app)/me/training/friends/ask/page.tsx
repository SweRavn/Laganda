// SPDX-License-Identifier: AGPL-3.0-only
// Asking somebody in a team one is in (P3.25 part E): first the team, then
// those who may be asked there. Who is not in the list, and why, is not said.
import { enumKey } from "@laganda/i18n";
import { personLabel, PersonName } from "@laganda/ui";
import { BackLink, LinkButton, LinkRows } from "@laganda/ui/links";

import { ActionForm, secondaryButtonClass } from "../../../../../../components/action-form.tsx";
import { FormError, Notice } from "../../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../../components/page-heading.tsx";
import { BeforeFriends, FRIENDS } from "../../../../../../components/training-friends.tsx";
import { trainingLabels } from "../../../../../../components/training-labels.ts";
import { getFriendCandidates, getMyGroups } from "../../../../../../server/data.ts";
import { friendsPage } from "../../../../../../server/training-friends-page.ts";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

/** Where people train together (app.training_friend_candidates). */
const KINDS: readonly string[] = ["team", "training_group", "age_group", "other"];
const ASK = `${FRIENDS}/ask`;

export async function generateMetadata() {
  return { title: (await trainingLabels()).t("trainingFriends.ask.title") };
}

export default async function AskFriendPage({ searchParams }: Props) {
  const [query, { t }] = await Promise.all([searchParams, trainingLabels()]);
  // One's own to ask: nobody does it for a child.
  const [{ person, home, friends }, { groups }] = await Promise.all([
    friendsPage(undefined),
    getMyGroups(),
  ]);
  const teams = groups.filter((g) => KINDS.includes(g.group.kind) && g.functions.length > 0);
  const team = teams.find((g) => g.group.id === query.group);
  return (
    <div className="max-w-2xl space-y-6">
      <div className="space-y-2">
        <BackLink href={FRIENDS}>{t("trainingFriends.title")}</BackLink>
        <PageHeading helpTopic="my-training.friends">{t("trainingFriends.ask.title")}</PageHeading>
      </div>
      {query.saved ? <Notice>{t("trainingFriends.consent.given")}</Notice> : null}
      {query.requested ? <Notice>{t("trainingFriends.ask.sent")}</Notice> : null}
      {query.accepted ? <Notice>{t("trainingFriends.questions.accepted")}</Notice> : null}
      <FormError code={query.error} />
      <BeforeFriends friends={friends} person={person} home={home} />
      {!friends.sharing ? null : team ? (
        <Candidates
          group={team.group}
          cursor={typeof query.cursor === "string" ? query.cursor : null}
        />
      ) : teams.length === 0 ? (
        <div className="space-y-3">
          <p className="text-muted">{t("trainingFriends.ask.noTeams")}</p>
          <LinkButton href={FRIENDS}>{t("trainingFriends.title")}</LinkButton>
        </div>
      ) : (
        <div className="space-y-3">
          <p>{t("trainingFriends.ask.choose")}</p>
          <LinkRows
            testId="friend-teams"
            items={teams.map((g) => ({
              key: g.group.id,
              href: `${ASK}?group=${g.group.id}`,
              label: g.group.name,
              hint: g.club.name,
            }))}
          />
        </div>
      )}
    </div>
  );
}

async function Candidates({
  group,
  cursor,
}: {
  group: { id: string; name: string };
  cursor: string | null;
}) {
  const [{ t }, page] = await Promise.all([
    trainingLabels(),
    getFriendCandidates(group.id, cursor),
  ]);
  const items = page?.items ?? [];
  return (
    <section className="space-y-3" aria-labelledby="friend-candidates">
      <h2 id="friend-candidates" className="text-xl font-semibold">
        {group.name}
      </h2>
      <p className="text-sm text-muted">{t("trainingFriends.ask.about")}</p>
      {items.length === 0 ? (
        <p data-testid="friend-candidates-none">{t("trainingFriends.ask.none")}</p>
      ) : (
        <ul className="divide-y divide-border" data-testid="friend-candidates">
          {items.map(({ person, state }) => (
            <li
              key={person.id}
              className="flex flex-wrap items-center justify-between gap-3 py-3"
              data-testid="friend-candidate"
            >
              <PersonName person={person} protectedLabel={t("protected.tooltip")} />
              {state === "none" ? (
                <ActionForm action="friend-ask">
                  <input type="hidden" name="personId" value={person.id} />
                  <button
                    type="submit"
                    className={secondaryButtonClass}
                    aria-label={t("trainingFriends.ask.buttonFor", { name: personLabel(person) })}
                    data-testid="friend-ask"
                  >
                    {t("trainingFriends.ask.button")}
                  </button>
                </ActionForm>
              ) : state === "asks" ? (
                <span className="flex flex-wrap items-center gap-3">
                  <span className="text-sm">{t("trainingFriends.ask.states.asks")}</span>
                  <LinkButton href={FRIENDS}>{t("trainingFriends.ask.answer")}</LinkButton>
                </span>
              ) : (
                <span className="text-sm text-muted" data-testid="friend-candidate-state">
                  {t(enumKey("trainingFriends.ask.states", state))}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap gap-3">
        {page?.nextCursor ? (
          <LinkButton href={`${ASK}?group=${group.id}&cursor=${page.nextCursor}`}>
            {t("workoutSharing.leader.more")}
          </LinkButton>
        ) : null}
        <LinkButton href={ASK} data-testid="friend-other-team">
          {t("trainingFriends.ask.otherTeam")}
        </LinkButton>
      </div>
    </section>
  );
}
