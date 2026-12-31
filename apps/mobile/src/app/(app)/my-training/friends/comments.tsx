// SPDX-License-Identifier: AGPL-3.0-only
// What one has written to friends (P3.25 part E), to delete at any time, also
// when the workout is no longer shown. Never on the phone.
import { useTranslations } from "use-intl";

import { useDeleteMyFriendComment, useMyFriendComments } from "../../../../api/training-friends.ts";
import { DateTime } from "../../../../components/date-time.tsx";
import { FormError, formErrorsOf } from "../../../../components/form.tsx";
import { FriendsGate, useInstead, useSure } from "../../../../components/training-friends.tsx";
import {
  Body,
  Button,
  EmptyState,
  LinkButton,
  Muted,
  Row,
  Screen,
  Section,
} from "../../../../components/ui.tsx";
import { useTheme } from "../../../../theme.ts";

export default function MyFriendCommentsScreen() {
  return (
    <FriendsGate>
      <MyComments />
    </FriendsGate>
  );
}

function MyComments() {
  const t = useTranslations();
  const theme = useTheme();
  const sure = useSure();
  const list = useMyFriendComments();
  const remove = useDeleteMyFriendComment();
  const instead = useInstead(list, "friend-comments");
  if (instead) return instead;
  const items = list.data?.pages.flatMap((page) => page.items) ?? [];
  return (
    <Screen
      testID="friend-my-comments-screen"
      refreshing={list.isRefetching}
      onRefresh={() => void list.refetch()}
    >
      <Body>{t("appTrainingFriends.comments.mineIntro")}</Body>
      <FormError errors={formErrorsOf(remove.error)} />
      {items.length === 0 ? (
        <EmptyState title={t("appTrainingFriends.comments.mineNone")} />
      ) : (
        <Section>
          {items.map((c, i) => (
            <Row key={c.id} last={i === items.length - 1} testID={`my-comment-${c.id}`}>
              <Muted>
                {t(
                  c.onOwnWorkout
                    ? "appTrainingFriends.comments.onOwn"
                    : "appTrainingFriends.comments.onFriends",
                )}
              </Muted>
              <Body>{c.text}</Body>
              <DateTime value={c.createdAt} style={{ fontSize: theme.type.small }} />
              <LinkButton
                label={t("workoutSharing.comments.remove")}
                onPress={() =>
                  sure(
                    t("workoutSharing.comments.removeConfirm"),
                    t("workoutSharing.comments.removeText"),
                    t("workoutSharing.comments.remove"),
                    () => remove.mutate(c.id),
                  )
                }
                testID="my-comment-remove"
              />
            </Row>
          ))}
        </Section>
      )}
      {list.hasNextPage ? (
        <Button
          kind="secondary"
          label={t("common.loadMore")}
          busy={list.isFetchingNextPage}
          onPress={() => void list.fetchNextPage()}
          testID="my-comments-more"
        />
      ) : null}
    </Screen>
  );
}
