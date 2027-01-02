// SPDX-License-Identifier: AGPL-3.0-only
// The forum (P3.42 part B, docs/dpia-forum.md) as the app shows it: threads,
// posts, and the fields of what one writes. An author is a name and a club,
// and leads nowhere (F5). One's own posts are changed on the web.
import type { MessageKey } from "@laganda/i18n";
import { FORUM_BODY_MAX, FORUM_GROUNDS, pictureReferences } from "@laganda/shared";
import { Image } from "expo-image";
import { router } from "expo-router";
import { type ReactNode, useState } from "react";
import { Alert, Linking, Pressable, View } from "react-native";
import { useTranslations } from "use-intl";

import type {
  AnyForum,
  ForumPost,
  ForumThreadSummary,
  PostAction,
  useForumDraft,
} from "../api/forum.ts";
import { useFormatter } from "../i18n/use-formatter.ts";
import { useTheme } from "../theme.ts";
import { webUrl } from "../web-url.ts";
import { pictureKey } from "./blog.tsx";
import { Choice, SwitchField } from "./form.tsx";
import { Markdown } from "./markdown.tsx";
import { TextEditorField } from "./text-editor.tsx";
import { Body, Button, LinkButton, Muted, Row, Section } from "./ui.tsx";

export const openMyForum = () => void Linking.openURL(webUrl("/forum/mine"));

type AuthorOf = Pick<ForumPost, "author" | "mine"> & { official?: boolean };

/** Whoever wrote it, as everybody sees them. */
export function useAuthor() {
  const t = useTranslations("forum");
  return ({ official, author, mine }: AuthorOf) => {
    if (official) return t("official");
    if (!author) return mine ? t("you") : t("noName");
    return author.club ? t("byline", { name: author.name, club: author.club }) : author.name;
  };
}

export function ThreadRow({ thread, last }: { thread: ForumThreadSummary; last: boolean }) {
  const t = useTranslations("forum");
  const format = useFormatter();
  const title = thread.title ?? t("noTitle");
  const facts = [
    t(`kinds.${thread.kind}`),
    ...(thread.kind === "wish" ? [t("votes", { count: thread.votes })] : []),
    t("answers", { count: thread.replies }),
    ...(thread.helped ? [t("hasHelped")] : []),
    format.dateTime(new Date(thread.lastPostAt), { dateStyle: "medium" }),
  ].join(" · ");
  return (
    <Row
      last={last}
      onPress={() => router.push(`/forum/${thread.id}`)}
      accessibilityLabel={`${title}. ${facts}`}
      testID={`forum-thread-${thread.id}`}
    >
      <Body style={{ fontWeight: "600" }}>{title}</Body>
      <Muted>{facts}</Muted>
    </Row>
  );
}

function Picture({ picture: p, alt }: { picture: ForumPost["pictures"][number]; alt?: string }) {
  const t = useTranslations("forum.pictures");
  const { urls } = p;
  if (!urls) return <Muted>{t(p.status === "failed" ? "failed" : "processing")}</Muted>;
  return (
    <Pressable
      onPress={() => void Linking.openURL(urls.large)}
      accessibilityRole="imagebutton"
      accessibilityLabel={alt || p.alt || t("none")}
      accessibilityHint={t("open")}
      testID="forum-picture"
    >
      <Image
        source={{ uri: urls.large, cacheKey: pictureKey(urls.large) }}
        // In memory only: it goes when the post does.
        cachePolicy="memory"
        contentFit="contain"
        style={{ width: "100%", aspectRatio: (p.width ?? 4) / (p.height ?? 3), borderRadius: 6 }}
      />
    </Pressable>
  );
}

/** The text with its pictures where it has them, the others after it. */
function PostText({ post }: { post: ForumPost }) {
  const body = post.body ?? "";
  const inText = new Set(pictureReferences(body).map((p) => p.id));
  return (
    <>
      <Markdown
        source={body}
        picture={(id, alt) => {
          const picture = post.pictures.find((p) => p.id === id);
          return picture ? <Picture picture={picture} alt={alt} /> : null;
        }}
      />
      {post.pictures
        .filter((p) => !inText.has(p.id))
        .map((p) => (
          <Picture key={p.id} picture={p} />
        ))}
    </>
  );
}

export function PostView({
  post,
  mark,
  onAction,
}: {
  post: ForumPost;
  /** The reader asked: that this helped, or no longer does. */
  mark?: "helped" | "not";
  onAction: (action: PostAction) => void;
}) {
  const t = useTranslations("forum");
  const format = useFormatter();
  const theme = useTheme();
  const author = useAuthor();
  const [open, setOpen] = useState(false);
  const shown = post.state === "shown";
  const others = shown && !post.mine && !post.official;
  const report = (ground: (typeof FORUM_GROUNDS)[number]) => {
    setOpen(false);
    onAction({ kind: "report", postId: post.id, ground });
  };
  return (
    <View
      style={{ gap: theme.space(2), paddingVertical: theme.space(3) }}
      testID={`forum-post-${post.id}`}
    >
      {post.state === "deleted" ? null : (
        <Muted>
          {[
            ...(shown || post.body !== null ? [author(post)] : []),
            format.dateTime(new Date(post.at), { dateStyle: "medium", timeStyle: "short" }),
            ...(post.editedAt ? [t("edited")] : []),
          ].join(" · ")}
        </Muted>
      )}
      {shown ? null : (
        <Muted>
          {post.state === "deleted" || post.state === "muted"
            ? t(`state.${post.state}`)
            : post.mine
              ? t("state.hiddenMine")
              : t("state.hidden", { ground: t(`grounds.${post.hiddenGround ?? "other"}`) })}
        </Muted>
      )}
      {post.body === null ? null : <PostText post={post} />}
      {mark && shown ? (
        <Button
          kind="secondary"
          label={t(mark === "helped" ? "helped.mark" : "helped.unmark")}
          onPress={() => onAction({ kind: "helped", postId: mark === "helped" ? post.id : null })}
          testID={`forum-helped-${post.id}`}
        />
      ) : null}
      {others ? (
        <LinkButton
          label={t("post.actions")}
          accessibilityLabel={`${t("post.actions")}, ${author(post)}`}
          onPress={() => setOpen(!open)}
          testID={`forum-more-${post.id}`}
        />
      ) : null}
      {others && open ? (
        <View style={{ gap: theme.space(2) }} testID="forum-report">
          <Body style={{ fontWeight: "600" }}>{t("report.title")}</Body>
          <Muted>{t("report.text")}</Muted>
          {FORUM_GROUNDS.map((ground) => (
            <Button
              key={ground}
              kind="secondary"
              label={t(`grounds.${ground}`)}
              onPress={() => report(ground)}
              testID={`forum-report-${ground}`}
            />
          ))}
          <Muted>{t("post.hideAuthorText")}</Muted>
          <Button
            kind="secondary"
            label={t("post.hideAuthor")}
            onPress={() => onAction({ kind: "hideAuthor", postId: post.id })}
            testID="forum-hide-author"
          />
        </View>
      ) : null}
      {post.mine && !post.official && post.state !== "deleted" ? (
        <LinkButton
          label={t("post.edit")}
          onPress={() => void Linking.openURL(webUrl(`/forum/mine/${post.id}`))}
          testID={`forum-edit-${post.id}`}
        />
      ) : null}
    </View>
  );
}

/** What belongs elsewhere (R2), beside every place where one writes. */
export function ForumElsewhere() {
  const t = useTranslations("forum");
  return (
    <View>
      <Body>{t("support")}</Body>
      <LinkButton label={t("supportLink")} onPress={() => router.push("/support")} />
    </View>
  );
}

/** Why one cannot write; null when one can. */
export function ForumStopped({ forum }: { forum: AnyForum }) {
  const t = useTranslations("forum.stops");
  const states = useTranslations("appForums.states");
  if (!forum.stop) return null;
  // A forum on another subject says who closed it, or what it waits for.
  const state = forum.stop === "closed" && "state" in forum ? forum.state : "open";
  return (
    <View testID="forum-stopped">
      <Body>{state === "open" ? t(forum.stop) : states(state)}</Body>
      {forum.stop === "shut_out" ? <LinkButton label={t("why")} onPress={openMyForum} /> : null}
    </View>
  );
}

const SAME = ["children", "kind", "sensitive", "pictures", "legal"].map(
  (rule) => `forum.rules.${rule}`,
);
/**
 * The rules by kind of forum, in the web's order. Some come with version 2 of
 * them (FORUM_RULES_VERSION); until every text is there, none can be accepted.
 */
export const FORUM_RULES = {
  product: ["forum.rules.about", ...SAME, "forum.rules.moderators", "forum.rules.name"],
  subject: [
    "forums.rules.about",
    ...SAME,
    "forums.rules.moderators",
    "forum.rules.name",
    "forums.rules.members",
  ],
} as const satisfies Record<string, readonly string[]>;

/** Read and accepted before the first post, and again when they have changed. */
export function ForumRules({
  kind,
  accepts,
  onAccept,
}: {
  kind: keyof typeof FORUM_RULES;
  accepts: boolean;
  onAccept: (accepts: boolean) => void;
}) {
  const all = useTranslations();
  const rules = FORUM_RULES[kind] as readonly MessageKey[];
  return (
    <Section title={all("forum.rules.title")} testID="forum-rules">
      {rules.every((rule) => all.has(rule)) ? (
        <>
          {rules.map((rule) => (
            <Row key={rule}>
              <Body>{all(rule)}</Body>
            </Row>
          ))}
          <Row last>
            <SwitchField
              label={all("forum.rules.accept")}
              name="forum-accept-rules"
              value={accepts}
              onChange={onAccept}
            />
          </Row>
        </>
      ) : (
        // Never accepted unread.
        <Row last>
          <Body>{all("appForums.rulesOnWeb")}</Body>
        </Row>
      )}
    </Section>
  );
}

/** The text, the club it is from, who sees it, and the rules the first time (R6). */
export function ForumFields({
  forum,
  label,
  writing: { draft, change },
}: {
  forum: AnyForum;
  label: string;
  writing: ReturnType<typeof useForumDraft>;
}): ReactNode {
  const t = useTranslations("forum");
  const tPlain = useTranslations("trainingProgrammes.app");
  const club = forum.clubs.find((c) => c.id === draft.clubId) ?? forum.clubs[0];
  return (
    <>
      <ForumElsewhere />
      <Body>{t("write.careful")}</Body>
      <TextEditorField
        label={label}
        name="body"
        maxLength={FORUM_BODY_MAX}
        value={draft.body}
        onChange={(body) => change({ body })}
        hint={t("write.kept")}
        plainHint={tPlain("textHint")}
      />
      <Muted>{t("write.picturesOnWeb")}</Muted>
      {forum.clubs.length > 1 && club ? (
        <Choice
          label={t("write.club")}
          name="club"
          options={forum.clubs.map((c) => ({ value: c.id, label: c.name }))}
          value={club.id}
          onChange={(clubId) => change({ clubId })}
        />
      ) : null}
      {club ? <Muted>{t("write.shown", { club: club.name })}</Muted> : null}
      {forum.rulesAccepted ? null : (
        <ForumRules
          kind={forum.kind === "subject" ? "subject" : "product"}
          accepts={draft.accepts}
          onAccept={(accepts) => change({ accepts })}
        />
      )}
    </>
  );
}

/** Whether the draft can be sent, but for a title. */
export const isComplete = (forum: AnyForum, draft: { body: string; accepts: boolean }): boolean =>
  draft.body.trim() !== "" && (forum.rulesAccepted || draft.accepts);

/** Said once, and in the way of nothing. */
export const saySo = (text: string) => Alert.alert(text);
