// SPDX-License-Identifier: AGPL-3.0-only
// "Använd en kod" (P3.25 part E): from a link that the phone's own camera or a
// message opened (state/friend-code.ts), or pasted. Always asked about before
// it is used: it makes two people friends at once and shows them each other's
// names. Who showed it is known only then.
import { router } from "expo-router";
import { useEffect, useState, useSyncExternalStore } from "react";
import { View } from "react-native";
import { useTranslations } from "use-intl";

import { useTrainingFriends, useUseFriendCode } from "../../../../api/training-friends.ts";
import { ErrorView } from "../../../../components/error-view.tsx";
import { FormError, formErrorsOf, TextField, useOnline } from "../../../../components/form.tsx";
import {
  FriendsConsent,
  FriendsGate,
  hasAgreed,
  NeedsConnection,
} from "../../../../components/training-friends.tsx";
import { Body, Button, Heading, Loading, Screen } from "../../../../components/ui.tsx";
import { friendCodeOf, waitingFriendCode } from "../../../../state/friend-code.ts";
import { useTheme } from "../../../../theme.ts";
import NotFound from "../../../+not-found.tsx";

export default function UseFriendCodeScreen() {
  return (
    <FriendsGate>
      <UseCode />
    </FriendsGate>
  );
}

function UseCode() {
  const t = useTranslations();
  const theme = useTheme();
  const online = useOnline();
  const mine = useTrainingFriends(null);
  const use = useUseFriendCode();
  const { reset } = use;
  const [typed, setTyped] = useState("");
  const [wrong, setWrong] = useState(false);
  const [code, setCode] = useState<string | null>(null);
  // Also when another link is opened while this screen is there.
  const waiting = useSyncExternalStore(waitingFriendCode.subscribe, waitingFriendCode.get);
  useEffect(() => {
    if (!waiting) return;
    waitingFriendCode.set(null);
    reset();
    setCode(waiting);
  }, [reset, waiting]);
  const { data } = mine;
  if (!data)
    return mine.isError ? (
      <Screen>
        <ErrorView error={mine.error} onRetry={() => void mine.refetch()} />
      </Screen>
    ) : (
      <Loading label={t("common.loading")} />
    );
  if (!data.canChange) return <NotFound />;
  // The code waits here while the text is read and agreed to.
  if (!hasAgreed(data.sharing))
    return (
      <Screen>
        <FriendsConsent data={data} />
      </Screen>
    );
  if (use.data)
    return (
      <Screen testID="friend-code-done">
        <Body style={{ fontWeight: "600" }}>
          {t("appTrainingFriends.code.done", { name: use.data.name })}
        </Body>
        <Body>{t("appTrainingFriends.intro.nothingYet")}</Body>
        <Button
          label={t("appTrainingFriends.code.toFriends")}
          onPress={() => router.replace("/my-training/friends")}
          testID="friend-code-to-friends"
        />
      </Screen>
    );
  return (
    <Screen testID="friend-use-code-screen">
      {code ? (
        <View style={{ gap: theme.space(3) }} testID="friend-code-sure">
          <Heading level={2}>{t("appTrainingFriends.code.sure")}</Heading>
          <Body>{t("appTrainingFriends.code.sureText")}</Body>
          <Body>
            {t(
              data.guardiansRead
                ? "appTrainingFriends.intro.young"
                : "appTrainingFriends.intro.adult",
            )}
          </Body>
          <FormError errors={formErrorsOf(use.error)} />
          <Button
            label={t("appTrainingFriends.questions.yes")}
            disabled={!online}
            busy={use.isPending}
            onPress={() => use.mutate(code)}
            testID="friend-code-yes"
          />
          <Button
            kind="secondary"
            label={t("mobile.cancel")}
            onPress={() => {
              reset();
              setTyped("");
              setCode(null);
            }}
            testID="friend-code-cancel"
          />
          <NeedsConnection />
        </View>
      ) : (
        <>
          <Body>{t("appTrainingFriends.code.intro")}</Body>
          <TextField
            label={t("appTrainingFriends.code.field")}
            name="friend-code"
            value={typed}
            onChange={(text) => {
              setTyped(text);
              setWrong(false);
            }}
            maxLength={1000}
          />
          {wrong ? (
            <Body style={{ color: theme.colors.danger }} testID="friend-code-wrong">
              {t("appTrainingFriends.code.notACode")}
            </Body>
          ) : null}
          <Button
            label={t("workoutSharing.choose.next")}
            disabled={typed.trim() === ""}
            onPress={() => {
              const found = friendCodeOf(typed);
              setWrong(found === null);
              setCode(found);
            }}
            testID="friend-code-next"
          />
        </>
      )}
    </Screen>
  );
}
