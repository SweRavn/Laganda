// SPDX-License-Identifier: AGPL-3.0-only
// "Visa min kod" (P3.25 part E): a picture for a friend's camera, and a link
// to send. What it does is said before it is made. The server gives a code
// once; it is here only as long as this screen, never in the cache, in a
// route's address or in a log.
import { qrPath } from "@laganda/shared";
import { useMemo } from "react";
import { Share, View } from "react-native";
import Svg, { Path, Rect } from "react-native-svg";
import { useTranslations } from "use-intl";

import { useMakeFriendCode, useTrainingFriends } from "../../../../api/training-friends.ts";
import { Copyable } from "../../../../components/copy-button.tsx";
import { ErrorView } from "../../../../components/error-view.tsx";
import { FormError, formErrorsOf, useOnline } from "../../../../components/form.tsx";
import {
  FriendsConsent,
  FriendsGate,
  hasAgreed,
  NeedsConnection,
} from "../../../../components/training-friends.tsx";
import { Body, Button, Loading, Muted, Screen } from "../../../../components/ui.tsx";
import { useFormatter } from "../../../../i18n/use-formatter.ts";
import { FRIEND_CODE_PATH } from "../../../../state/friend-code.ts";
import { useTheme } from "../../../../theme.ts";
import { webUrl } from "../../../../web-url.ts";
import NotFound from "../../../+not-found.tsx";

export default function MyFriendCodeScreen() {
  return (
    <FriendsGate>
      <MyCode />
    </FriendsGate>
  );
}

function MyCode() {
  const t = useTranslations();
  const theme = useTheme();
  const format = useFormatter();
  const online = useOnline();
  const mine = useTrainingFriends(null);
  const make = useMakeFriendCode();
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
  if (!hasAgreed(data.sharing))
    return (
      <Screen>
        <FriendsConsent data={data} />
      </Screen>
    );
  const time = (at: string) =>
    format.dateTime(new Date(at), { dateStyle: "medium", timeStyle: "short" });
  const link = make.data ? `${webUrl(FRIEND_CODE_PATH)}#${make.data.code}` : null;
  return (
    <Screen testID="friend-my-code-screen">
      <Body style={{ fontWeight: "600" }}>{t("appTrainingFriends.code.seesName")}</Body>
      <Body>{t("appTrainingFriends.code.known")}</Body>
      <Body>
        {t(
          data.guardiansRead ? "appTrainingFriends.intro.young" : "appTrainingFriends.intro.adult",
        )}
      </Body>
      <Muted>{t("appTrainingFriends.code.once")}</Muted>
      {make.data && link ? (
        <View style={{ gap: theme.space(3) }} testID="friend-code">
          <QrPicture text={link} />
          <Body>{t("appTrainingFriends.code.scan")}</Body>
          <Muted>{t("appTrainingFriends.code.until", { time: time(make.data.expiresAt) })}</Muted>
          <Button
            label={t("appTrainingFriends.code.share")}
            onPress={() =>
              void Share.share({ message: t("appTrainingFriends.code.message", { link }) })
            }
            testID="friend-code-share"
          />
          <Copyable text={link} what={t("forms.link")}>
            <Muted>{link}</Muted>
          </Copyable>
          <Muted>{t("appTrainingFriends.code.notKept")}</Muted>
        </View>
      ) : data.codeUntil ? (
        <Muted testID="friend-code-waiting">
          {t("appTrainingFriends.code.waiting", { time: time(data.codeUntil) })}
        </Muted>
      ) : null}
      <Button
        kind={make.data ? "secondary" : "primary"}
        label={t(
          make.data || data.codeUntil
            ? "appTrainingFriends.code.again"
            : "appTrainingFriends.code.make",
        )}
        disabled={!online}
        busy={make.isPending}
        onPress={() => make.mutate()}
        testID="friend-code-make"
      />
      <NeedsConnection />
      <FormError errors={formErrorsOf(make.error)} />
    </Screen>
  );
}

/** Black on white in dark mode too: a camera reads no other. */
function QrPicture({ text }: { text: string }) {
  const t = useTranslations("appTrainingFriends.code");
  const { path, size } = useMemo(() => qrPath(text), [text]);
  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={t("picture")}
      style={{ alignSelf: "center", width: "100%", maxWidth: 320, aspectRatio: 1 }}
      testID="friend-code-picture"
    >
      <Svg width="100%" height="100%" viewBox={`0 0 ${size} ${size}`}>
        <Rect width={size} height={size} fill="#ffffff" />
        <Path d={path} fill="#000000" />
      </Svg>
    </View>
  );
}
