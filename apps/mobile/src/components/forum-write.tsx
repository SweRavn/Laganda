// SPDX-License-Identifier: AGPL-3.0-only
// A new thread in a forum (P3.42): first what it is about, then the help
// pages and the threads that are like it, and only below them the rest. What
// is typed stays on the phone until it has been sent.
import { helpLike } from "@laganda/help";
import { FORUM_TITLE_MAX, forumAlikeWords } from "@laganda/shared";
import { useQuery } from "@tanstack/react-query";
import { router } from "expo-router";
import { useState } from "react";
import { useLocale, useTranslations } from "use-intl";

import {
  type AnyForum,
  type ForumDraft,
  useForumDraft,
  useForumSearch,
  useSendForumDraft,
} from "../api/forum.ts";
import { helpIndexQuery } from "../api/help.ts";
import { Choice, DraftTextField, FormError, formErrorsOf, useOnline } from "./form.tsx";
import { ForumElsewhere, ForumFields, isComplete, saySo, ThreadRow } from "./forum.tsx";
import { helpHref } from "./help.tsx";
import { Body, Button, Heading, LinkButton, Muted, Row, Screen, Section } from "./ui.tsx";

type Kind = ForumDraft["kind"];

export function WriteThread({
  forum,
  kinds,
  draftKey,
}: {
  forum: AnyForum;
  kinds: readonly Kind[];
  /** Where the draft is on the phone: one for each forum. */
  draftKey: string;
}) {
  const t = useTranslations("forum");
  const app = useTranslations("appForums");
  const offline = useTranslations("mobile")("needsConnection");
  const online = useOnline();
  const writing = useForumDraft(draftKey, forum);
  const { draft, change } = writing;
  const send = useSendForumDraft(forum, writing);
  const title = draft.title.trim();
  // A draft that has a text was past the first step.
  const [step, setStep] = useState<"title" | "text">(title && draft.body ? "text" : "title");
  if (step === "title" || !title) {
    return (
      <Screen testID="forum-new-heading">
        <ForumElsewhere />
        <Choice
          label={t("new.kind")}
          name="forum-new-kind"
          options={kinds.map((k) => ({
            value: k,
            label: k === "conversation" ? app("new.conversation") : t(`new.${k}`),
          }))}
          value={draft.kind}
          onChange={(kind) => change({ kind })}
        />
        <DraftTextField
          label={t("new.heading")}
          hint={t("new.headingHelp")}
          name="title"
          maxLength={FORUM_TITLE_MAX}
          value={draft.title}
          onChange={(text) => change({ title: text })}
        />
        <Button
          label={t("new.next")}
          disabled={!title}
          onPress={() => setStep("text")}
          testID="forum-next"
        />
      </Screen>
    );
  }
  return (
    <Screen testID="forum-new-text">
      <Heading>{title}</Heading>
      <LinkButton label={t("new.change")} onPress={() => setStep("title")} testID="forum-change" />
      <Alike forum={forum} title={title} />
      <ForumFields forum={forum} label={t("write.body")} writing={writing} />
      <FormError errors={formErrorsOf(send.error)} />
      {online ? null : <Muted>{offline}</Muted>}
      <Button
        label={
          draft.kind === "conversation"
            ? app("new.send")
            : t(draft.kind === "wish" ? "write.sendWish" : "write.sendQuestion")
        }
        disabled={!online || !isComplete(forum, draft)}
        busy={send.isPending}
        onPress={() =>
          send.mutate(undefined, {
            onSuccess: ({ threadId }) => {
              router.replace(`/forum/${threadId}`);
              saySo(draft.kind === "conversation" ? app("done.started") : t("done.asked"));
            },
          })
        }
        testID="forum-send"
      />
    </Screen>
  );
}

/** What may already answer the question, before it is sent. */
function Alike({ forum, title }: { forum: AnyForum; title: string }) {
  const t = useTranslations("forum.alike");
  const locale = useLocale();
  // The help is about the product, as only that forum is.
  const index = useQuery({ ...helpIndexQuery(locale), enabled: forum.kind !== "subject" }).data;
  const threads = useForumSearch(forum.id, title, true);
  const pages =
    index && forum.kind !== "subject" ? helpLike(index, forumAlikeWords(title)).slice(0, 4) : [];
  const like = threads.data?.items ?? [];
  return (
    <>
      <Heading level={2}>{t("title")}</Heading>
      {threads.isSuccess && pages.length + like.length === 0 ? <Body>{t("none")}</Body> : null}
      {pages.length > 0 ? (
        <Section title={t("help")} testID="forum-alike-help">
          {pages.map((page, i) => (
            <Row
              key={page.id}
              last={i === pages.length - 1}
              onPress={() => router.push(helpHref(page.id))}
            >
              <Body>{page.title}</Body>
              <Muted>{page.summary}</Muted>
            </Row>
          ))}
        </Section>
      ) : null}
      {like.length > 0 ? (
        <Section title={t("threads")} testID="forum-alike-threads">
          {like.map((thread, i) => (
            <ThreadRow key={thread.id} thread={thread} last={i === like.length - 1} />
          ))}
        </Section>
      ) : null}
    </>
  );
}
