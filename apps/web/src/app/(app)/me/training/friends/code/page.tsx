// SPDX-License-Identifier: AGPL-3.0-only
// Using a friend's code (P3.25 part E), from its link
// (`/me/training/friends/code#<code>`) or pasted: what being friends means,
// and then the question. Opening the link does nothing by itself, and no
// server is sent what follows the #.
import { BackLink, LinkButton } from "@laganda/ui/links";

import { ActionForm, buttonClass, inputClass } from "../../../../../../components/action-form.tsx";
import { FormError, Notice } from "../../../../../../components/form-error.tsx";
import {
  FriendCodeField,
  FriendCodeWaits,
} from "../../../../../../components/friend-code-field.tsx";
import { PageHeading } from "../../../../../../components/page-heading.tsx";
import { BeforeFriends, FRIENDS } from "../../../../../../components/training-friends.tsx";
import { trainingLabels } from "../../../../../../components/training-labels.ts";
import { friendsPage } from "../../../../../../server/training-friends-page.ts";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata() {
  return { title: (await trainingLabels()).t("trainingFriends.use.title") };
}

export default async function UseFriendCodePage({ searchParams }: Props) {
  const [query, { t }] = await Promise.all([searchParams, trainingLabels()]);
  // A code is one's own to use: nobody does it for a child.
  const { person, home, friends } = await friendsPage(undefined);
  return (
    <div className="max-w-2xl space-y-6">
      <div className="space-y-2">
        <BackLink href={FRIENDS}>{t("trainingFriends.title")}</BackLink>
        <PageHeading helpTopic="my-training.friend-code">
          {t("trainingFriends.use.title")}
        </PageHeading>
      </div>
      {query.saved ? <Notice>{t("trainingFriends.consent.given")}</Notice> : null}
      <FormError code={query.error} />
      {friends.sharing ? (
        <>
          <section className="space-y-2" aria-labelledby="friend-code-means">
            <h2 id="friend-code-means" className="text-lg font-semibold">
              {t("trainingFriends.use.means")}
            </h2>
            <ul className="max-w-prose list-disc space-y-1 pl-5" data-testid="friend-code-means">
              <li>{t("trainingFriends.use.names")}</li>
              <li>{t("trainingFriends.use.nothing")}</li>
              <li>{t("trainingFriends.use.write")}</li>
              {friends.guardiansRead ? <li>{t("trainingFriends.use.guardians")}</li> : null}
              <li>{t("trainingFriends.use.stop")}</li>
            </ul>
          </section>
          <ActionForm action="friend-code-use" className="max-w-prose space-y-4">
            <label className="block space-y-1">
              <span className="block text-sm font-medium">{t("trainingFriends.use.field")}</span>
              <FriendCodeField
                className={inputClass}
                hint={t("trainingFriends.use.fieldHint")}
                filled={t("trainingFriends.use.filled")}
              />
            </label>
            <p>{t("trainingFriends.use.ask")}</p>
            <div className="flex flex-wrap gap-3">
              <button type="submit" className={buttonClass} data-testid="friend-code-use">
                {t("trainingFriends.questions.yes")}
              </button>
              <LinkButton href={FRIENDS} data-testid="friend-code-no">
                {t("trainingFriends.use.no")}
              </LinkButton>
            </div>
          </ActionForm>
        </>
      ) : (
        <BeforeFriends
          friends={friends}
          person={person}
          home={home}
          waiting={
            <>
              <FriendCodeWaits text={t("trainingFriends.use.waiting")} />
              <noscript>
                <p className="text-sm">{t("trainingFriends.use.openAgain")}</p>
              </noscript>
            </>
          }
        />
      )}
    </div>
  );
}
