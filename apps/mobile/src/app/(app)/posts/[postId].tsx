// SPDX-License-Identifier: AGPL-3.0-only
// A post inside the club as its readers see it (P3.29 part D, ADR 0094). The
// API answers "not found" for everybody it is not for; then the screen says
// so, also when the phone still has the post from before.
import {
  pictureReferences,
  PUBLIC_REPORT_MESSAGE_MAX,
  PUBLIC_REPORT_REASONS,
  type PublicReportReason,
  type ReadPost,
} from "@laganda/shared";
import { useQueryClient } from "@tanstack/react-query";
import { Image } from "expo-image";
import { router } from "expo-router";
import { useEffect, useState } from "react";
import { View } from "react-native";
import { useTranslations } from "use-intl";

import { isGone, knownRow, useReadPost, useReportPost } from "../../../api/group-blog.ts";
import { pictureKey, usePostFacts } from "../../../components/blog.tsx";
import { DataAge } from "../../../components/data-age.tsx";
import { ErrorView } from "../../../components/error-view.tsx";
import {
  Choice,
  FormError,
  formErrorsOf,
  TextField,
  useOnline,
} from "../../../components/form.tsx";
import { Markdown } from "../../../components/markdown.tsx";
import { readableText } from "../../../components/post-logic.ts";
import { postHref } from "../../../components/post-status.tsx";
import { useProtectScreen } from "../../../components/protect-screen.ts";
import { useIdParam } from "../../../components/route-id.ts";
import {
  Banner,
  Button,
  Heading,
  LinkButton,
  Loading,
  Muted,
  Screen,
  Section,
} from "../../../components/ui.tsx";
import { useSession } from "../../../state/session.tsx";
import { useTheme } from "../../../theme.ts";
import NotFound from "../../+not-found.tsx";

export default function ReadPostScreen() {
  const postId = useIdParam("postId");
  return postId ? <OnePost key={postId} postId={postId} /> : <NotFound />;
}

function OnePost({ postId }: { postId: string }) {
  const t = useTranslations();
  const online = useOnline();
  const client = useQueryClient();
  const { viewingAs } = useSession();
  const factsOf = usePostFacts();
  const query = useReadPost(postId);
  const gone = isGone(query.error);
  const post = gone ? undefined : query.data;
  useProtectScreen(
    [...(post?.mentions ?? []), ...(post?.author ? [post.author] : [])].some((p) => p.protected),
    `read-post-${postId}`,
  );
  // Not theirs to read any more: the lists are asked again, and it leaves the phone.
  useEffect(() => {
    if (!gone) return undefined;
    void client.invalidateQueries({ queryKey: ["blog"] });
    return () => client.removeQueries({ queryKey: ["blogPost", postId] });
  }, [client, gone, postId]);
  if (!post) {
    const row = gone ? undefined : knownRow(client, postId);
    return query.isError ? (
      <Screen>
        {row ? <Heading>{row.title}</Heading> : null}
        <ErrorView error={query.error} onRetry={() => void query.refetch()} />
      </Screen>
    ) : row ? (
      // From the list: the title at the tap, the text a moment later.
      <Screen>
        <Heading>{row.title}</Heading>
        <Muted>{factsOf(row)}</Muted>
        <Loading label={t("common.loading")} />
      </Screen>
    ) : (
      <Loading label={t("common.loading")} />
    );
  }
  const body = readableText(t, post.body, post.mentions).text;
  const inText = new Set(pictureReferences(body).map((p) => p.id));
  return (
    <Screen
      testID="read-post"
      refreshing={query.isRefetching}
      onRefresh={() => void query.refetch()}
    >
      <View>
        <Heading>{post.title}</Heading>
        <Muted testID="post-facts">
          {[...(post.group ? [post.group.name] : []), factsOf(post)].join(" · ")}
        </Muted>
      </View>
      <DataAge updatedAt={query.dataUpdatedAt} />
      <Markdown
        source={body}
        testID="post-body"
        picture={(id) => {
          const picture = post.pictures.find((p) => p.id === id);
          return picture ? <Picture picture={picture} /> : null;
        }}
      />
      {post.pictures
        .filter((p) => !inText.has(p.id))
        .map((picture) => (
          <Picture key={picture.id} picture={picture} />
        ))}
      {post.can.manage && viewingAs === null ? (
        <Button
          kind="secondary"
          label={t("posts.manage")}
          onPress={() => router.push(postHref(post.id))}
          testID="post-manage"
        />
      ) : null}
      {viewingAs === null ? <Report post={post} online={online} /> : null}
    </Screen>
  );
}

function Picture({ picture }: { picture: ReadPost["pictures"][number] }) {
  const theme = useTheme();
  return (
    <Image
      source={{ uri: picture.url, cacheKey: pictureKey(picture.url) }}
      // In memory only: who may see it can change, and it is not public.
      cachePolicy="memory"
      accessibilityLabel={picture.alt}
      style={{
        width: "100%",
        aspectRatio: picture.width / picture.height,
        borderRadius: theme.space(2),
      }}
      contentFit="contain"
      testID="post-picture"
    />
  );
}

function Report({ post, online }: { post: ReadPost; online: boolean }) {
  const t = useTranslations();
  const theme = useTheme();
  const report = useReportPost(post.id);
  const [open, setOpen] = useState(false);
  const [about, setAbout] = useState("");
  const [reason, setReason] = useState<PublicReportReason | "">("");
  const [message, setMessage] = useState("");
  if (report.isSuccess) {
    return <Banner testID="post-reported">{t("posts.report.sent")}</Banner>;
  }
  if (!open) {
    return (
      <LinkButton
        label={t("posts.report.open")}
        onPress={() => setOpen(true)}
        testID="post-report-open"
      />
    );
  }
  return (
    <Section title={t("posts.report.open")} testID="post-report">
      <View style={{ gap: theme.space(3), paddingVertical: theme.space(2) }}>
        <Muted>{t("posts.report.intro")}</Muted>
        {post.pictures.length > 0 ? (
          <Choice
            label={t("posts.report.about")}
            options={[
              { value: "", label: t("posts.report.text") },
              ...post.pictures.map((p) => ({
                value: p.id,
                label: t("posts.report.picture", { alt: p.alt }),
              })),
            ]}
            value={about}
            onChange={setAbout}
            name="report-about"
          />
        ) : null}
        <Choice<PublicReportReason | "">
          label={t("posts.report.reason")}
          options={PUBLIC_REPORT_REASONS.map((r) => ({
            value: r,
            label: t(`publicSite.report.reasons.${r}`),
          }))}
          value={reason}
          onChange={setReason}
          name="report-reason"
        />
        <TextField
          label={t("posts.report.message")}
          value={message}
          onChange={setMessage}
          multiline
          maxLength={PUBLIC_REPORT_MESSAGE_MAX}
          name="report-message"
        />
        {report.isError ? <FormError errors={formErrorsOf(report.error)} /> : null}
        <Button
          label={t("posts.report.send")}
          onPress={() => {
            if (!reason) return;
            report.mutate({ reason, pictureId: about || null, message: message.trim() || null });
          }}
          disabled={!online || !reason}
          busy={report.isPending}
          testID="post-report-send"
        />
      </View>
    </Section>
  );
}
