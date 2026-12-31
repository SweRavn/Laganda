// SPDX-License-Identifier: AGPL-3.0-only
// The chat for a forum's members (P3.42 part C2, docs/dpia-forum.md section
// 10): what one should know before joining, then the messages. Whoever stops
// being able to read it is told, and what the phone had of it is gone. It is
// turned on and off on the web.
import { router, Stack } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { useTranslations } from "use-intl";

import { readsChat } from "../../../../api/forum-cache.ts";
import { useForumChatStep } from "../../../../api/forum-chat.ts";
import { useSubjectForum } from "../../../../api/forums.ts";
import { ErrorView } from "../../../../components/error-view.tsx";
import { FormError, formErrorsOf, useOnline } from "../../../../components/form.tsx";
import { saySo } from "../../../../components/forum.tsx";
import {
  AboutForumChat,
  BeforeJoining,
  ForumChatMessages,
  ForumChatStopped,
  TurnForumChat,
} from "../../../../components/forum-chat.tsx";
import { HelpButton } from "../../../../components/help.tsx";
import { useIdParam } from "../../../../components/route-id.ts";
import { Body, Button, LinkButton, Loading, Muted, Screen } from "../../../../components/ui.tsx";
import { useSession } from "../../../../state/session.tsx";
import NotFound from "../../../+not-found.tsx";

export default function ForumChatScreen() {
  const forumId = useIdParam("forumId");
  // Nobody reads or writes there for a child.
  const { viewingAs } = useSession();
  return forumId && viewingAs === null ? <ForumChat forumId={forumId} /> : <NotFound />;
}

function ForumChat({ forumId }: { forumId: string }) {
  const all = useTranslations();
  const t = useTranslations("appForums.chat");
  const online = useOnline();
  const query = useSubjectForum(forumId);
  const step = useForumChatStep(forumId);
  const [about, setAbout] = useState(false);
  /** One has read it here, and the server says that one no longer does. */
  const [shut, setShut] = useState(false);
  const [hasRead, setHasRead] = useState(false);
  const forum = query.data;
  const reads = readsChat(forum);
  if (reads && !hasRead) setHasRead(true);
  if (forum === undefined) {
    return query.isError ? (
      <Screen>
        <ErrorView error={query.error} onRetry={() => void query.refetch()} />
      </Screen>
    ) : (
      <Loading label={all("common.loading")} />
    );
  }
  const left = step.variables?.kind === "leave" && !step.isError;
  const closed = shut || (hasRead && !reads && !left);
  const chat = forum?.chat;
  // Nothing says that there is, or was, a chat where one is no member.
  if (!closed && (forum === null || chat === undefined)) {
    return query.isFetching ? <Loading label={all("common.loading")} /> : <NotFound />;
  }

  const toForum = () => router.replace(forum ? `/forums/${forumId}` : "/forums");
  const header = (
    <Stack.Screen
      options={{
        ...(forum ? { title: forum.name } : {}),
        headerRight: () => (
          <View style={{ flexDirection: "row", alignItems: "center" }}>
            {reads && !shut ? (
              <LinkButton
                label={about ? t("back") : all("forums.chat.about")}
                onPress={() => setAbout(!about)}
                testID="forum-chat-about"
              />
            ) : null}
            <HelpButton topic="forums.chat" />
          </View>
        ),
      }}
    />
  );

  if (forum && chat && reads && !shut) {
    return (
      <>
        {header}
        {about ? (
          <AboutForumChat
            forum={forum}
            chat={chat}
            step={step}
            onLeave={() =>
              step.mutate(
                { kind: "leave" },
                {
                  onSuccess: () => {
                    setAbout(false);
                    saySo(t("done.left"));
                  },
                },
              )
            }
          />
        ) : (
          <ForumChatMessages
            forum={forum}
            stop={chat.stop}
            onClosed={() => {
              setShut(true);
              void query.refetch();
            }}
          />
        )}
      </>
    );
  }
  const joins = chat?.on && !chat.joined && chat.stop !== "protected";
  return (
    <Screen
      testID="forum-chat-outside"
      refreshing={query.isRefetching}
      onRefresh={() => void query.refetch()}
    >
      {header}
      {closed ? <Body testID="forum-chat-closed">{t("closed")}</Body> : null}
      {forum && !joins && !reads ? (
        <ForumChatStopped forum={forum} stop={chat ? (chat.stop ?? "chat_off") : "not_member"} />
      ) : null}
      {forum && joins ? (
        <>
          <BeforeJoining />
          <FormError errors={formErrorsOf(step.error)} />
          {online ? null : <Muted>{all("mobile.needsConnection")}</Muted>}
          <Button
            label={all("forums.chat.join")}
            disabled={!online}
            busy={step.isPending}
            onPress={() =>
              step.mutate(
                { kind: "join" },
                {
                  onSuccess: () => {
                    setShut(false);
                    saySo(t("done.joined"));
                  },
                },
              )
            }
            testID="forum-chat-join"
          />
        </>
      ) : null}
      {reads ? (
        // The forum says that one is in it after all.
        <Button
          label={t("refused.again")}
          onPress={() => setShut(false)}
          testID="forum-chat-again"
        />
      ) : null}
      {forum ? <TurnForumChat forum={forum} /> : null}
      <LinkButton
        label={forum ? t("forum") : all("appForums.title")}
        onPress={toForum}
        testID="forum-chat-to-forum"
      />
    </Screen>
  );
}
