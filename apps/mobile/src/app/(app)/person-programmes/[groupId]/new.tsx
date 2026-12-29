// SPDX-License-Identifier: AGPL-3.0-only
// A new programme for one person in a team (P3.38 part B): first for whom.
import { personLabel, type PersonSummary } from "@laganda/shared";
import { useState } from "react";
import { useTranslations } from "use-intl";

import { useRoster } from "../../../../api/queries.ts";
import { ErrorView } from "../../../../components/error-view.tsx";
import { WriteGiven } from "../../../../components/given-editor.tsx";
import { PersonName } from "../../../../components/person-name.tsx";
import { useProtectScreen } from "../../../../components/protect-screen.ts";
import { useIdParam } from "../../../../components/route-id.ts";
import {
  EmptyState,
  Heading,
  LinkButton,
  Loading,
  Muted,
  Row,
  Screen,
  Section,
} from "../../../../components/ui.tsx";
import { useSession } from "../../../../state/session.tsx";
import NotFound from "../../../+not-found.tsx";

export default function NewPersonProgrammeScreen() {
  const groupId = useIdParam("groupId");
  if (!groupId) return <NotFound />;
  return <NewPersonProgramme groupId={groupId} />;
}

function NewPersonProgramme({ groupId }: { groupId: string }) {
  const t = useTranslations();
  const { personId: me } = useSession();
  const roster = useRoster(groupId);
  const [person, setPerson] = useState<PersonSummary | null>(null);
  const people = (roster.data?.pages.flatMap((page) => page.items) ?? [])
    .filter((e) => e.functions.includes("member") && e.person.id !== me)
    .map((e) => e.person);
  useProtectScreen(
    person ? person.protected === true : people.some((p) => p.protected),
    `person-programme-${groupId}`,
  );
  if (person)
    return (
      <Screen testID="person-programme-new-screen">
        <PersonName person={person} avatar="xs" />
        <LinkButton
          label={t("givenProgrammes.leader.choose")}
          onPress={() => setPerson(null)}
          testID="given-choose-again"
        />
        <WriteGiven key={person.id} to={{ kind: "person", groupId, personId: person.id }} />
      </Screen>
    );
  if (!roster.data)
    return roster.isError ? (
      <Screen>
        <ErrorView error={roster.error} onRetry={() => void roster.refetch()} />
      </Screen>
    ) : (
      <Loading label={t("common.loading")} />
    );
  return (
    <Screen testID="person-programme-whom-screen">
      <Heading level={2}>{t("givenProgrammes.leader.whom")}</Heading>
      {people.length === 0 && !roster.hasNextPage ? (
        <EmptyState title={t("givenProgrammes.leader.nobody")} />
      ) : (
        <Section>
          {people.map((p, i) => (
            <Row
              key={p.id}
              last={i === people.length - 1}
              onPress={() => setPerson(p)}
              accessibilityLabel={personLabel(p)}
              testID={`given-to-${p.id}`}
            >
              <PersonName person={p} avatar="xs" />
            </Row>
          ))}
        </Section>
      )}
      {roster.hasNextPage ? (
        <LinkButton
          label={t("common.loadMore")}
          onPress={() => void roster.fetchNextPage()}
          testID="given-whom-more"
        />
      ) : null}
      <Muted>{t("givenProgrammes.leader.oneIntro")}</Muted>
    </Screen>
  );
}
