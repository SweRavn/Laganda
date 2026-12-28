// SPDX-License-Identifier: AGPL-3.0-only
// A group's files (P3.29 part A, ADR 0094): what was put on the group and its
// folders. Its leaders put files and pictures there from the phone, several
// at a time; sending needs a connection.
import { File } from "expo-file-system";
import * as ImagePicker from "expo-image-picker";
import { router } from "expo-router";
import { useEffect } from "react";
import { View } from "react-native";
import { useTranslations } from "use-intl";

import {
  FILE_TYPES,
  FILES_AT_ONCE,
  type FileToSend,
  useGroupFiles,
  useSendFiles,
} from "../../../api/group-files.ts";
import { useGroup, useMarkDocumentsSeen } from "../../../api/queries.ts";
import { DataAge } from "../../../components/data-age.tsx";
import { DocumentRow } from "../../../components/documents.tsx";
import { ErrorView } from "../../../components/error-view.tsx";
import { refusalText } from "../../../components/post-logic.ts";
import { useIdParam } from "../../../components/route-id.ts";
import {
  Body,
  Button,
  EmptyState,
  Loading,
  Muted,
  Row,
  Screen,
  Section,
} from "../../../components/ui.tsx";
import NotFound from "../../+not-found.tsx";

export default function GroupFilesScreen() {
  const groupId = useIdParam("groupId");
  return groupId ? <GroupFiles groupId={groupId} /> : <NotFound />;
}

function GroupFiles({ groupId }: { groupId: string }) {
  const t = useTranslations();
  const files = useGroupFiles(groupId);
  const clubId = useGroup(groupId).data?.clubId;
  const { mutate: seen } = useMarkDocumentsSeen();
  useEffect(() => {
    if (clubId) seen({ clubId, groupId });
  }, [clubId, groupId, seen]);
  if (!files.data) {
    return files.isError ? (
      <Screen>
        <ErrorView error={files.error} onRetry={() => void files.refetch()} />
      </Screen>
    ) : (
      <Loading label={t("common.loading")} />
    );
  }
  const { documents, canManage } = files.data;
  const folders = [...files.data.subfolders, ...files.data.folders];
  return (
    <Screen
      refreshing={files.isRefetching}
      onRefresh={() => void files.refetch()}
      testID="group-files-screen"
    >
      <DataAge updatedAt={files.dataUpdatedAt} />
      {canManage && clubId ? <AddFiles clubId={clubId} groupId={groupId} /> : null}
      <Section title={t("documents.files")}>
        {documents.length === 0 ? (
          <EmptyState title={t("documents.noFiles")} />
        ) : (
          documents.map((d, index) => (
            <DocumentRow key={d.id} document={d} last={index === documents.length - 1} />
          ))
        )}
      </Section>
      {folders.length > 0 ? (
        <Section title={t("documents.folders")}>
          {folders.map((f, index) => (
            <Row
              key={f.id}
              onPress={() => router.push(`/documents/${f.clubId}/${f.id}`)}
              last={index === folders.length - 1}
              testID={`folder-${f.id}`}
            >
              <Body>{f.name}</Body>
            </Row>
          ))}
        </Section>
      ) : null}
    </Screen>
  );
}

/** Files and pictures from the phone, for everyone in the group. */
function AddFiles({ clubId, groupId }: { clubId: string; groupId: string }) {
  const t = useTranslations();
  const send = useSendFiles({ clubId, groupId });
  const start = (files: FileToSend[]) => {
    if (files.length > 0) send.mutate(files);
  };
  const chooseFiles = async () => {
    const chosen = await File.pickFileAsync({ multipleFiles: true, mimeTypes: FILE_TYPES });
    if (!chosen.canceled) start(chosen.result.map((f) => ({ uri: f.uri, name: f.name })));
  };
  const choosePictures = async () => {
    const chosen = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      allowsMultipleSelection: true,
      selectionLimit: FILES_AT_ONCE,
      exif: false,
    });
    if (chosen.canceled) return;
    start(
      chosen.assets.map((a, index) => ({
        uri: a.uri,
        name: a.fileName ?? `${t("documents.upload.pictureName", { number: index + 1 })}.jpg`,
        picture: { width: a.width, height: a.height },
      })),
    );
  };
  const count = Math.min(send.variables?.length ?? 0, FILES_AT_ONCE);
  const result = send.data;
  return (
    <View style={{ gap: 8 }}>
      <Muted>{t("documents.upload.groupReads")}</Muted>
      <Button
        label={t("documents.upload.fromPhone")}
        onPress={() => void chooseFiles()}
        busy={send.isPending}
        testID="add-files"
      />
      <Button
        kind="secondary"
        label={t("documents.upload.pictures")}
        onPress={() => void choosePictures()}
        busy={send.isPending}
        testID="add-pictures"
      />
      {send.isPending ? (
        <Muted testID="files-sending">
          {t("documents.upload.sending", { number: Math.max(send.number, 1), count })}
        </Muted>
      ) : null}
      {!send.isPending && result ? (
        <View accessibilityLiveRegion="polite">
          {result.sent > 0 ? (
            <Muted testID="files-sent">
              {result.code === null
                ? t("documents.uploadedCount", { count: result.sent })
                : t("documents.uploadedSome", {
                    count: result.sent,
                    of: send.variables?.length ?? count,
                  })}
            </Muted>
          ) : null}
          {result.code !== null ? (
            <Muted testID="files-refused">{refusalText(t, result.code)}</Muted>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}
