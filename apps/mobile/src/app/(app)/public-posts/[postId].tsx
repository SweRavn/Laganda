// SPDX-License-Identifier: AGPL-3.0-only
// A match report or a post as visitors will see it (P3.11 part C), with how
// it is doing in one line. Whoever may publish reads it here, also without
// coverage, and publishes it or sends it back with coverage: the decision is
// about the text and the pictures the screen shows (their revisions go with
// it). What the API allows decides what is shown, never a role.
import { personLabel, type Post, type PostPicture, PUBLIC_MASKS_MAX } from "@laganda/shared";
import { Image } from "expo-image";
import { router, Stack } from "expo-router";
import { useState } from "react";
import { Alert, Linking, View } from "react-native";
import { useTranslations } from "use-intl";

import {
  postState,
  useChangePicture,
  useDecidePost,
  useLocalPosts,
  usePost,
  useWithdrawPost,
} from "../../../api/public-posts.ts";
import { useGroupMembers, useMyPermissions, useWithoutPhotoConsent } from "../../../api/queries.ts";
import { ErrorView } from "../../../components/error-view.tsx";
import {
  FormError,
  formErrorsOf,
  SwitchField,
  TextField,
  useOnline,
} from "../../../components/form.tsx";
import { Markdown } from "../../../components/markdown.tsx";
import { pictureText, postStatus, readableText } from "../../../components/post-logic.ts";
import { PictureAnswers, type PictureAnswersValue } from "../../../components/post-picture.tsx";
import { ChangeReach } from "../../../components/post-reach.tsx";
import { editHref, LocalPostRow, useReadBy } from "../../../components/post-status.tsx";
import { useProtectScreen } from "../../../components/protect-screen.ts";
import { holds } from "../../../components/roles.ts";
import { useIdParam } from "../../../components/route-id.ts";
import {
  Banner,
  Body,
  Button,
  Heading,
  LinkButton,
  Loading,
  Muted,
  Screen,
  Section,
} from "../../../components/ui.tsx";
import { useTheme } from "../../../theme.ts";
import { webUrl } from "../../../web-url.ts";
import NotFound from "../../+not-found.tsx";

export default function PostScreen() {
  const postId = useIdParam("postId");
  if (!postId) return <NotFound />;
  return <PostView key={postId} postId={postId} />;
}

function PostView({ postId }: { postId: string }) {
  const t = useTranslations();
  const online = useOnline();
  const query = usePost(postId);
  const post = query.data;
  const local = useLocalPosts(post?.group?.id).posts.find((p) => p.id === postId);
  const withdraw = useWithdrawPost(postId);
  const readByOf = useReadBy();
  useProtectScreen(
    [...(post?.mentions ?? []), ...(post?.pictures.flatMap((p) => p.people) ?? [])].some(
      (p) => p.protected,
    ),
    `post-${postId}`,
  );
  if (!post) {
    return query.isError ? (
      <Screen>
        <ErrorView error={query.error} onRetry={() => void query.refetch()} />
      </Screen>
    ) : (
      <Loading label={t("common.loading")} />
    );
  }
  const text = post.pending ?? post;
  const state = postState(post);
  // Also one that is out, when more are to read it and somebody has to look first.
  const waits = state === "waiting" || (post.wantedReach != null && post.waitingReason !== null);
  const { group, kind } = post;
  // Inside the club (P3.29).
  const readBy = readByOf(post);
  const takeAway = () =>
    Alert.alert(
      t("publicPosts.withdraw.title"),
      t(readBy ? "publicPosts.withdraw.textInside" : "publicPosts.withdraw.text"),
      [
        { text: t("matches.cancel"), style: "cancel" },
        {
          text: t("publicPosts.withdraw.button"),
          style: "destructive",
          onPress: () => withdraw.mutate(),
        },
      ],
    );
  return (
    <Screen
      testID="post-screen"
      refreshing={query.isRefetching && !query.isPlaceholderData}
      onRefresh={() => void query.refetch()}
    >
      <Stack.Screen options={{ title: t(`publicSite.kinds.${kind}`) }} />
      <View>
        <Heading>{text.title}</Heading>
        <Muted>
          {[
            ...(group ? [group.name] : []),
            ...(post.author ? [t("publicPosts.by", { name: personLabel(post.author) })] : []),
            ...(readBy ? [readBy] : []),
          ].join(" · ")}
        </Muted>
      </View>
      <Banner testID="post-status">{postStatus(t, post)}</Banner>
      {local && group ? <LocalPostRow groupId={group.id} post={local} last /> : null}
      {post.waitingReason && post.waitingReason !== "match_not_over" ? (
        <Muted testID="post-reason">{t(`publicPosts.reasons.${post.waitingReason}`)}</Muted>
      ) : null}
      {post.pending ? (
        <Muted>{t(readBy ? "publicPosts.pendingInside" : "publicPosts.pending")}</Muted>
      ) : null}
      <Markdown
        source={readableText(t, text.body, post.mentions).text}
        testID="post-body"
        picture={(pictureId) => {
          const picture = post.pictures.find((p) => p.id === pictureId);
          return picture ? <TextPicture picture={picture} /> : null;
        }}
      />
      {post.pictures.length > 0 ? (
        <Section title={t("publicPosts.pictures.title")} testID="post-pictures">
          {post.pictures.map((picture) => (
            <OnePicture key={picture.id} post={post} picture={picture} online={online} />
          ))}
        </Section>
      ) : null}
      {post.wantedReach ? (
        <Muted testID="post-wanted">
          {t("posts.reach.wanted", {
            reach: readByOf({ ...post, reach: post.wantedReach }) ?? t("posts.readBy.public"),
          })}
        </Muted>
      ) : null}
      {post.can.approve && waits ? <Decide post={post} online={online} /> : null}
      {post.can.approve && post.reports.length > 0 ? (
        <Section title={t("publicPosts.reports.title")}>
          <LinkButton
            label={t("protection.openOnWeb")}
            onPress={() => void Linking.openURL(webUrl(`/public-posts/${post.id}`))}
            testID="post-reports-web"
          />
        </Section>
      ) : null}
      {!local &&
      group &&
      kind !== "news" &&
      post.can.submit &&
      (state === "draft" || state === "returned") ? (
        <Button
          label={t("publicPosts.app.change")}
          onPress={() =>
            router.push(editHref(group.id, { id: post.id, kind, activityId: post.activityId }))
          }
          testID="post-edit-open"
        />
      ) : null}
      {post.path ? (
        <LinkButton
          label={t(readBy ? "publicPosts.seeInside" : "publicPosts.seeOnSite")}
          onPress={() =>
            readBy ? router.push(`/posts/${post.id}`) : void Linking.openURL(webUrl(post.path!))
          }
          testID="post-on-site"
        />
      ) : null}
      {(post.can.reaches ?? []).length > 0 ? <ChangeReach post={post} online={online} /> : null}
      {withdraw.isError ? <FormError errors={formErrorsOf(withdraw.error)} /> : null}
      {post.can.withdraw && post.status !== "withdrawn" ? (
        <Button
          kind="danger"
          label={t("publicPosts.withdraw.title")}
          onPress={takeAway}
          disabled={!online}
          busy={withdraw.isPending}
          testID="post-withdraw"
        />
      ) : null}
    </Screen>
  );
}

/** Published as it is on the screen, or sent back with what needs to change. */
function Decide({ post, online }: { post: Post; online: boolean }) {
  const t = useTranslations("publicPosts");
  const theme = useTheme();
  const decide = useDecidePost(post);
  const [confirmed, setConfirmed] = useState<string[]>([]);
  const [message, setMessage] = useState("");
  const [returning, setReturning] = useState(false);
  const others = post.pictures.filter(
    (p) =>
      p.status === "ready" &&
      p.recognisable === "others" &&
      // For more readers also those that are shown to fewer already.
      (p.visibility === "held" || (post.wantedReach != null && p.visibility === "shown")),
  );
  // What somebody says yes to: the wider reach that waits, else the one it has.
  const forSite = (post.wantedReach ?? post.reach ?? "public") === "public";
  return (
    <Section title={t("review.title")} testID="post-review">
      <View style={{ gap: theme.space(3), paddingVertical: theme.space(2) }}>
        <Muted>
          {t(!online ? "app.offlineDecide" : forSite ? "review.text" : "review.textInside")}
        </Muted>
        {others.map((p) => (
          <SwitchField
            key={p.id}
            label={t("review.confirm", { alt: p.alt })}
            value={confirmed.includes(p.id)}
            onChange={(on) =>
              setConfirmed((ids) => (on ? [...ids, p.id] : ids.filter((id) => id !== p.id)))
            }
            name={`confirm-${p.id}`}
          />
        ))}
        {decide.isError ? <FormError errors={formErrorsOf(decide.error)} /> : null}
        <Button
          label={t("publish")}
          onPress={() => decide.mutate({ publish: true, confirmedPictureIds: confirmed })}
          disabled={!online || decide.isPending}
          busy={decide.isPending && decide.variables.publish}
          testID="post-approve"
        />
        {returning ? (
          <TextField
            label={t("review.message")}
            value={message}
            onChange={setMessage}
            multiline
            maxLength={500}
            name="return-message"
          />
        ) : null}
        <Button
          kind="secondary"
          label={t("review.sendBack")}
          onPress={() =>
            returning
              ? decide.mutate({ publish: false, message: message.trim() })
              : setReturning(true)
          }
          disabled={!online || decide.isPending || (returning && !message.trim())}
          busy={decide.isPending && !decide.variables.publish}
          testID="post-return"
        />
      </View>
    </Section>
  );
}

/** Where the text has it; what it waits for and what one can do about it stand below. */
function TextPicture({ picture: { url, width, height, alt } }: { picture: PostPicture }) {
  return url && width && height ? (
    <Image
      source={{ uri: url }}
      cachePolicy="memory"
      accessibilityLabel={alt}
      contentFit="contain"
      style={{ width: "100%", aspectRatio: width / height }}
      testID="text-picture"
    />
  ) : (
    <Muted testID="text-picture">{alt}</Muted>
  );
}

/** A picture on the server: why it is not shown, and what one can do about it. */
function OnePicture({
  post,
  picture,
  online,
}: {
  post: Post;
  picture: PostPicture;
  online: boolean;
}) {
  const t = useTranslations("publicPosts.pictures");
  const tAll = useTranslations();
  const theme = useTheme();
  const change = useChangePicture(post.id);
  const [open, setOpen] = useState(false);
  const { url, width, height } = picture;
  return (
    <View
      style={{ gap: theme.space(2), paddingVertical: theme.space(2) }}
      testID={`picture-${picture.id}`}
    >
      {url && width && height ? (
        <Image
          source={{ uri: url }}
          accessibilityLabel={picture.alt}
          style={{ width: "100%", aspectRatio: width / height, maxHeight: 320 }}
          contentFit="contain"
        />
      ) : null}
      <Body testID="picture-state">{pictureText(tAll, picture)}</Body>
      <Muted>{picture.alt}</Muted>
      {change.isError ? <FormError errors={formErrorsOf(change.error)} /> : null}
      {post.can.edit && picture.status === "ready" ? (
        open ? (
          <ChangePicture
            post={post}
            picture={picture}
            busy={change.isPending}
            online={online}
            onSave={(answers) =>
              change.mutate(
                { pictureId: picture.id, answers: { ...answers, position: picture.position } },
                { onSuccess: () => setOpen(false) },
              )
            }
          />
        ) : (
          <LinkButton
            label={t("change")}
            onPress={() => setOpen(true)}
            testID={`picture-${picture.id}-change`}
          />
        )
      ) : null}
      {post.can.edit ? (
        <Button
          kind="secondary"
          label={t("remove")}
          onPress={() => change.mutate({ pictureId: picture.id, answers: null })}
          disabled={!online || change.isPending}
          testID={`picture-${picture.id}-remove`}
        />
      ) : null}
    </View>
  );
}

function ChangePicture({
  post,
  picture,
  busy,
  online,
  onSave,
}: {
  post: Post;
  picture: PostPicture;
  busy: boolean;
  online: boolean;
  onSave: (answers: PictureAnswersValue) => void;
}) {
  const t = useTranslations("publicPosts.pictures");
  const groupId = post.group?.id ?? null;
  const members = useGroupMembers(groupId).data;
  const permissions = useMyPermissions(post.clubId).data;
  const withoutConsent = useWithoutPhotoConsent(
    groupId ?? "",
    groupId !== null && holds(permissions, "group.consents.read", groupId),
  );
  const [value, setValue] = useState<PictureAnswersValue>({
    recognisable: picture.recognisable,
    personIds: picture.people.map((p) => p.id),
    alt: picture.alt,
    // What is hidden already is gone from the picture; new boxes are added to it.
    masks: [],
  });
  const roster = [
    ...new Map(
      [...(members ?? []).map((m) => m.person), ...picture.people].map((p) => [p.id, p]),
    ).values(),
  ];
  const [asked, setAsked] = useState(false);
  const { url, width, height } = picture;
  const complete =
    value.alt.trim() !== "" && !(value.recognisable === "picked" && value.personIds.length === 0);
  return (
    <>
      <PictureAnswers
        value={value}
        people={{ roster, present: [], withoutConsent }}
        picture={
          url && width && height && picture.masks.length < PUBLIC_MASKS_MAX
            ? { uri: url, width, height }
            : null
        }
        onChange={(part) => setValue((old) => ({ ...old, ...part }))}
        asked={asked}
        testID="change-picture"
      />
      <Button
        label={t("save")}
        onPress={() => {
          setAsked(true);
          if (complete) onSave({ ...value, masks: [...picture.masks, ...value.masks] });
        }}
        disabled={!online}
        busy={busy}
        testID="change-picture-save"
      />
    </>
  );
}
