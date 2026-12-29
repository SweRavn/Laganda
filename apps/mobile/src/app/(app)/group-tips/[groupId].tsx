// SPDX-License-Identifier: AGPL-3.0-only
// "Tipsa om pass" (P3.25 part D): a team's leader suggests something to train
// on one's own, by hand or from the training library, to all or some of the
// team, and sees what was sent. A suggestion: no deadline and no reminder.
// How many did it is shown from five people, and never who.
import {
  personLabel,
  TRAINING_FORM_KEYS,
  trainingForm,
  type TrainingFormKey,
  type TrainingTip,
  typedNumber,
} from "@laganda/shared";
import { useState } from "react";
import { Alert, View } from "react-native";
import { useTranslations } from "use-intl";

import { useGroup, useMyClubs, useRoster } from "../../../api/queries.ts";
import { useTrainingItems } from "../../../api/training.ts";
import { type SendTip, useChangeGroupTips, useGroupTips } from "../../../api/workout-sharing.ts";
import { DataAge } from "../../../components/data-age.tsx";
import { ErrorView } from "../../../components/error-view.tsx";
import {
  Choice,
  DateTimeField,
  FormError,
  formErrorsOf,
  mergeErrors,
  SwitchField,
  TextField,
  useOnline,
} from "../../../components/form.tsx";
import { useTrainingLabels } from "../../../components/my-training.tsx";
import { useProtectScreen } from "../../../components/protect-screen.ts";
import { useIdParam } from "../../../components/route-id.ts";
import { useTipLabels } from "../../../components/training-tips.tsx";
import {
  Body,
  Button,
  Heading,
  LinkButton,
  Loading,
  Muted,
  Row,
  Screen,
  Section,
} from "../../../components/ui.tsx";
import { useTheme } from "../../../theme.ts";
import NotFound from "../../+not-found.tsx";

export default function GroupTipsScreen() {
  const groupId = useIdParam("groupId");
  if (!groupId) return <NotFound />;
  return <GroupTips groupId={groupId} />;
}

function GroupTips({ groupId }: { groupId: string }) {
  const t = useTranslations();
  const online = useOnline();
  const tips = useGroupTips(groupId);
  const change = useChangeGroupTips(groupId);
  const [writing, setWriting] = useState(false);
  const [done, setDone] = useState<"sent" | "removed" | null>(null);
  const items = tips.data?.pages.flatMap((page) => page.items) ?? [];
  const open = tips.data?.pages[0]?.open;
  useProtectScreen(
    items.some((tip) => tip.author?.protected || tip.people.some((p) => p.protected)),
    `group-tips-${groupId}`,
  );
  // A role that is gone takes the list with it, also what was on the phone.
  if (open === undefined || tips.isError)
    return tips.isError ? (
      <Screen>
        <ErrorView error={tips.error} onRetry={() => void tips.refetch()} />
      </Screen>
    ) : (
      <Loading label={t("common.loading")} />
    );
  return (
    <Screen
      testID="group-tips-screen"
      refreshing={tips.isRefetching}
      onRefresh={() => void tips.refetch()}
    >
      <DataAge updatedAt={tips.dataUpdatedAt} />
      <Body>{t("workoutSharing.tips.intro")}</Body>
      {done ? <Muted testID="tip-done">{t(`workoutSharing.tips.${done}`)}</Muted> : null}
      {!open ? (
        <Muted testID="tips-club-off">{t("workoutSharing.leader.clubOff")}</Muted>
      ) : writing ? (
        <WriteTip
          groupId={groupId}
          onSent={() => {
            setWriting(false);
            setDone("sent");
          }}
          onCancel={() => setWriting(false)}
        />
      ) : (
        <Button
          label={t("workoutSharing.tips.write")}
          disabled={!online}
          onPress={() => {
            setDone(null);
            setWriting(true);
          }}
          testID="tip-write"
        />
      )}
      {online ? null : <Muted>{t("mobile.needsConnection")}</Muted>}
      <Section title={t("workoutSharing.tips.sentTitle")} testID="sent-tips">
        {items.length === 0 ? (
          <Row last>
            <Muted>{t("workoutSharing.tips.none")}</Muted>
          </Row>
        ) : null}
        {items.map((tip, i) => (
          <SentTip
            key={tip.id}
            tip={tip}
            last={i === items.length - 1}
            canRemove={online}
            onRemove={() =>
              change.mutate({ remove: tip.id }, { onSuccess: () => setDone("removed") })
            }
          />
        ))}
      </Section>
      <FormError errors={formErrorsOf(change.error)} />
      {tips.hasNextPage ? (
        <Button
          kind="secondary"
          label={t("common.loadMore")}
          busy={tips.isFetchingNextPage}
          onPress={() => void tips.fetchNextPage()}
          testID="tips-more"
        />
      ) : null}
    </Screen>
  );
}

function SentTip({
  tip,
  last,
  canRemove,
  onRemove,
}: {
  tip: TrainingTip;
  last: boolean;
  canRemove: boolean;
  onRemove: () => void;
}) {
  const t = useTranslations("workoutSharing.tips");
  const cancel = useTranslations("mobile")("cancel");
  const labels = useTipLabels();
  return (
    <Row last={last} testID={`sent-tip-${tip.id}`}>
      <Body style={{ fontWeight: "600" }}>{tip.title}</Body>
      <Muted>{labels.facts(tip)}</Muted>
      {tip.text ? <Body>{tip.text}</Body> : null}
      <Muted>
        {[
          t(tip.everyone ? "toEveryone" : "toSome"),
          ...(tip.people.length > 0 ? [tip.people.map((p) => personLabel(p)).join(", ")] : []),
        ].join(": ")}
      </Muted>
      <Muted>{t("shownUntil", { date: labels.day(tip.untilDay) })}</Muted>
      {tip.author ? <Muted>{t("by", { name: personLabel(tip.author) })}</Muted> : null}
      {tip.done === null ? null : (
        <Muted testID="tip-count">{t("done", { count: tip.done })}</Muted>
      )}
      {canRemove ? (
        <LinkButton
          label={t("remove")}
          onPress={() =>
            Alert.alert(t("remove"), t("removeText"), [
              { text: cancel, style: "cancel" },
              { text: t("remove"), style: "destructive", onPress: onRemove },
            ])
          }
          testID="tip-remove"
        />
      ) : null}
    </Row>
  );
}

/** What stands in the way, by field, or the tip as it is sent. */
export function readTip(typed: {
  form: TrainingFormKey;
  title: string;
  text: string;
  minutes: string;
  distance: string;
  version: { id: string; title: string } | null;
  /** Null: the whole team. */
  personIds: readonly string[] | null;
  fromDay: string;
  untilDay: string;
}): { tip: SendTip } | { errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const { form, version, personIds } = typed;
  const number = (name: "minutes" | "distance", whole: boolean) => {
    if (typed[name].trim() === "") return null;
    const read = typedNumber(typed[name]);
    if (read === null || read === 0 || (whole && !Number.isInteger(read))) {
      errors[name] = "invalid";
      return null;
    }
    return read;
  };
  const title = typed.title.trim();
  if (title === "" && !version) errors.title = "required";
  const minutes = number("minutes", true);
  const distance = trainingForm(form)?.measures.includes("distance")
    ? number("distance", form === "swim")
    : null;
  if (personIds?.length === 0) errors.personIds = "required";
  if (Object.keys(errors).length > 0) return { errors };
  return {
    tip: {
      form,
      ...(title ? { title } : {}),
      text: typed.text.trim() || null,
      durationS: minutes === null ? null : minutes * 60,
      distanceM:
        distance === null ? null : Math.round(form === "swim" ? distance : distance * 1000),
      trainingVersionId: version?.id ?? null,
      ...(personIds ? { personIds: [...personIds] } : {}),
      ...(typed.fromDay ? { fromDay: typed.fromDay } : {}),
      ...(typed.untilDay ? { untilDay: typed.untilDay } : {}),
    },
  };
}

function WriteTip({
  groupId,
  onSent,
  onCancel,
}: {
  groupId: string;
  onSent: () => void;
  onCancel: () => void;
}) {
  const t = useTranslations();
  const tt = useTranslations("workoutSharing.tips");
  const theme = useTheme();
  const online = useOnline();
  const { formName } = useTrainingLabels();
  const send = useChangeGroupTips(groupId);
  const clubId = useGroup(groupId).data?.clubId;
  const readsLibrary = (useMyClubs().data?.clubs ?? []).some(
    (c) => c.club.id === clubId && c.permissions.includes("club.training_library.read"),
  );
  const [form, setForm] = useState<TrainingFormKey>(TRAINING_FORM_KEYS[0]);
  const [typed, setTyped] = useState({
    ...{ title: "", text: "", minutes: "", distance: "", fromDay: "", untilDay: "" },
  });
  const [version, setVersion] = useState<{ id: string; title: string } | null>(null);
  const [personIds, setPersonIds] = useState<string[] | null>(null);
  const [found, setFound] = useState<Record<string, string>>({});
  const remote = formErrorsOf(send.error);
  const errors = mergeErrors(found, {
    form: null,
    // The API's names for fields that are named otherwise here.
    fields: Object.fromEntries(
      Object.entries(remote.fields).map(([name, code]) => [
        name === "durationS" ? "minutes" : name === "distanceM" ? "distance" : name,
        code,
      ]),
    ),
  }).fields;
  const field = (name: keyof typeof typed, label: string, more: object = {}) => (
    <TextField
      name={`tip-${name}`}
      label={label}
      value={typed[name]}
      onChange={(value) => setTyped((now) => ({ ...now, [name]: value }))}
      error={errors[name]}
      {...more}
    />
  );
  const day = (name: "fromDay" | "untilDay", label: string, hint: string) => (
    <DateTimeField
      label={label}
      hint={hint}
      name={`tip-${name}`}
      mode="date"
      optional
      value={typed[name]}
      onChange={(value) => setTyped((now) => ({ ...now, [name]: value }))}
      error={errors[name]}
    />
  );
  return (
    <View style={{ gap: theme.space(3) }} testID="tip-form">
      <Heading level={2}>{tt("write")}</Heading>
      <Choice<TrainingFormKey>
        label={tt("form")}
        name="tip-form"
        value={form}
        onChange={setForm}
        options={TRAINING_FORM_KEYS.map((key) => ({ value: key, label: formName(key) }))}
      />
      {field("title", tt("name"), { hint: tt("nameHint"), maxLength: 120 })}
      {field("text", tt("text"), { hint: tt("textHint"), multiline: true, maxLength: 4000 })}
      {field("minutes", tt("minutes"), { keyboardType: "number-pad", maxLength: 4 })}
      {trainingForm(form)?.measures.includes("distance")
        ? field("distance", tt(form === "swim" ? "metres" : "km"), {
            keyboardType: form === "swim" ? "number-pad" : "decimal-pad",
            maxLength: 8,
          })
        : null}
      {clubId && readsLibrary ? (
        <LibraryChoice clubId={clubId} chosen={version} onChoose={setVersion} />
      ) : null}
      <Choice<"everyone" | "some">
        label={tt("to")}
        name="tip-to"
        value={personIds === null ? "everyone" : "some"}
        onChange={(to) => setPersonIds(to === "everyone" ? null : (now) => now ?? [])}
        options={[
          { value: "everyone", label: tt("everyone") },
          { value: "some", label: tt("some") },
        ]}
      />
      {personIds === null ? null : (
        <>
          <People groupId={groupId} chosen={personIds} onChange={setPersonIds} />
          {errors.personIds ? (
            <Body style={{ color: theme.colors.danger }} testID="tip-people-error">
              {tt("chooseSome")}
            </Body>
          ) : null}
        </>
      )}
      {day("fromDay", tt("from"), tt("fromHint"))}
      {day("untilDay", tt("until"), tt("untilHint"))}
      <FormError errors={{ form: remote.form, fields: errors }} />
      <Button
        label={tt("send")}
        disabled={!online}
        busy={send.isPending}
        onPress={() => {
          const read = readTip({ form, ...typed, version, personIds });
          setFound("errors" in read ? read.errors : {});
          if ("errors" in read) return;
          send.mutate({ send: read.tip }, { onSuccess: onSent });
        }}
        testID="tip-send"
      />
      <LinkButton label={t("mobile.cancel")} onPress={onCancel} />
    </View>
  );
}

/** Those who take part in the team, a page at a time. */
function People({
  groupId,
  chosen,
  onChange,
}: {
  groupId: string;
  chosen: readonly string[];
  onChange: (ids: string[]) => void;
}) {
  const t = useTranslations();
  const roster = useRoster(groupId);
  const people = (roster.data?.pages.flatMap((page) => page.items) ?? [])
    .filter((e) => e.functions.includes("member"))
    .map((e) => e.person);
  useProtectScreen(
    people.some((p) => p.protected),
    `tip-people-${groupId}`,
  );
  return (
    <Section testID="tip-people">
      {people.map((person) => (
        <SwitchField
          key={person.id}
          label={personLabel(person)}
          value={chosen.includes(person.id)}
          onChange={(on) =>
            onChange(on ? [...chosen, person.id] : chosen.filter((id) => id !== person.id))
          }
          name={`tip-person-${person.id}`}
        />
      ))}
      {roster.hasNextPage ? (
        <LinkButton label={t("common.loadMore")} onPress={() => void roster.fetchNextPage()} />
      ) : null}
    </Section>
  );
}

/** How many are listed before one has to search. */
const LISTED = 8;

function LibraryChoice({
  clubId,
  chosen,
  onChoose,
}: {
  clubId: string;
  chosen: { id: string; title: string } | null;
  onChoose: (version: { id: string; title: string } | null) => void;
}) {
  const t = useTranslations("workoutSharing.tips");
  const [search, setSearch] = useState("");
  const items = useTrainingItems(clubId, search, chosen === null).data?.items ?? [];
  if (chosen)
    return (
      <View>
        <Body testID="tip-library-chosen">{t("chosen", { title: chosen.title })}</Body>
        <LinkButton label={t("unchoose")} onPress={() => onChoose(null)} testID="tip-unchoose" />
      </View>
    );
  return (
    <View>
      <TextField
        name="tip-library"
        label={t("library")}
        hint={t("libraryHint")}
        value={search}
        onChange={setSearch}
      />
      {items.length > 0 ? (
        <Section>
          {items.slice(0, LISTED).map((item, i, all) => (
            <Row
              key={item.id}
              last={i === all.length - 1}
              onPress={() => onChoose({ id: item.versionId, title: item.title })}
              testID="tip-library-item"
            >
              <Body>{item.title}</Body>
            </Row>
          ))}
        </Section>
      ) : null}
    </View>
  );
}
