// SPDX-License-Identifier: AGPL-3.0-only
// Parts of the pages about activity profiles (P3.23, ADR 0073): a profile's
// facts, and the profile's details about an
// activity, a group or a member as fields and as text.
import {
  activityKindName,
  enumKey,
  fieldValueText,
  profileChoiceName,
  profileFieldName,
  profileKindName,
  profileName,
  profileWord,
} from "@laganda/i18n";
import {
  ACTIVITY_KINDS,
  type ActivityProfileContent,
  type ActivityProfileList,
  type FieldWithValue,
  offeredKinds,
  PROFILE_WORDS,
  type ProfileField,
  type ProfileFieldTarget,
  type ProfileFieldValue,
  type ProfileFieldValues,
  type ProfileKind,
  suitsClub,
} from "@laganda/shared";
import { formatDateTime } from "@laganda/ui";
import { getLocale, getTranslations } from "next-intl/server";

import { ActionForm, inputClass } from "./action-form.tsx";
import { profileReferenceOf } from "./profile-reference.ts";
import { TapChoice } from "./tap-choice.tsx";

export type Translator = Awaited<ReturnType<typeof getTranslations<never>>>;

export { profileReferenceOf };

/** The profile of the groups that neither choose nor inherit one. */
export function clubProfile(list: ActivityProfileList) {
  const chosen = list.defaultProfile;
  // Nothing chosen is not "Allmänt": a team does some sport then (ADR 0093).
  const reference =
    chosen &&
    profileReferenceOf({
      id: "id" in chosen ? chosen.id : null,
      key: "key" in chosen ? chosen.key : null,
    });
  return {
    reference,
    profile: list.items.find((p) => profileReferenceOf(p) === reference) ?? null,
  };
}

/** What the club does, chosen with one tap (ADR 0055). */
export async function ClubProfileChoice({
  clubId,
  list,
  back,
  testId,
}: {
  clubId: string;
  list: ActivityProfileList;
  back?: string;
  testId: string;
}) {
  const t = await getTranslations();
  const { reference } = clubProfile(list);
  return (
    <ActionForm
      action="activity-profile-default"
      {...(back ? { back } : {})}
      className="flex flex-wrap gap-2"
    >
      <input type="hidden" name="clubId" value={clubId} />
      {list.items
        // Association work comes with the kind of group, and is no club's activity.
        .filter(
          (p) =>
            !p.archived && (suitsClub(p.content.family) || profileReferenceOf(p) === reference),
        )
        .map((p) => {
          const value = profileReferenceOf(p);
          return (
            <TapChoice
              key={value}
              name="profile"
              value={value}
              chosen={value === reference}
              disabled={!list.canManage}
              testId={`${testId}-${p.key ?? p.id}`}
            >
              {profileName(t, { key: p.key, name: p.content.name })}
            </TapChoice>
          );
        })}
    </ActionForm>
  );
}

/** Its words, kinds and details in a few lines. */
export async function ProfileFacts({ content }: { content: ActivityProfileContent }) {
  const t = await getTranslations();
  const words = PROFILE_WORDS.map((w) => profileWord(t, content.words, w)?.many).filter(Boolean);
  const facts = [
    { label: t("profiles.admin.words"), text: words.join(", ") },
    {
      label: t("profiles.admin.kinds"),
      text: content.kinds.map((k) => profileKindName(t, k)).join(", "),
    },
    {
      label: t("profiles.admin.fields"),
      text: content.fields.map((f) => profileFieldName(t, f)).join(", "),
    },
  ].filter((f) => f.text);
  if (facts.length === 0) return null;
  return (
    <dl className="grid grid-cols-[max-content_1fr] gap-x-3 gap-y-0.5 text-sm">
      {facts.map((f) => (
        <div key={f.label} className="contents">
          <dt className="text-muted">{f.label}</dt>
          <dd>{f.text}</dd>
        </div>
      ))}
    </dl>
  );
}

/** What a group offers for its activities: the kinds of its profile, and which of the usual it shows. */
export interface KindsOfProfile {
  kinds: readonly ProfileKind[];
  shows?: readonly string[] | undefined;
}

/** The choices of what an activity is: the usual kinds that suit the group, then the profile's own. */
export function kindOptions(
  t: Translator,
  profile: KindsOfProfile | undefined,
  /** The activity's own kind, which the profile may no longer have. */
  current?: { kind: string; kindLabel?: string | null; profileKind?: string | null },
): { value: string; label: string; base: string }[] {
  const kinds = profile?.kinds ?? [];
  const known = kinds.some((k) => k.key === current?.profileKind);
  const offered = offeredKinds(profile);
  const usual = ACTIVITY_KINDS.filter(
    (k) => k !== "other" && (offered.includes(k) || (k === current?.kind && !current.profileKind)),
  );
  return [
    ...usual.map((k) => ({
      value: k,
      label: t(enumKey("activityKinds", k)),
      base: k,
    })),
    ...kinds.map((k) => ({
      value: `profile.${k.key}`,
      label: profileKindName(t, k),
      base: k.base,
    })),
    ...(current?.profileKind && !known
      ? [
          {
            value: `profile.${current.profileKind}`,
            label: activityKindName(t, current),
            base: current.kind,
          },
        ]
      : []),
    { value: "other", label: t(enumKey("activityKinds", "other")), base: "other" },
  ];
}

/** One input per detail of the profile about this. */
export async function DetailFields({
  fields,
  on,
  values,
}: {
  fields: readonly ProfileField[];
  on: ProfileFieldTarget;
  values: ProfileFieldValues;
}) {
  const t = await getTranslations();
  const mine = fields.filter((f) => f.on === on);
  if (mine.length === 0) return null;
  const input = (field: ProfileField, value: ProfileFieldValue | undefined) => {
    const name = `field.${field.key}`;
    const options =
      field.type === "choice"
        ? field.choices.map((c) => ({ value: c.key, label: profileChoiceName(t, c) }))
        : field.type === "yes_no"
          ? [
              { value: "true", label: t("common.yes") },
              { value: "false", label: t("common.no") },
            ]
          : null;
    if (options) {
      return (
        <select
          name={name}
          className={inputClass}
          defaultValue={value === undefined ? "" : String(value)}
        >
          <option value="">{t("profiles.group.notGiven")}</option>
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      );
    }
    return (
      <input
        name={name}
        type={field.type === "date" ? "date" : "text"}
        {...(field.type === "number" ? { inputMode: "decimal" as const } : {})}
        maxLength={200}
        className={inputClass}
        defaultValue={value === undefined ? "" : String(value)}
      />
    );
  };
  return (
    <div className="grid gap-3 sm:grid-cols-2" data-testid="profile-details">
      {mine.map((field) => (
        <label key={field.key} className="block space-y-1">
          <span className="text-sm">{profileFieldName(t, field)}</span>
          <input type="hidden" name={`fieldType.${field.key}`} value={field.type} />
          {input(field, values[field.key])}
          {field.readers === "leaders" ? (
            <span className="text-xs text-muted">{t("profiles.group.leadersOnly")}</span>
          ) : null}
        </label>
      ))}
    </div>
  );
}

/** Details that are filled in, as rows of a description list. */
export async function DetailRows({ details }: { details: readonly FieldWithValue[] }) {
  const [t, locale] = await Promise.all([getTranslations(), getLocale()]);
  return details
    .filter((d) => d.value !== null)
    .map(({ field, value }) => (
      <div key={field.key} className="contents" data-testid="profile-detail">
        <dt className="text-muted">{profileFieldName(t, field)}</dt>
        <dd>{value === null ? null : detailText(t, locale, field, value)}</dd>
      </div>
    ));
}

export const detailText = (
  t: Translator,
  locale: string,
  field: ProfileField,
  value: ProfileFieldValue,
) =>
  fieldValueText(t, field, value, (date) =>
    formatDateTime(`${date}T12:00:00Z`, { locale, timeZone: "UTC", dateStyle: "medium" }),
  );

/** The fields with what is filled in, for the lists above. */
export const withValues = (
  fields: readonly ProfileField[],
  on: ProfileFieldTarget,
  values: ProfileFieldValues | undefined,
): FieldWithValue[] =>
  fields.filter((f) => f.on === on).map((field) => ({ field, value: values?.[field.key] ?? null }));
