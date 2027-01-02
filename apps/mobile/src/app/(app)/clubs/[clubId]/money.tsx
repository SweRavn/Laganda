// SPDX-License-Identifier: AGPL-3.0-only
// "Vart pengarna går" (D.2, ADR 0083): what each part of the club brought in
// and cost in a finished year. When the club shows it to its board only the
// server sends no figures, and the page says so in one sentence. The
// settings are on the web.
import { useState } from "react";
import { useTranslations } from "use-intl";

import { useMoneyFlow } from "../../../../api/money-flow.ts";
import { DataAge } from "../../../../components/data-age.tsx";
import { ErrorView } from "../../../../components/error-view.tsx";
import { Choice } from "../../../../components/form.tsx";
import { AboutFigures, MoneyPicture } from "../../../../components/money-flow.tsx";
import { useIdParam } from "../../../../components/route-id.ts";
import { todayDate } from "../../../../components/today.ts";
import { Body, Button, Loading, Muted, Row, Screen, Section } from "../../../../components/ui.tsx";
import { useFormatter } from "../../../../i18n/use-formatter.ts";
import NotFound from "../../../+not-found.tsx";

export default function MoneyFlowScreen() {
  const clubId = useIdParam("clubId");
  return clubId ? <Money clubId={clubId} /> : <NotFound />;
}

function Money({ clubId }: { clubId: string }) {
  const t = useTranslations();
  const format = useFormatter();
  const [year, setYear] = useState<string | null>(null);
  const [undivided, setUndivided] = useState(false);
  const query = useMoneyFlow(clubId, year, undivided);
  const flow = query.data;
  if (!flow) {
    return query.isError ? (
      <Screen>
        <ErrorView error={query.error} onRetry={() => void query.refetch()} />
      </Screen>
    ) : (
      <Loading label={t("common.loading")} />
    );
  }
  const refresh = {
    refreshing: query.isRefetching && !query.isPlaceholderData,
    onRefresh: () => void query.refetch(),
  };
  if (flow.limited || flow.notYet) {
    return (
      <Screen testID="money-screen" {...refresh}>
        <Body testID="money-quiet">
          {t(flow.limited ? "moneyFlow.limited" : "moneyFlow.notYet")}
        </Body>
      </Screen>
    );
  }
  const { board } = flow;
  const today = todayDate();
  return (
    <Screen testID="money-screen" {...refresh}>
      <Muted>{t("moneyFlow.intro")}</Muted>
      <DataAge updatedAt={query.dataUpdatedAt} />
      {board ? (
        <Muted testID="money-board">
          {board.audience === "board"
            ? t("moneyFlow.board.board")
            : board.visibleFrom === null
              ? t("moneyFlow.board.waiting")
              : board.visibleFrom > today
                ? t("moneyFlow.board.from", {
                    date: format.dateTime(new Date(`${board.visibleFrom}T12:00:00Z`), {
                      dateStyle: "medium",
                      timeZone: "UTC",
                    }),
                  })
                : t("moneyFlow.board.members")}
        </Muted>
      ) : null}
      {flow.years.length > 1 && flow.year ? (
        <Choice
          name="year"
          label={t("moneyFlow.years")}
          options={flow.years.map((y) => ({ value: y.startsOn, label: y.name }))}
          value={year ?? flow.year.startsOn}
          onChange={setYear}
        />
      ) : null}
      <MoneyPicture flow={flow} />
      {flow.comment && flow.parts.length > 0 ? (
        <Section title={t("moneyFlow.comment")}>
          <Row last>
            <Body testID="money-comment">{flow.comment}</Body>
          </Row>
        </Section>
      ) : null}
      <AboutFigures flow={flow} undivided={undivided} />
      {flow.sharing !== "none" && flow.parts.length > 0 && (flow.divided || undivided) ? (
        <Button
          kind="secondary"
          label={t(undivided ? "moneyFlow.showDivided" : "moneyFlow.showUndivided")}
          onPress={() => setUndivided((now) => !now)}
          testID="money-undivided"
        />
      ) : null}
    </Screen>
  );
}
