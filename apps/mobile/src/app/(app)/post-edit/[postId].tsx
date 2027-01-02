// SPDX-License-Identifier: AGPL-3.0-only
// Writing a match report or a post (P3.11 part C, ADR 0077, decision 12).
// Every letter and picture is on the phone at once, so an app that is
// killed in the hall loses nothing. Only the text is needed for a report:
// who played and the result are known. Sending never waits for the network.
import {
  fromEditable,
  matchClock,
  matchScore,
  mentionLabels,
  personLabel,
  type PostReach,
  PUBLIC_POST_BODY_MAX,
  PUBLIC_POST_PICTURES_MAX,
  PUBLIC_POST_TITLE_MAX,
} from "@laganda/shared";
import { Image } from "expo-image";
import { Redirect, router, Stack, useLocalSearchParams } from "expo-router";
import { useMemo, useRef, useState } from "react";
import { Alert, View } from "react-native";
import { useTranslations } from "use-intl";

import { useHasBlog } from "../../../api/group-blog.ts";
import { documentsMatch, useMatchReading } from "../../../api/matches.ts";
import {
  type NewPost,
  postState,
  preparePicture,
  type UnsentPicture,
  useGroupPosts,
  useLocalPosts,
  usePost,
} from "../../../api/public-posts.ts";
import {
  useActivity,
  useGroup,
  useGroupMembers,
  useMyPermissions,
  useWithoutPhotoConsent,
} from "../../../api/queries.ts";
import { DraftTextField, useOnline } from "../../../components/form.tsx";
import { HelpButton } from "../../../components/help.tsx";
import { Sheet } from "../../../components/match-parts.tsx";
import { PersonName } from "../../../components/person-name.tsx";
import { localStatus, missingIn, readableText } from "../../../components/post-logic.ts";
import {
  keptPictureUri,
  PictureAnswers,
  type PicturePeople,
  useKeptPicture,
} from "../../../components/post-picture.tsx";
import { ReachChoice } from "../../../components/post-reach.tsx";
import { postHref } from "../../../components/post-status.tsx";
import { useProtectScreen } from "../../../components/protect-screen.ts";
import { holds } from "../../../components/roles.ts";
import { useIdParam } from "../../../components/route-id.ts";
import { TextEditorField } from "../../../components/text-editor.tsx";
import { choosePhoto } from "../../../components/text-pictures.ts";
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
import { useSession } from "../../../state/session.tsx";
import { useTheme } from "../../../theme.ts";
import NotFound from "../../+not-found.tsx";

export default function PostEditScreen() {
  const postId = useIdParam("postId");
  const groupId = useIdParam("groupId");
  const activityId = useIdParam("activityId");
  const { kind } = useLocalSearchParams();
  const { viewingAs } = useSession();
  // One writes as oneself, never while the app shows a ward's view.
  if (!postId || !groupId || viewingAs) return <NotFound />;
  return (
    <PostEdit
      key={postId}
      postId={postId}
      groupId={groupId}
      kind={kind === "match_report" && activityId ? "match_report" : "blog"}
      activityId={activityId}
    />
  );
}

function PostEdit({
  postId,
  groupId,
  kind,
  activityId,
}: {
  postId: string;
  groupId: string;
  kind: "match_report" | "blog";
  activityId: string | null;
}) {
  const t = useTranslations();
  const theme = useTheme();
  const online = useOnline();
  const local = useLocalPosts(groupId);
  const posts = useGroupPosts(groupId);
  // One that is on the server already (a draft, or sent back): its text to change.
  const known = posts.data?.pages.flatMap((p) => p.items).some((p) => p.id === postId) ?? false;
  const stored = usePost(postId, known).data;
  const activity = useActivity(activityId ?? "", activityId !== null).data;
  const members = useGroupMembers(groupId);
  const group = useGroup(groupId);
  const hasBlog = useHasBlog();
  const permissions = useMyPermissions(activity?.clubId ?? stored?.clubId ?? "").data;
  // The score, and who was there: only for those who document the match.
  const documents = activity !== undefined && documentsMatch(permissions, activity);
  const match = useMatchReading(activityId ?? "", documents);
  const withoutConsent = useWithoutPhotoConsent(
    groupId,
    holds(permissions, "group.consents.read", groupId),
  );
  // Decrypted once each, in memory only.
  const shownUris = useRef(new Map<string, string>());
  const keptUri = (id: string): string | null => {
    const made = shownUris.current.get(id) ?? keptPictureUri(id);
    if (made) shownUris.current.set(id, made);
    return made;
  };
  const [asked, setAsked] = useState(false);
  const [mentioning, setMentioning] = useState(false);
  const [preparing, setPreparing] = useState(false);

  const roster = useMemo(() => {
    const people = [
      ...(members.data ?? []).map((m) => m.person),
      ...(stored?.mentions ?? []),
      ...(stored?.pictures.flatMap((p) => p.people) ?? []),
    ];
    return [...new Map(people.map((p) => [p.id, p])).values()];
  }, [members.data, stored]);
  useProtectScreen(
    roster.some((p) => p.protected),
    `post-edit-${postId}`,
  );
  const people: PicturePeople = {
    roster,
    present: match.doc?.tools.includes("playing_time")
      ? match.doc.players.filter((p) => p.expected).map((p) => p.personId)
      : [],
    withoutConsent,
  };

  const draft = local.posts.find((p) => p.id === postId);
  if (!draft && known && !stored) return <Loading label={t("common.loading")} />;
  // Sent while this was open, or not one's to change: how it is doing.
  if (
    !draft &&
    stored &&
    !(stored.can.submit && ["draft", "returned"].includes(postState(stored)))
  ) {
    return <Redirect href={postHref(postId)} />;
  }
  const text = stored?.pending ?? stored;
  const start: NewPost = {
    id: postId,
    kind,
    activityId,
    title:
      text?.title ??
      (kind === "match_report"
        ? activity?.opponent
          ? t("publicPosts.app.reportTitle", { opponent: activity.opponent })
          : (activity?.title ?? "")
        : ""),
    text: text ? readableText(t, text.body, roster).text : "",
    base: stored?.revision ?? null,
  };
  const post = {
    pictures: [],
    ready: false,
    refused: null,
    ...draft,
    title: draft?.title ?? start.title ?? "",
    text: draft?.text ?? start.text ?? "",
  };
  // Who is to read it (P3.29): chosen until it is out, then on its own screen.
  // A match report is for everyone, and an older server has no choice.
  const list = posts.data?.pages[0];
  const reaches = list?.reaches ?? [];
  const chooses = hasBlog && kind === "blog" && stored?.status !== "published";
  const reach: PostReach | undefined = !chooses
    ? undefined
    : // Its own group is what everybody who writes may choose.
      (draft?.reach ??
      stored?.reach ??
      (reaches.length === 0 || reaches.some((r) => r.reach === "group")
        ? "group"
        : reaches[0]!.reach));
  const missing = asked ? missingIn(post) : [];
  const total =
    match.events.length > 0 ? matchScore(match.events, matchClock(match.events)).total : null;
  const added = (stored?.pictures.length ?? 0) + post.pictures.length;

  const pictures = [
    ...(stored?.pictures ?? [])
      .filter((p) => p.status !== "failed")
      .map((p) => ({ id: p.id, alt: p.alt, uri: p.url })),
    ...post.pictures.map((p) => ({ id: p.id, alt: p.alt, uri: keptUri(p.id) })),
  ];

  const pick = async (camera: boolean) => {
    const asset = await choosePhoto(t, camera ? "camera" : "library");
    if (!asset) return;
    setPreparing(true);
    try {
      const picture = await preparePicture(asset.uri, asset.width, asset.height);
      if (!picture) throw new Error("no store is open");
      local.addPicture(start, {
        ...picture,
        recognisable: null,
        personIds: [],
        alt: "",
        masks: [],
        position: added,
      });
    } catch {
      Alert.alert(t("cashDesks.app.photoFailed"));
    } finally {
      setPreparing(false);
    }
  };

  const send = () => {
    setAsked(true);
    if (missingIn(post).length > 0) return;
    const labels = [
      ...mentionLabels(roster.map((p) => ({ id: p.id, label: personLabel(p) }))),
      // Somebody the writer may not see stays in the text.
      ...(text ? readableText(t, text.body, roster).labels : []),
    ];
    local.send(start, {
      ...(reach ? { reach } : {}),
      title: post.title.trim(),
      text: post.text,
      body: fromEditable(post.text.trim(), [...new Map(labels.map((l) => [l.id, l])).values()]),
    });
    router.back();
  };
  const remove = () =>
    Alert.alert(t("publicPosts.app.removeDraft"), t("publicPosts.app.removeDraftText"), [
      { text: t("matches.cancel"), style: "cancel" },
      {
        text: t("publicPosts.withdraw.button"),
        style: "destructive",
        onPress: () => {
          if (draft) local.remove(draft);
          router.back();
        },
      },
    ]);

  const readBy = reach ?? stored?.reach ?? "public";
  const inside = readBy !== "public";
  const submit = reach
    ? (reaches.find((r) => r.reach === reach)?.submit ??
      (stored?.reach === reach ? stored.can.submit : null))
    : inside
      ? stored?.can.submit
      : list?.submit;
  const approval = submit !== "publish";
  const title = t(`publicSite.kinds.${kind}`);
  if (draft?.ready) {
    // It is on its way: nothing to write in until it is sent, or taken back.
    return (
      <Screen testID="post-edit">
        <Stack.Screen options={{ title }} />
        <Banner testID="post-local-status" tone={draft.refused ? "warning" : "info"}>
          {localStatus(t, draft, online)}
        </Banner>
        <Body style={{ fontWeight: "600" }}>{draft.title}</Body>
        <Body>{draft.text}</Body>
        {draft.refused !== null || !draft.tried ? (
          <Button
            label={t("publicPosts.app.change")}
            onPress={() => local.takeBack(postId)}
            testID="post-take-back"
          />
        ) : null}
        {draft.refused !== null ? (
          <Button
            kind="danger"
            label={t("publicPosts.app.removeDraft")}
            onPress={remove}
            testID="post-remove-draft"
          />
        ) : null}
      </Screen>
    );
  }
  return (
    <View style={{ flex: 1 }}>
      <Stack.Screen
        options={{ title, headerRight: () => <HelpButton topic="public-site.posts" /> }}
      />
      <Screen testID="post-edit">
        {activity && kind === "match_report" ? (
          <View testID="report-match">
            <Body style={{ fontWeight: "600" }}>{activity.opponent ?? activity.title}</Body>
            {total ? (
              <Body testID="report-result">
                {t("matches.score.result", { own: total.own, opponent: total.opponent })}
              </Body>
            ) : null}
          </View>
        ) : null}
        <View>
          <TextEditorField
            label={t("publicPosts.text")}
            hint={t("publicPosts.mentionHint")}
            plainHint={t("trainingProgrammes.app.textHint")}
            // Added under "Pictures", with who can be recognised (ADR 0077).
            pictures={{
              known: pictures,
              add: null,
              max: PUBLIC_POST_PICTURES_MAX,
              rule: t("publicPosts.pictureInText"),
            }}
            value={post.text}
            onChange={(value) => local.write(start, { text: value })}
            maxLength={PUBLIC_POST_BODY_MAX}
            name="post-text"
            error={missing.includes("text") ? "required" : undefined}
          />
          {roster.length > 0 ? (
            <LinkButton
              label={t("publicPosts.mention")}
              onPress={() => setMentioning(true)}
              testID="post-mention"
            />
          ) : null}
          <DraftTextField
            label={t("publicPosts.heading")}
            hint={t("publicPosts.headingHint")}
            value={post.title}
            onChange={(value) => local.write(start, { title: value })}
            maxLength={PUBLIC_POST_TITLE_MAX}
            name="post-title"
            error={missing.includes("title") ? "required" : undefined}
          />
        </View>
        <Section title={t("publicPosts.pictures.title")} testID="post-pictures">
          {post.pictures.map((picture, index) => (
            <Row key={picture.id} last={index === post.pictures.length - 1}>
              <KeptPicture
                picture={picture}
                people={people}
                asked={asked}
                name={`picture-${index + 1}`}
                onChange={(change) =>
                  local.write(start, {
                    pictures: post.pictures.map((p) =>
                      p.id === picture.id ? { ...p, ...change } : p,
                    ),
                  })
                }
                onRemove={() => draft && local.removePicture(draft, picture.id)}
              />
            </Row>
          ))}
          {added < PUBLIC_POST_PICTURES_MAX ? (
            <View style={{ gap: theme.space(2), paddingVertical: theme.space(2) }}>
              <Button
                kind="secondary"
                label={t("pictures.takePhoto")}
                onPress={() => void pick(true)}
                busy={preparing}
                testID="post-camera"
              />
              <Button
                kind="secondary"
                label={t("pictures.fromLibrary")}
                onPress={() => void pick(false)}
                disabled={preparing}
                testID="post-library"
              />
            </View>
          ) : null}
        </Section>
        {reach ? (
          <ReachChoice
            choices={reaches}
            chosen={reach}
            names={{ group: group.data?.name ?? null, section: list?.section?.name ?? null }}
            onChange={(value) => local.write(start, { reach: value })}
          />
        ) : null}
        <View style={{ gap: theme.space(2) }}>
          <Muted>
            {t(
              approval
                ? "publicPosts.sendInHint"
                : inside
                  ? "publicPosts.publishHintInside"
                  : "publicPosts.publishHint",
            )}
          </Muted>
          {missing.length > 0 ? (
            <Body style={{ color: theme.colors.danger }} testID="post-missing">
              {t("fieldErrors.summary", { count: missing.length })}
            </Body>
          ) : null}
          <Button
            label={t(approval ? "publicPosts.sendIn" : "publicPosts.publish")}
            onPress={send}
            disabled={preparing}
            testID="post-send"
          />
          {draft ? (
            <>
              <Muted testID="post-local-status">{localStatus(t, draft, online)}</Muted>
              <LinkButton
                label={t("publicPosts.app.removeDraft")}
                onPress={remove}
                testID="post-remove-draft"
              />
            </>
          ) : null}
        </View>
      </Screen>
      {mentioning ? (
        <Sheet
          title={t("publicPosts.mention")}
          onClose={() => setMentioning(false)}
          testID="mention-sheet"
        >
          {roster.map((person, index) => (
            <Row
              key={person.id}
              last={index === roster.length - 1}
              onPress={() => {
                const label = mentionLabels(
                  roster.map((p) => ({ id: p.id, label: personLabel(p) })),
                ).find((l) => l.id === person.id)!.label;
                const space = post.text === "" || /\s$/.test(post.text) ? "" : " ";
                local.write(start, { text: `${post.text}${space}@${label} ` });
                setMentioning(false);
              }}
              testID={`mention-${person.id}`}
            >
              <PersonName person={person} />
            </Row>
          ))}
        </Sheet>
      ) : null}
    </View>
  );
}

function KeptPicture({
  picture,
  people,
  asked,
  name,
  onChange,
  onRemove,
}: {
  picture: UnsentPicture;
  people: PicturePeople;
  asked: boolean;
  name: string;
  onChange: Parameters<typeof PictureAnswers>[0]["onChange"];
  onRemove: () => void;
}) {
  const t = useTranslations("publicPosts.pictures");
  const theme = useTheme();
  const uri = useKeptPicture(picture.id);
  const shown = uri ? { uri, width: picture.width, height: picture.height } : null;
  return (
    <View style={{ gap: theme.space(2) }} testID={name}>
      {shown ? (
        <Image
          source={{ uri: shown.uri }}
          accessibilityLabel={picture.alt || t("title")}
          style={{ width: "100%", aspectRatio: picture.width / picture.height, maxHeight: 320 }}
          contentFit="contain"
        />
      ) : null}
      <PictureAnswers
        value={picture}
        people={people}
        picture={shown}
        onChange={onChange}
        asked={asked}
        testID={name}
      />
      <Button kind="danger" label={t("remove")} onPress={onRemove} testID={`${name}-remove`} />
    </View>
  );
}
