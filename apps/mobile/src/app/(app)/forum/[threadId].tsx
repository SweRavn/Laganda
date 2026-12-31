// SPDX-License-Identifier: AGPL-3.0-only
// One question, wish or piece of news with its answers (P3.42 part B), and
// one's own answer below. A wish's votes are a number: nobody sees whose.
import { router } from "expo-router";
import { View } from "react-native";
import { useTranslations } from "use-intl";

import {
  type AnyForum,
  type PostAction,
  useForumDraft,
  useForumPostAction,
  useForumThread,
  useForumVote,
  useSendForumDraft,
} from "../../../api/forum.ts";
import { useForumOf } from "../../../api/forums.ts";
import { DataAge } from "../../../components/data-age.tsx";
import { ErrorView } from "../../../components/error-view.tsx";
import { FormError, formErrorsOf, useOnline } from "../../../components/form.tsx";
import {
  ForumFields,
  ForumStopped,
  isComplete,
  PostView,
  saySo,
} from "../../../components/forum.tsx";
import { useIdParam } from "../../../components/route-id.ts";
import {
  Body,
  Button,
  Heading,
  LinkButton,
  Loading,
  Muted,
  Screen,
  Section,
} from "../../../components/ui.tsx";
import NotFound from "../../+not-found.tsx";

export default function ForumThreadScreen() {
  const threadId = useIdParam("threadId");
  return threadId ? <Thread threadId={threadId} /> : <NotFound />;
}

function Thread({ threadId }: { threadId: string }) {
  const t = useTranslations("forum");
  const all = useTranslations();
  const online = useOnline();
  const query = useForumThread(threadId);
  const forum = useForumOf(query.data?.pages[0]?.forumId);
  const vote = useForumVote(threadId);
  const action = useForumPostAction(threadId);
  const pages = query.data?.pages.filter((page) => page !== null) ?? [];
  const [thread] = pages;
  if (query.data && !thread && !query.isFetching) return <NotFound />;
  if (!thread) {
    return query.isError ? (
      <Screen>
        <ErrorView error={query.error} onRetry={() => void query.refetch()} />
      </Screen>
    ) : (
      <Loading label={all("common.loading")} />
    );
  }
  const { helpedPost } = thread;
  const answers = pages.flatMap((page) => page.posts).filter((post) => post.id !== helpedPost?.id);
  const asked = thread.kind === "question" && thread.mine;
  const act = (what: PostAction) =>
    action.mutate(what, {
      onSuccess: () => {
        if (what.kind === "report") saySo(t("done.reported"));
        if (what.kind === "hideAuthor") {
          saySo(t("done.hidden"));
          // The question itself may be theirs.
          if (what.postId === threadId) router.back();
        }
      },
    });
  return (
    <Screen
      testID="forum-thread-screen"
      refreshing={query.isRefetching && !query.isFetchingNextPage}
      onRefresh={() => void query.refetch()}
    >
      <View>
        <Heading>{thread.title ?? t("noTitle")}</Heading>
        <Muted>{t(`kinds.${thread.kind}`)}</Muted>
        {forum && "name" in forum ? (
          <LinkButton
            label={forum.name}
            onPress={() => router.push(`/forums/${forum.id}`)}
            testID="forum-of-thread"
          />
        ) : null}
        <PostView post={thread.opening} onAction={act} />
      </View>
      <FormError errors={formErrorsOf(action.error ?? vote.error)} />
      {thread.kind === "wish" ? (
        <View style={{ gap: 8 }}>
          <Body style={{ fontWeight: "600" }}>{t("votes", { count: thread.votes })}</Body>
          {!forum || forum.stop || thread.opening.state === "deleted" ? null : (
            <Button
              kind={thread.voted ? "secondary" : "primary"}
              label={t(thread.voted ? "vote.take" : "vote.give")}
              disabled={!online}
              onPress={() => vote.mutate(!thread.voted)}
              testID="forum-vote"
            />
          )}
          <Muted>{t("vote.help")}</Muted>
        </View>
      ) : null}
      {helpedPost ? (
        <Section title={t("helped.title")} testID="forum-helped-answer">
          <PostView post={helpedPost} onAction={act} {...(asked ? { mark: "not" as const } : {})} />
        </Section>
      ) : null}
      <Section title={t("answers", { count: thread.replies })} testID="forum-answers">
        {answers.map((post) => (
          <PostView
            key={post.id}
            post={post}
            onAction={act}
            {...(asked && !post.mine ? { mark: "helped" as const } : {})}
          />
        ))}
      </Section>
      {query.hasNextPage ? (
        <LinkButton
          label={t("moreAnswers")}
          onPress={() => void query.fetchNextPage()}
          testID="forum-more-answers"
        />
      ) : null}
      {!forum ? null : forum.stop ? (
        <ForumStopped forum={forum} />
      ) : (
        <Answer forum={forum} threadId={threadId} />
      )}
      <DataAge updatedAt={query.dataUpdatedAt} />
    </Screen>
  );
}

function Answer({ forum, threadId }: { forum: AnyForum; threadId: string }) {
  const t = useTranslations("forum");
  const offline = useTranslations("mobile")("needsConnection");
  const online = useOnline();
  const writing = useForumDraft(threadId, forum);
  const send = useSendForumDraft(forum, writing, threadId);
  return (
    <>
      <ForumFields forum={forum} label={t("write.answer")} writing={writing} />
      <FormError errors={formErrorsOf(send.error)} />
      {online ? null : <Muted>{offline}</Muted>}
      <Button
        label={t("write.sendAnswer")}
        disabled={!online || !isComplete(forum, writing.draft)}
        busy={send.isPending}
        onPress={() => send.mutate(undefined, { onSuccess: () => saySo(t("done.answered")) })}
        testID="forum-send"
      />
    </>
  );
}
