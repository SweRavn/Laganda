// SPDX-License-Identifier: AGPL-3.0-only
// The club's requests for its places (P3.15), those that wait first in sight:
// swipe right to approve one when nothing is in its way; the others are
// opened. Answering needs a connection.
import { Stack } from "expo-router";
import { useState } from "react";
import { useTranslations } from "use-intl";

import {
  useBookingPlaces,
  useBookingRequests,
  useDecideBooking,
} from "../../../../api/bookings.ts";
import { RequestList } from "../../../../components/bookings.tsx";
import { Choice, FormError, formErrorsOf, useOnline } from "../../../../components/form.tsx";
import { useIdParam } from "../../../../components/route-id.ts";
import { Banner, Muted, Screen } from "../../../../components/ui.tsx";
import NotFound from "../../../+not-found.tsx";

export default function ClubBookingRequestsScreen() {
  const clubId = useIdParam("clubId");
  if (!clubId) return <NotFound />;
  return <ClubBookingRequests clubId={clubId} />;
}

function ClubBookingRequests({ clubId }: { clubId: string }) {
  const t = useTranslations();
  const online = useOnline();
  const [shown, setShown] = useState<"requested" | "all">("requested");
  const list = useBookingRequests({ clubId }, shown === "requested");
  const canDecide = useBookingPlaces(clubId).data?.canDecide === true;
  const decide = useDecideBooking();
  // Until the list is read again, one that was answered offers nothing.
  const answered = (id: string) =>
    decide.isPending || (decide.isSuccess && decide.variables.requestId === id);
  return (
    <Screen
      refreshing={list.isRefetching}
      onRefresh={() => void list.refetch()}
      testID="club-booking-requests-screen"
    >
      <Stack.Screen options={{ title: t("facilities.requests") }} />
      <Choice
        label={t("facilities.show")}
        name="booking-requests"
        value={shown}
        onChange={setShown}
        options={[
          { value: "requested", label: t("facilities.statuses.requested") },
          { value: "all", label: t("facilities.allStatuses") },
        ]}
      />
      {canDecide && !online ? <Muted>{t("mobile.admin.offline")}</Muted> : null}
      {canDecide && online && shown === "requested" ? (
        <Muted>{t("placeBooking.app.swipe")}</Muted>
      ) : null}
      {decide.isSuccess ? (
        <Banner testID="booking-answered">{t("facilities.answered")}</Banner>
      ) : null}
      <FormError errors={formErrorsOf(decide.error)} />
      <RequestList
        list={list}
        empty={t("facilities.noRequests")}
        actions={(r) =>
          // An older server does not say what is taken: then it is opened.
          canDecide && online && r.status === "requested" && r.taken === 0 && !answered(r.id)
            ? [
                {
                  key: "approve",
                  label: r.times > 1 ? t("facilities.approveAll") : t("facilities.approve"),
                  onAction: () => decide.mutate({ requestId: r.id, decision: "approve" }),
                },
              ]
            : []
        }
      />
    </Screen>
  );
}
