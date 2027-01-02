// SPDX-License-Identifier: AGPL-3.0-only
// "Nytt anslag" (P2.7g): an announcement to one of my groups or (with the
// club's permission) the whole club: title, a text with formatting and
// pictures (P3.28 part D), "important"; how many it reaches before sending.
// With `announcementId`, changing one's own (as on the web). What is written
// is on the phone until it is sent, which needs a connection; the
// announcement opens then.

import { ANNOUNCEMENT_PICTURES_MAX, type AnnouncementDetail, isUuid } from "@laganda/shared";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { AccessibilityInfo } from "react-native";
import { useTranslations } from "use-intl";

import { useKeptPictures } from "../../../api/kept-pictures.ts";
import {
  groupAudience,
  useAnnouncement,
  useAnnouncementPreview,
  useClubGroups,
  useCreateAnnouncement,
  useMyPermissions,
  useUpdateAnnouncement,
} from "../../../api/queries.ts";
import { useTextDraft } from "../../../api/text-drafts.ts";
import { announcementPictureRoute, sendPictures } from "../../../api/text-pictures.ts";
import { announceGroups, mayAnnounceToClub } from "../../../components/announcement-logic.ts";
import { ErrorView } from "../../../components/error-view.tsx";
import {
  Choice,
  FormError,
  formErrorsOf,
  SwitchField,
  TextField,
  useOnline,
} from "../../../components/form.tsx";
import { DraftKept, useDraftPictures } from "../../../components/text-draft.tsx";
import { TextEditorField } from "../../../components/text-editor.tsx";
import { Body, Button, EmptyState, Loading, Muted, Screen } from "../../../components/ui.tsx";
import { useSession } from "../../../state/session.tsx";
import NotFound from "../../+not-found.tsx";

const CLUB = "club";

/** What the composer changes of an existing announcement. */
type Existing = Pick<
  AnnouncementDetail["announcement"],
  "id" | "title" | "body" | "important" | "status"
>;
const NO_PICTURES: AnnouncementDetail["pictures"] = [];

export default function NewAnnouncementScreen() {
  const params = useLocalSearchParams<{
    clubId?: string;
    groupId?: string;
    announcementId?: string;
  }>();
  const clubId = params.clubId && isUuid(params.clubId) ? params.clubId : null;
  const groupId = params.groupId && isUuid(params.groupId) ? params.groupId : null;
  const announcementId =
    params.announcementId && isUuid(params.announcementId) ? params.announcementId : null;
  if (!clubId) return <NotFound />;
  return announcementId ? (
    <EditAnnouncement clubId={clubId} announcementId={announcementId} />
  ) : (
    <Composer clubId={clubId} groupId={groupId} existing={null} />
  );
}

function EditAnnouncement({ clubId, announcementId }: { clubId: string; announcementId: string }) {
  const t = useTranslations();
  const detail = useAnnouncement(clubId, announcementId);
  if (!detail.data) {
    if (detail.isError)
      return (
        <Screen>
          <ErrorView error={detail.error} onRetry={() => void detail.refetch()} />
        </Screen>
      );
    return <Loading label={t("common.loading")} />;
  }
  return (
    <Composer
      clubId={clubId}
      groupId={detail.data.announcement.groupId}
      existing={detail.data.announcement}
      stored={detail.data.pictures}
    />
  );
}

function Composer({
  clubId,
  groupId,
  existing,
  stored = NO_PICTURES,
}: {
  clubId: string;
  groupId: string | null;
  existing: Existing | null;
  /** The pictures that it has. */
  stored?: AnnouncementDetail["pictures"] | undefined;
}) {
  const t = useTranslations();
  const { api } = useSession();
  const online = useOnline();
  const permissions = useMyPermissions(clubId);
  const groups = useClubGroups(clubId);
  const create = useCreateAnnouncement();
  const update = useUpdateAnnouncement(clubId, existing?.id ?? "");
  const writing = useTextDraft(`announcement:${existing?.id ?? `${clubId}:${groupId ?? "new"}`}`, {
    target: groupId ?? (existing ? CLUB : ""),
    title: existing?.title ?? "",
    body: existing?.body ?? "",
    important: existing?.important ?? false,
  });
  const { target, title, body, important } = writing.draft;
  const kept = useKeptPictures(
    stored.flatMap((p) => (p.images ? [{ id: p.id, url: p.images.small }] : [])),
  );
  const pictures = useDraftPictures(
    writing,
    stored.map((p) => ({ id: p.id, alt: "", uri: kept(p.id) })),
  );
  const [sending, setSending] = useState(false);
  const [notSent, setNotSent] = useState<unknown>(null);
  const [local, setLocal] = useState<Record<string, string>>({});
  const sent = existing?.status === "sent";
  // A section's announcement reaches everyone below it, a collection's its groups' members (P3.20).
  const kindOf = (id: string) => groups.data?.find((g) => g.id === id)?.kind;
  const reach = useAnnouncementPreview(
    clubId,
    target === CLUB ? null : target,
    target !== "" && !sent && online,
    target === CLUB ? undefined : kindOf(target),
  );

  if (!permissions.data || !groups.data) {
    if (permissions.isError)
      return (
        <Screen>
          <ErrorView error={permissions.error} onRetry={() => void permissions.refetch()} />
        </Screen>
      );
    return <Loading label={t("common.loading")} />;
  }
  const club = mayAnnounceToClub(permissions.data);
  const targets = [
    ...announceGroups(
      permissions.data,
      groups.data.filter((g) => !g.archived).map((g) => ({ id: g.id, name: g.name })),
    ).map((g) => ({ value: g.id, label: g.name })),
    ...(club ? [{ value: CLUB, label: t("mobile.wholeClub") }] : []),
  ];
  if (targets.length === 0 && !existing) {
    return (
      <Screen>
        <EmptyState title={t("errors.forbidden.title")} body={t("errors.forbidden.text")} />
      </Screen>
    );
  }
  const mutation = existing ? update : create;
  const remote = formErrorsOf(notSent ?? mutation.error);
  const errors = { form: remote.form, fields: { ...remote.fields, ...local } };
  const submit = async () => {
    const wrong: Record<string, string> = {};
    if (!title.trim()) wrong.title = "required";
    if (!body.trim()) wrong.body = "required";
    if (!existing && !target) wrong.audience = "required";
    setLocal(wrong);
    if (Object.keys(wrong).length > 0) return;
    const toGroup = target === CLUB ? null : target;
    setNotSent(null);
    setSending(true);
    let text: string;
    try {
      // Its new pictures first: the text says where they are.
      text = await sendPictures(
        announcementPictureRoute(
          api,
          clubId,
          existing ? { announcementId: existing.id } : { groupId: toGroup },
        ),
        body,
        writing,
      );
    } catch (error) {
      return setNotSent(error);
    } finally {
      setSending(false);
    }
    if (existing) {
      update.mutate(
        { title: title.trim(), body: text, ...(sent ? {} : { important }) },
        {
          onSuccess: () => {
            writing.clear();
            AccessibilityInfo.announceForAccessibility(t("forms.saved"));
            router.back();
          },
        },
      );
      return;
    }
    create.mutate(
      {
        clubId,
        groupId: toGroup,
        body: {
          title: title.trim(),
          body: text,
          channels: ["board", "push"],
          important,
          audience: toGroup ? groupAudience(toGroup, kindOf(toGroup)) : [{ kind: "club" }],
          send: true,
        },
      },
      {
        onSuccess: (created) => {
          writing.clear();
          router.replace(`/announcements/${clubId}/${created.id}`);
        },
      },
    );
  };
  return (
    <Screen testID="announcement-composer">
      <Stack.Screen
        options={{ title: existing ? t("announcements.edit") : t("mobile.newAnnouncement") }}
      />
      <DraftKept writing={writing} />
      {existing ? null : (
        <Choice
          label={t("mobile.announcementTo")}
          name="announcement-to"
          value={target}
          onChange={(value) => writing.change({ target: value })}
          options={targets}
          error={errors.fields.audience}
        />
      )}
      <TextField
        label={t("announcements.form.title")}
        name="announcement-title"
        value={title}
        onChange={(value) => writing.change({ title: value })}
        maxLength={150}
        error={errors.fields.title}
      />
      <TextEditorField
        label={t("announcements.form.body")}
        name="announcement-body"
        value={body}
        onChange={(value) => writing.change({ body: value })}
        maxLength={10_000}
        hint={t("announcements.form.careful")}
        plainHint={t("trainingProgrammes.app.textHint")}
        pictures={{
          known: pictures.known,
          add: pictures.add,
          max: ANNOUNCEMENT_PICTURES_MAX,
          rule: t("announcements.form.pictureRule"),
        }}
        error={errors.fields.body}
      />
      {sent ? null : (
        <>
          <SwitchField
            label={t("announcements.form.important")}
            name="announcement-important"
            value={important}
            onChange={(value) => writing.change({ important: value })}
          />
          <Muted>{t("announcements.form.importantHelp")}</Muted>
        </>
      )}
      {reach.data ? (
        <Body testID="announcement-reach">
          {t("announcements.reach", {
            recipients: reach.data.recipients,
            email: reach.data.withEmail,
            app: reach.data.withApp,
          })}
        </Body>
      ) : null}
      <FormError errors={errors} />
      {online ? null : <Muted>{t("mobile.needsConnection")}</Muted>}
      <Button
        label={existing ? t("announcements.form.saveSent") : t("announcements.form.sendNow")}
        disabled={!online}
        busy={sending || mutation.isPending}
        onPress={() => void submit()}
        testID="announcement-send"
      />
    </Screen>
  );
}
