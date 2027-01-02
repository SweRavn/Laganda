// SPDX-License-Identifier: AGPL-3.0-only
// Help from the screen one is on (P3.14 part C): a question mark in the
// header opens the short text, which is in the app, and "Read more" the help
// page inside the app. Which text a screen has: help-screens.ts. Below the
// text the problems that are common there (P3.45), when there are any.

import { HELP_TOPICS, type HelpTopic, PROBLEMS, solutionPlace, solutionsAt } from "@laganda/help";
import { SMALL_APPS_URL } from "@laganda/shared";
import { router } from "expo-router";
import { useState } from "react";
import { Linking, Modal, Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Circle, Path } from "react-native-svg";
import { useTranslations } from "use-intl";

import { useTheme } from "../theme.ts";
import { helpHref } from "./help-href.ts";
import { useSolutions } from "./solutions.tsx";
import { Body, Button, Heading, LinkButton } from "./ui.tsx";

export { helpHref };

export function HelpButton({ topic }: { topic: HelpTopic }) {
  const t = useTranslations();
  const theme = useTheme();
  const [open, setOpen] = useState(false);
  const line = {
    stroke: theme.header.fg,
    strokeWidth: 2,
    strokeLinecap: "round",
    strokeLinejoin: "round",
    fill: "none",
  } as const;
  return (
    <>
      <Pressable
        onPress={() => setOpen(true)}
        accessibilityRole="button"
        accessibilityLabel={t("mobile.easier.help")}
        testID="open-help"
        style={({ pressed }) => ({
          width: theme.touch,
          height: theme.touch,
          alignItems: "center",
          justifyContent: "center",
          opacity: pressed ? 0.6 : 1,
        })}
      >
        <Svg width={24} height={24} viewBox="0 0 24 24">
          <Circle cx={12} cy={12} r={9.5} {...line} />
          <Path d="M9 9.2a3 3 0 1 1 4.6 2.6c-1 .6-1.6 1.1-1.6 2.2" {...line} />
          <Circle cx={12} cy={17.2} r={1.2} fill={theme.header.fg} />
        </Svg>
      </Pressable>
      {open ? <HelpSheet topic={topic} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

function HelpSheet({ topic, onClose }: { topic: HelpTopic; onClose: () => void }) {
  const t = useTranslations();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { page, section } = HELP_TOPICS[topic];
  const problems = solutionsAt(useSolutions(), topic);
  const go = (place: string) => {
    onClose();
    router.push(helpHref(place));
  };
  return (
    <Modal transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <View style={{ flex: 1, justifyContent: "flex-end" }}>
        <Pressable
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel={t("help.close")}
          testID="help-beside"
          style={{
            position: "absolute",
            top: 0,
            right: 0,
            bottom: 0,
            left: 0,
            backgroundColor: "rgba(0, 0, 0, 0.4)",
          }}
        />
        <View
          accessibilityViewIsModal
          testID="help-text"
          style={{
            maxHeight: "80%",
            backgroundColor: theme.colors.surface,
            borderColor: theme.colors.border,
            borderTopWidth: 1,
            borderTopLeftRadius: 12,
            borderTopRightRadius: 12,
            padding: theme.layout.screen,
            paddingBottom: theme.layout.screen + insets.bottom,
            gap: theme.space(3),
          }}
        >
          <ScrollView style={{ flexGrow: 0 }}>
            <Body>{t(`helpTopics.${topic}`)}</Body>
            {problems.length > 0 ? (
              <View style={{ paddingTop: theme.space(3) }} testID="help-problems">
                <Heading level={2}>{t("help.problems.here")}</Heading>
                {problems.map((problem) => (
                  <LinkButton
                    key={problem.id}
                    label={problem.title}
                    onPress={() => go(solutionPlace(problem.id))}
                    testID={`help-problem-${problem.id}`}
                  />
                ))}
                <LinkButton
                  label={t("help.problems.all")}
                  onPress={() => go(PROBLEMS)}
                  testID="help-all-problems"
                />
              </View>
            ) : null}
          </ScrollView>
          <Button
            label={t("help.more")}
            onPress={() => {
              onClose();
              router.push(helpHref(page, section));
            }}
            testID="help-more"
          />
          <Button label={t("help.close")} kind="secondary" onPress={onClose} testID="help-close" />
        </View>
      </View>
    </Modal>
  );
}

/** The help, the support and whom to ask (P3.42), as a row. */
export function HelpAndSupportLink() {
  const t = useTranslations();
  return (
    <LinkButton
      label={t("helpSupport.title")}
      onPress={() => router.push("/support")}
      testID="open-help-support"
    />
  );
}

/** The small apps that need no login, in the phone's browser, as a row. */
export function SmallAppsLink() {
  const t = useTranslations();
  return (
    <LinkButton
      label={t("footer.smallApps")}
      onPress={() => void Linking.openURL(SMALL_APPS_URL)}
      testID="open-small-apps"
    />
  );
}

/** All the help, as a row. */
export function HelpLink() {
  const t = useTranslations();
  return (
    <LinkButton
      label={t("help.title")}
      onPress={() => router.push("/help")}
      testID="open-all-help"
    />
  );
}
