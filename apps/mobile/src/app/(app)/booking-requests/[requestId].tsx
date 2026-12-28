// SPDX-License-Identifier: AGPL-3.0-only
// One request for a place (P3.15), for both sides: those who decide see what
// is in the way of each time and answer; whoever asked withdraws or cancels.
// Notices lead here. Shown from the cache; answering needs a connection.
import { enumKey } from "@laganda/i18n";
import { localDate } from "@laganda/shared";
import { router, Stack } from "expo-router";
import { useState } from "react";
import { Alert, View } from "react-native";
import { useTranslations } from "use-intl";

import {
  type BookingAnswer,
  useBookingRequest,
  useCancelBooking,
  useDecideBooking,
} from "../../../api/bookings.ts";
import { useDateAndSpan, useTakenBy } from "../../../components/bookings.tsx";
import { DataAge } from "../../../components/data-age.tsx";
import { ErrorView } from "../../../components/error-view.tsx";
import { FormError, formErrorsOf, TextField, useOnline } from "../../../components/form.tsx";
import { PersonName } from "../../../components/person-name.tsx";
import { useProtectScreen } from "../../../components/protect-screen.ts";
import { useIdParam } from "../../../components/route-id.ts";
import {
  Banner,
  Body,
  Button,
  LinkButton,
  Loading,
  Muted,
  Row,
  Screen,
  Section,
} from "../../../components/ui.tsx";
import { useFormatter } from "../../../i18n/use-formatter.ts";
import { useTheme } from "../../../theme.ts";
import NotFound from "../../+not-found.tsx";

export default function BookingRequestScreen() {
  const requestId = useIdParam("requestId");
  if (!requestId) return <NotFound />;
  return <Request requestId={requestId} />;
}

function Request({ requestId }: { requestId: string }) {
  const t = useTranslations();
  const theme = useTheme();
  const format = useFormatter();
  const online = useOnline();
  const takenBy = useTakenBy();
  const when = useDateAndSpan();
  const query = useBookingRequest(requestId);
  const decide = useDecideBooking();
  const cancel = useCancelBooking();
  const [reason, setReason] = useState("");
  const [missing, setMissing] = useState(false);
  const r = query.data;
  useProtectScreen(
    r?.renter?.protected === true || r?.requestedBy?.protected === true,
    `booking-request-${requestId}`,
  );
  if (!r) {
    return query.isError ? (
      <Screen>
        <ErrorView error={query.error} onRetry={() => void query.refetch()} />
      </Screen>
    ) : (
      <Loading label={t("common.loading")} />
    );
  }
  const waiting = r.bookings.filter((b) => b.status === "requested");
  // The owner of the place has taken back every time that was booked.
  const takenBack =
    r.status !== "requested" &&
    r.confirmed === 0 &&
    r.bookings.some((b) => b.status === "displaced");
  const free = waiting.filter((b) => b.collisions.length === 0);
  const live = r.bookings.filter((b) => b.canCancel);
  const busy = decide.isPending || cancel.isPending;
  const answer = (decision: BookingAnswer["decision"]) => {
    const text = reason.trim();
    if (decision === "decline" && !text) {
      setMissing(true);
      return;
    }
    setMissing(false);
    decide.mutate({ requestId, decision, ...(text ? { reason: text } : {}) });
  };
  const confirmCancel = (title: string, what: { requestId: string } | { bookingId: string }) =>
    Alert.alert(title, t("facilities.cancelConfirm"), [
      { text: t("mobile.cancelAction"), style: "cancel" },
      { text: title, style: "destructive", onPress: () => cancel.mutate(what) },
    ]);
  const cancelLabel =
    r.status === "requested"
      ? t("facilities.withdraw")
      : live.length > 1
        ? t("facilities.cancelAll")
        : t("facilities.cancelTime");
  return (
    <Screen
      refreshing={query.isRefetching}
      onRefresh={() => void query.refetch()}
      testID="booking-request-screen"
    >
      <Stack.Screen options={{ title: t("facilities.requestTitle", { place: r.place.name }) }} />
      <DataAge updatedAt={query.dataUpdatedAt} />
      {decide.isSuccess ? (
        <Banner testID="booking-answered">{t("facilities.answered")}</Banner>
      ) : null}
      {cancel.isSuccess ? (
        <Banner testID="booking-cancelled">{t("facilities.cancelledNotice")}</Banner>
      ) : null}
      <FormError errors={formErrorsOf(decide.error ?? cancel.error)} />
      <Section testID="booking-request">
        <Row>
          <Body style={{ fontWeight: "600" }}>{`${r.place.name} · ${r.space.name}`}</Body>
          <Body testID={`booking-status-${r.status}`}>
            {t(enumKey("facilities.statuses", takenBack ? "displaced" : r.status))}
          </Body>
          {r.times > 1 && r.status !== "requested" ? (
            <Muted>{t("facilities.timesBooked", { confirmed: r.confirmed, count: r.times })}</Muted>
          ) : null}
        </Row>
        <Row>
          <Muted>{t("facilities.who")}</Muted>
          {r.renter ? (
            <PersonName avatar="xs" person={r.renter} />
          ) : (
            <Body>{takenBy(r.takenBy)}</Body>
          )}
        </Row>
        {r.requestedBy && r.requestedBy.id !== r.renter?.id ? (
          <Row>
            <Muted>{t("facilities.askedBy")}</Muted>
            <PersonName avatar="xs" person={r.requestedBy} />
          </Row>
        ) : null}
        {r.note ? (
          <Row>
            <Muted>{t("facilities.message")}</Muted>
            <Body>{r.note}</Body>
          </Row>
        ) : null}
        {r.reason ? (
          <Row>
            <Muted>{t("facilities.reason")}</Muted>
            <Body>{r.reason}</Body>
          </Row>
        ) : null}
        {r.decidedElsewhere && r.status === "requested" ? (
          <Row>
            <Muted testID="booking-decided-elsewhere">{t("facilities.decidedElsewhere")}</Muted>
          </Row>
        ) : null}
        <Row last>
          <Muted>{t("facilities.purposeLabel")}</Muted>
          <Body>{t(enumKey("facilities.purposes", r.purpose))}</Body>
        </Row>
      </Section>
      {r.canDecide && r.status === "requested" && !decide.isSuccess ? (
        <View style={{ gap: theme.space(3) }} testID="booking-decide">
          <TextField
            label={t("facilities.reasonLabel")}
            name="booking-reason"
            multiline
            value={reason}
            onChange={setReason}
            maxLength={500}
            error={missing ? "required" : undefined}
          />
          {free.length > 0 ? (
            <Button
              label={
                free.length < waiting.length
                  ? t("facilities.approveFree", { count: free.length })
                  : waiting.length > 1
                    ? t("facilities.approveAll")
                    : t("facilities.approve")
              }
              onPress={() => answer(free.length < waiting.length ? "approve_free" : "approve")}
              busy={decide.isPending && decide.variables.decision !== "decline"}
              disabled={!online || busy}
              testID="booking-approve"
            />
          ) : null}
          <Button
            kind="secondary"
            label={t("facilities.decline")}
            onPress={() => answer("decline")}
            busy={decide.isPending && decide.variables.decision === "decline"}
            disabled={!online || busy}
            testID="booking-decline"
          />
        </View>
      ) : null}
      <Section title={t("facilities.time")} testID="booking-times">
        {r.bookings.map((b, index) => {
          const span = when(b, r.timeZone);
          return (
            <Row key={b.id} last={index === r.bookings.length - 1} testID={`booking-time-${b.id}`}>
              <Body style={{ fontWeight: "600" }}>{span}</Body>
              <Muted>{t(enumKey("facilities.statuses", b.status))}</Muted>
              {b.missingThere ? (
                <Body testID="booking-missing">{t("facilities.missingThere")}</Body>
              ) : null}
              {b.collisions.length > 0 ? (
                <Body>
                  {b.collisions
                    .map((c) =>
                      t("facilities.takenBy", { who: takenBy(c.takenBy), space: c.spaceName }),
                    )
                    .join(", ")}
                </Body>
              ) : null}
              {b.canCancel && b.status === "confirmed" ? (
                <Muted>
                  {Date.parse(b.freeUntil) > Date.now()
                    ? t("facilities.freeUntil", {
                        when: format.dateTime(new Date(b.freeUntil), {
                          dateStyle: "medium",
                          timeStyle: "short",
                          timeZone: r.timeZone,
                        }),
                      })
                    : t("facilities.freePassed")}
                </Muted>
              ) : null}
              {b.canCancel && r.bookings.length > 1 && online ? (
                <LinkButton
                  label={t("facilities.cancelTime")}
                  accessibilityLabel={t("facilities.cancelTimeAt", { when: span })}
                  onPress={() => confirmCancel(t("facilities.cancelTime"), { bookingId: b.id })}
                  testID={`booking-cancel-${b.id}`}
                />
              ) : null}
            </Row>
          );
        })}
      </Section>
      <Button
        kind="secondary"
        label={t("facilities.toCalendar")}
        onPress={() =>
          router.push(
            `/facilities/${r.clubId}?placeId=${r.place.id}&date=${localDate(new Date(r.firstStartsAt), r.timeZone)}`,
          )
        }
        testID="booking-to-calendar"
      />
      {r.canCancel && live.length > 0 ? (
        <Button
          kind="danger"
          label={cancelLabel}
          onPress={() => confirmCancel(cancelLabel, { requestId })}
          busy={cancel.isPending}
          disabled={!online || busy}
          testID="booking-cancel"
        />
      ) : null}
      {online ? null : <Muted testID="needs-connection">{t("mobile.needsConnection")}</Muted>}
    </Screen>
  );
}
