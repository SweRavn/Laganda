// SPDX-License-Identifier: AGPL-3.0-only
// Who reads a post (P3.29 part D, ADR 0094): the choice while it is written,
// and changing it when it is out. Fewer readers is at once; more is a new
// check of the text and the pictures, made by the server.
import { type Post, POST_REACHES, type PostList, type PostReach } from "@laganda/shared";
import { useState } from "react";
import { Alert, View } from "react-native";
import { useTranslations } from "use-intl";

import { useChangeReach } from "../api/group-blog.ts";
import { useTheme } from "../theme.ts";
import { Choice, FormError, formErrorsOf } from "./form.tsx";
import { Body, Button, LinkButton, Muted, Section } from "./ui.tsx";

interface Names {
  group: string | null;
  section: string | null;
}
const words = (names: Names) => ({ group: names.group ?? "", section: names.section ?? "" });

export function ReachChoice({
  choices,
  chosen,
  names,
  onChange,
}: {
  choices: PostList["reaches"];
  chosen: PostReach;
  names: Names;
  onChange: (reach: PostReach) => void;
}) {
  const t = useTranslations("posts.reach");
  const submit = choices.find((c) => c.reach === chosen)?.submit;
  // Narrowest first; the one it has is always there.
  const shown = POST_REACHES.filter((r) => r === chosen || choices.some((c) => c.reach === r));
  return (
    <Choice<PostReach>
      label={t("title")}
      hint={`${t(`${chosen}Hint`)}${submit === "approval" ? ` ${t("first")}` : ""}`}
      options={shown.map((reach) => ({ value: reach, label: t(reach, words(names)) }))}
      value={chosen}
      onChange={onChange}
      name="reach"
    />
  );
}

/** Of a post that is out: closed until asked for, and said again before it is done. */
export function ChangeReach({ post, online }: { post: Post; online: boolean }) {
  const t = useTranslations();
  const theme = useTheme();
  const change = useChangeReach(post);
  const [chosen, setChosen] = useState<PostReach | null>(null);
  const names = { group: post.group?.name ?? null, section: post.section?.name ?? null };
  if (chosen === null) {
    return (
      <LinkButton
        label={t("posts.reach.change")}
        onPress={() => setChosen(post.reach)}
        testID="reach-open"
      />
    );
  }
  const site =
    post.reach === "public"
      ? "changeFromSite"
      : post.can.reaches.includes("public")
        ? "changeToSite"
        : null;
  const save = () =>
    Alert.alert(t(`posts.reach.${chosen}`, words(names)), t("posts.reach.confirm"), [
      { text: t("matches.cancel"), style: "cancel" },
      {
        text: t("posts.reach.save"),
        onPress: () => change.mutate(chosen, { onSuccess: () => setChosen(null) }),
      },
    ]);
  return (
    <Section title={t("posts.reach.change")} testID="reach-form">
      <View style={{ gap: theme.space(3), paddingVertical: theme.space(2) }}>
        <Muted>{t("posts.reach.changeText")}</Muted>
        {site ? <Body testID="reach-site">{t(`posts.reach.${site}`)}</Body> : null}
        <ReachChoice
          choices={[post.reach, ...post.can.reaches].map((reach) => ({ reach, submit: "publish" }))}
          chosen={chosen}
          names={names}
          onChange={setChosen}
        />
        {change.isError ? <FormError errors={formErrorsOf(change.error)} /> : null}
        <Button
          label={t("posts.reach.save")}
          onPress={save}
          disabled={!online || chosen === post.reach}
          busy={change.isPending}
          testID="reach-save"
        />
      </View>
    </Section>
  );
}
