// SPDX-License-Identifier: AGPL-3.0-only
// The parts of the chat for a forum's members (P3.42 part C2). Text only (G5);
// an author is a name and a club and leads nowhere (F5); how many or who is in
// the chat, who has read and who is writing is shown nowhere (G4). What is
// written goes through the outbox: without coverage it waits below the others.
import { enumKey } from "@laganda/i18n";
import {
  FORUM_CHAT_MESSAGE_MAX,
  FORUM_CHAT_STOPS,
  FORUM_GROUNDS,
  FORUM_RULES_VERSION,
  type ForumChat,
  type ForumChatMessage,
  type ForumChatStop,
  type SubjectForum,
} from "@laganda/shared";
import { useQueryClient } from "@tanstack/react-query";
import { router } from "expo-router";
import { useEffect, useState } from "react";
import {
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Linking,
  Platform,
  Pressable,
  View,
} from "react-native";
import { useTranslations } from "use-intl";

import { type PostAction, useForumDraft, useForumPostAction } from "../api/forum.ts";
import { chatDraftKey } from "../api/forum-cache.ts";
import {
  useForumChat,
  type useForumChatStep,
  useOwnForumChatMessage,
  useReadForumChat,
  useRefusedChatMessages,
} from "../api/forum-chat.ts";
import type { RefusedChatMessage } from "../api/forum-chat-outbox.ts";
import {
  dismissOutboxFailures,
  type OutboxWrite,
  useOutbox,
  usePendingWrites,
} from "../api/outbox.ts";
import { toServerTime } from "../api/server-clock.ts";
import { useFormatter } from "../i18n/use-formatter.ts";
import { useSession } from "../state/session.tsx";
import { useTheme } from "../theme.ts";
import { webUrl } from "../web-url.ts";
import { DataAge } from "./data-age.tsx";
import { ErrorView } from "./error-view.tsx";
import { FormError, formErrorsOf, SwitchField, useOnline } from "./form.tsx";
import { ForumElsewhere, ForumRules, openMyForum, saySo, useAuthor } from "./forum.tsx";
import { Text, TextInput } from "./text.tsx";
import { Body, Button, LinkButton, Loading, Muted, Row, Screen, Section } from "./ui.tsx";

type Waiting = Extract<OutboxWrite, { kind: "forumChatMessage" }>;

// --- The way there --------------------------------------------------------------------------

/** On the forum's screen, for its members where there is a chat. */
export function ForumChatRow({ forum }: { forum: SubjectForum }) {
  const t = useTranslations("forums.chat.row");
  const title = useTranslations("forums.chat")("title");
  const { chat } = forum;
  if (!chat) return null;
  if (!chat.on) return <TurnForumChat forum={forum} />;
  const state = t(chat.joined ? (chat.unread ? "unread" : "joined") : "outside");
  return (
    <Section testID="forum-chat">
      <Row
        last
        onPress={() => router.push(`/forums/${forum.id}/chat`)}
        accessibilityLabel={`${title}. ${state}`}
        testID="forum-chat-row"
      >
        <Body style={{ fontWeight: "600" }}>{title}</Body>
        {chat.joined && chat.unread ? (
          <Body style={{ fontWeight: "600" }}>{`● ${state}`}</Body>
        ) : (
          <Muted>{state}</Muted>
        )}
      </Row>
    </Section>
  );
}

/** Turning it on or off is done on the web, as the rest of moderating (G2). */
export function TurnForumChat({ forum }: { forum: SubjectForum }) {
  const all = useTranslations();
  const t = useTranslations("appForums");
  const on = forum.chat?.on ?? false;
  // An open forum has none (G1), nor can one that is closed get one.
  if (!forum.moderates || (!on && (forum.entry === "open" || forum.state !== "open"))) return null;
  return (
    <View>
      <LinkButton
        label={on ? t("chat.turn.onOrOff") : all("forums.chat.turn.on")}
        onPress={() => void Linking.openURL(webUrl(`/forums/${forum.id}/moderate`))}
        testID="forum-chat-turn"
      />
      <Muted>{t("startHint")}</Muted>
    </View>
  );
}

/** Why one cannot write, or read; one that this version does not know is "closed". */
export function ForumChatStopped({ forum, stop }: { forum: SubjectForum; stop: ForumChatStop }) {
  const all = useTranslations();
  const t = useTranslations("appForums");
  return (
    <View testID="forum-chat-stopped">
      <Body>
        {stop === "closed" && forum.state !== "open"
          ? t(`states.${forum.state}`)
          : all(`forums.chat.stops.${FORUM_CHAT_STOPS.includes(stop) ? stop : "closed"}`)}
      </Body>
      {stop === "shut_out" ? (
        <LinkButton label={all("forum.stops.why")} onPress={openMyForum} />
      ) : null}
    </View>
  );
}

const BEFORE = ["readers", "shown", "quiet", "kept", "moderators"] as const;

/** What one should know before joining, and can read again afterwards. */
export function BeforeJoining() {
  const t = useTranslations("forums.chat");
  return (
    <>
      <Section title={t("title")} testID="forum-chat-before">
        {BEFORE.map((text, i) => (
          <Row key={text} last={i === BEFORE.length - 1}>
            <Body>{t(`before.${text}`)}</Body>
          </Row>
        ))}
      </Section>
      <ForumElsewhere />
    </>
  );
}

/** The same texts, one's notices, and the way out. */
export function AboutForumChat({
  forum,
  chat,
  step,
  onLeave,
}: {
  forum: SubjectForum;
  chat: ForumChat;
  step: ReturnType<typeof useForumChatStep>;
  onLeave: () => void;
}) {
  const all = useTranslations();
  const t = useTranslations("appForums.chat");
  const online = useOnline();
  // The switch is where it was put while the server is told.
  const notices =
    step.isPending && step.variables.kind === "notices" ? step.variables.on : chat.notices;
  return (
    <Screen testID="forum-chat-about-screen">
      <BeforeJoining />
      <FormError errors={formErrorsOf(step.error)} />
      {online ? null : <Muted>{all("mobile.needsConnection")}</Muted>}
      <Section>
        <Row last>
          <SwitchField
            label={all("forums.chat.notices.label")}
            name="forum-chat-notices"
            value={notices}
            onChange={(on) => {
              if (online && !step.isPending) step.mutate({ kind: "notices", on });
            }}
          />
          <Muted>{all("forums.chat.notices.hint")}</Muted>
        </Row>
      </Section>
      <TurnForumChat forum={forum} />
      <View>
        <LinkButton label={all("forum.mine.title")} onPress={openMyForum} testID="forum-mine" />
        <Muted>{all("forum.mine.onWeb")}</Muted>
      </View>
      <Button
        kind="secondary"
        label={all("forums.chat.leave.open")}
        disabled={!online || step.isPending}
        onPress={() =>
          Alert.alert(t("leave.title"), t("leave.text"), [
            { text: all("mobile.cancelAction"), style: "cancel" },
            { text: t("leave.yes"), style: "destructive", onPress: onLeave },
          ])
        }
        testID="forum-chat-leave"
      />
    </Screen>
  );
}

// --- The messages ---------------------------------------------------------------------------

type Item =
  | { kind: "message"; id: string; message: ForumChatMessage }
  | { kind: "waiting"; id: string; write: Waiting }
  | { kind: "refused"; id: string; refused: RefusedChatMessage };

/**
 * Whether it has arrived although no answer has come: the message then comes
 * back live, or is read, before the outbox knows.
 */
const hasArrived = (write: Waiting, items: readonly ForumChatMessage[]): boolean => {
  const madeAt = toServerTime(write.madeAt);
  return items.some((m) => m.mine && m.body === write.message.body && m.at >= madeAt);
};

export function ForumChatMessages({
  forum,
  stop,
  onClosed,
}: {
  forum: SubjectForum;
  stop: ForumChatStop | null;
  onClosed: () => void;
}) {
  const all = useTranslations();
  const t = useTranslations("appForums.chat");
  const theme = useTheme();
  const client = useQueryClient();
  const { personId } = useSession();
  const online = useOnline();
  const outbox = useOutbox();
  const { query, connected, shown, readOne, readOlder, readingOlder } = useForumChat(
    forum.id,
    onClosed,
  );
  const writing = useForumDraft(chatDraftKey(forum.id), forum);
  const own = useOwnForumChatMessage();
  const action = useForumPostAction(forum.id);
  const { refused, forget } = useRefusedChatMessages(forum.id);
  const [open, setOpen] = useState<string | null>(null);
  const [changing, setChanging] = useState<{ id: string; text: string } | null>(null);
  const [rules, setRules] = useState(false);
  const { draft, change, clear } = writing;

  const messages = query.data?.items ?? [];
  const waiting = usePendingWrites().filter(
    (w): w is Waiting => w.kind === "forumChatMessage" && w.forumId === forum.id,
  );
  // Accepted with a message that waits, they are not asked about again.
  const accepted =
    forum.rulesAccepted ||
    draft.accepts ||
    waiting.some((w) => w.message.acceptRules === FORUM_RULES_VERSION);
  // The newest first: the list is upside down.
  const items: Item[] = [
    ...messages.map((message) => ({ kind: "message" as const, id: message.id, message })),
    ...refused.map((r) => ({ kind: "refused" as const, id: r.clientId, refused: r })),
    ...waiting
      .filter((write) => !hasArrived(write, messages))
      .map((write) => ({ kind: "waiting" as const, id: write.message.clientId, write })),
  ].reverse();

  useReadForumChat(forum.id, messages.at(-1), shown && online);
  const gone = query.data === null && !query.isFetching;
  useEffect(() => {
    if (gone) onClosed();
  }, [gone, onClosed]);

  const post = (clientId: string, body: string) =>
    outbox({
      kind: "forumChatMessage",
      me: personId ?? "",
      forumId: forum.id,
      message: {
        clientId,
        body,
        ...(forum.rulesAccepted ? {} : { acceptRules: FORUM_RULES_VERSION }),
      },
    });
  const again = (r: RefusedChatMessage) => {
    drop(r);
    // Under the same ID: the first may have arrived.
    post(r.clientId, r.body);
  };
  const drop = (r: RefusedChatMessage) => {
    forget(r.clientId);
    dismissOutboxFailures(client, (failure) => failure.key === r.key);
  };
  const send = () => {
    if (changing) {
      const { id, text } = changing;
      own.mutate(
        { kind: "change", messageId: id, body: text.trim() },
        {
          onSuccess: () => {
            setChanging(null);
            readOne(id);
          },
        },
      );
      return;
    }
    post(draft.clientId, draft.body.trim());
    clear();
  };
  const remove = (id: string) =>
    Alert.alert(t("remove.title"), all("forums.chat.remove.text"), [
      { text: all("mobile.cancelAction"), style: "cancel" },
      {
        text: all("forum.post.delete"),
        style: "destructive",
        onPress: () => {
          setOpen(null);
          own.mutate({ kind: "remove", messageId: id }, { onSuccess: () => readOne(id) });
        },
      },
    ]);
  const act = (what: PostAction) => {
    setOpen(null);
    action.mutate(what, {
      onSuccess: () =>
        saySo(all(what.kind === "report" ? "forum.done.reported" : "forum.done.hidden")),
    });
  };

  if (rules) {
    return (
      <Screen testID="forum-chat-rules">
        <ForumElsewhere />
        <Body>{all("forum.write.careful")}</Body>
        <ForumRules
          kind="subject"
          accepts={draft.accepts}
          onAccept={(accepts) => change({ accepts })}
        />
        <Button label={t("rules.done")} onPress={() => setRules(false)} testID="forum-chat-write" />
      </Screen>
    );
  }
  const text = changing ? changing.text : draft.body;
  const ready = text.trim() !== "" && (!changing || (online && !own.isPending));
  return (
    <KeyboardAvoidingView
      style={{ flex: 1 }}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      keyboardVerticalOffset={Platform.OS === "ios" ? 100 : 0}
    >
      {connected && online ? null : (
        <View style={{ paddingHorizontal: theme.space(4), paddingTop: theme.space(1) }}>
          <Muted testID="forum-chat-offline">{all("chat.offline")}</Muted>
          <DataAge updatedAt={query.dataUpdatedAt} />
        </View>
      )}
      {query.isError && !query.data ? (
        <View style={{ flex: 1, padding: theme.space(4) }}>
          <ErrorView error={query.error} onRetry={() => void query.refetch()} />
        </View>
      ) : (
        <FlatList
          inverted
          data={items}
          keyExtractor={(item) => item.id}
          renderItem={({ item }) =>
            item.kind === "message" ? (
              <Message
                message={item.message}
                open={open === item.id}
                onOpen={() => setOpen(open === item.id ? null : item.id)}
                onChange={() => {
                  own.reset();
                  setOpen(null);
                  setChanging({ id: item.id, text: item.message.body ?? "" });
                }}
                onRemove={() => remove(item.id)}
                onAction={act}
              />
            ) : (
              <Unsent
                item={item}
                online={online}
                // Whoever has not accepted the rules as they are now does so first.
                onAgain={(r) => (accepted ? again(r) : setRules(true))}
                canSend={stop === null}
                onDrop={drop}
              />
            )
          }
          extraData={[open, online, accepted, stop]}
          contentContainerStyle={{ padding: theme.space(4), gap: theme.space(2) }}
          onEndReached={readOlder}
          onEndReachedThreshold={0.3}
          ListFooterComponent={readingOlder ? <Loading label={all("common.loading")} /> : null}
          ListEmptyComponent={
            query.data ? (
              <Muted style={{ textAlign: "center" }}>{t("empty")}</Muted>
            ) : (
              <Loading label={all("common.loading")} />
            )
          }
          testID="forum-chat-messages"
        />
      )}
      <View
        style={{
          borderTopWidth: 1,
          borderTopColor: theme.colors.border,
          backgroundColor: theme.colors.surface,
          padding: theme.space(3),
          gap: theme.space(2),
        }}
      >
        <FormError errors={formErrorsOf(own.error ?? action.error)} />
        {changing ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: theme.space(2) }}>
            <Muted style={{ flex: 1 }}>
              {online ? all("forum.post.edit") : all("mobile.needsConnection")}
            </Muted>
            <LinkButton
              label={all("mobile.cancelAction")}
              onPress={() => {
                own.reset();
                setChanging(null);
              }}
              testID="forum-chat-cancel"
            />
          </View>
        ) : stop ? (
          <ForumChatStopped forum={forum} stop={stop} />
        ) : accepted ? (
          <Muted>{t("careful")}</Muted>
        ) : (
          <>
            <Body>{t("rules.text")}</Body>
            <Button
              label={t("rules.open")}
              onPress={() => setRules(true)}
              testID="forum-chat-rules-open"
            />
          </>
        )}
        {changing || (!stop && accepted) ? (
          <View style={{ flexDirection: "row", alignItems: "flex-end", gap: theme.space(2) }}>
            <TextInput
              value={text}
              onChangeText={(value) =>
                changing ? setChanging({ ...changing, text: value }) : change({ body: value })
              }
              placeholder={all("chat.placeholder")}
              placeholderTextColor={theme.colors.muted}
              accessibilityLabel={all("chat.placeholder")}
              multiline
              maxLength={FORUM_CHAT_MESSAGE_MAX}
              testID="forum-chat-input"
              style={{
                flex: 1,
                minHeight: theme.touch,
                maxHeight: 140,
                borderWidth: 1,
                borderColor: theme.colors.border,
                borderRadius: 8,
                paddingHorizontal: theme.space(3),
                paddingVertical: theme.space(2),
                color: theme.colors.fg,
                fontSize: theme.type.body,
              }}
            />
            <Button
              label={all(changing ? "forum.post.save" : "chat.send")}
              onPress={send}
              disabled={!ready}
              testID="forum-chat-send"
            />
          </View>
        ) : null}
      </View>
    </KeyboardAvoidingView>
  );
}

function useBubble() {
  const theme = useTheme();
  return (mine: boolean) => ({
    alignSelf: mine ? ("flex-end" as const) : ("flex-start" as const),
    maxWidth: "85%" as const,
    backgroundColor: mine ? theme.colors.accentSoft : theme.colors.surface,
    borderColor: theme.colors.border,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: theme.space(3),
    paddingVertical: theme.space(2),
    gap: theme.space(1),
  });
}

/** One's own that is not there yet, or did not get there. */
function Unsent({
  item,
  online,
  canSend,
  onAgain,
  onDrop,
}: {
  item: Exclude<Item, { kind: "message" }>;
  online: boolean;
  canSend: boolean;
  onAgain: (refused: RefusedChatMessage) => void;
  onDrop: (refused: RefusedChatMessage) => void;
}) {
  const all = useTranslations();
  const t = useTranslations("appForums.chat");
  const bubble = useBubble();
  if (item.kind === "waiting") {
    return (
      <View style={bubble(true)} testID={`forum-chat-waiting-${item.id}`}>
        <Body>{item.write.message.body}</Body>
        <Muted>{online ? all("chat.sending") : t("waiting")}</Muted>
      </View>
    );
  }
  const { refused } = item;
  const why = enumKey("joinErrors", refused.code);
  return (
    <View style={bubble(true)} testID={`forum-chat-refused-${item.id}`}>
      <Body selectable>{refused.body}</Body>
      <Muted>
        {[
          t("refused.text"),
          ...(refused.code === "failed" || why === "common.other" ? [] : [all(why)]),
        ].join(" ")}
      </Muted>
      {canSend ? (
        <LinkButton
          label={t("refused.again")}
          onPress={() => onAgain(refused)}
          testID="forum-chat-resend"
        />
      ) : null}
      <LinkButton
        label={t("refused.drop")}
        onPress={() => onDrop(refused)}
        testID="forum-chat-drop"
      />
    </View>
  );
}

function Message({
  message: m,
  open,
  onOpen,
  onChange,
  onRemove,
  onAction,
}: {
  message: ForumChatMessage;
  open: boolean;
  onOpen: () => void;
  onChange: () => void;
  onRemove: () => void;
  onAction: (action: PostAction) => void;
}) {
  const all = useTranslations();
  const t = useTranslations("appForums.chat");
  const theme = useTheme();
  const format = useFormatter();
  const online = useOnline();
  const author = useAuthor();
  const bubble = useBubble();
  // One's own is changed and taken back also when it is hidden; others' are reported while shown.
  const can = m.mine ? m.state !== "deleted" : m.state === "shown";
  return (
    <Pressable
      {...(can
        ? {
            onPress: onOpen,
            onLongPress: onOpen,
            accessibilityRole: "button" as const,
            accessibilityHint: t("actions"),
            accessibilityState: { expanded: open },
          }
        : {})}
      // Opened, what is inside is reached one by one.
      accessible={!open}
      style={bubble(m.mine)}
      testID={`forum-chat-message-${m.id}`}
    >
      {!m.mine && (m.state === "shown" || m.body !== null) ? (
        <Text style={{ color: theme.colors.fg, fontWeight: "600" }}>{author(m)}</Text>
      ) : null}
      {m.state === "shown" ? null : (
        <Muted style={{ fontStyle: "italic" }}>
          {m.state === "muted"
            ? all("forum.state.muted")
            : m.state === "deleted"
              ? all("forums.chat.states.deleted")
              : m.mine
                ? all("forums.chat.states.hiddenMine")
                : all("forums.chat.states.hidden", {
                    ground: all(`forum.grounds.${m.hiddenGround ?? "other"}`),
                  })}
        </Muted>
      )}
      {m.body === null ? null : <Body>{m.body}</Body>}
      {m.state === "deleted" ? null : (
        <Muted style={{ fontSize: theme.type.tiny }}>
          {[
            format.dateTime(new Date(m.at), { dateStyle: "medium", timeStyle: "short" }),
            ...(m.editedAt ? [all("forum.edited")] : []),
          ].join(" · ")}
        </Muted>
      )}
      {!can || !open ? null : !online ? (
        <Muted>{all("mobile.needsConnection")}</Muted>
      ) : m.mine ? (
        <View style={{ flexDirection: "row", gap: theme.space(4) }}>
          <LinkButton
            label={all("forum.post.edit")}
            onPress={onChange}
            testID="forum-chat-change"
          />
          <LinkButton
            label={all("forum.post.delete")}
            onPress={onRemove}
            testID="forum-chat-remove"
          />
        </View>
      ) : (
        <View style={{ gap: theme.space(2) }} testID="forum-chat-report">
          <Body style={{ fontWeight: "600" }}>{all("forum.report.title")}</Body>
          <Muted>{all("forum.report.text")}</Muted>
          {FORUM_GROUNDS.map((ground) => (
            <Button
              key={ground}
              kind="secondary"
              label={all(`forum.grounds.${ground}`)}
              onPress={() => onAction({ kind: "report", postId: m.id, ground })}
              testID={`forum-chat-report-${ground}`}
            />
          ))}
          <Muted>{all("forum.post.hideAuthorText")}</Muted>
          <Button
            kind="secondary"
            label={all("forum.post.hideAuthor")}
            onPress={() => onAction({ kind: "hideAuthor", postId: m.id })}
            testID="forum-chat-hide-author"
          />
        </View>
      )}
    </Pressable>
  );
}
