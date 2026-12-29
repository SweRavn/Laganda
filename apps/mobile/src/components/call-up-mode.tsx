// SPDX-License-Identifier: AGPL-3.0-only
// Whether a call-up follows its group, so that those who join later are
// called up too, or is only those the leader picks (ADR 0101 decision 4).

import { useTranslations } from "use-intl";

import { Choice } from "./form.tsx";

export function CallUpModeChoice({
  follows,
  onChange,
}: {
  follows: boolean;
  onChange: (follows: boolean) => void;
}) {
  const t = useTranslations();
  return (
    <Choice
      label={t("callUp.later")}
      name="call-up-mode"
      value={follows ? "follows" : "picked"}
      onChange={(mode) => onChange(mode === "follows")}
      options={[
        { value: "follows", label: t("invitees.whole") },
        { value: "picked", label: t("invitees.selected") },
      ]}
      hint={t(follows ? "invitees.wholeHint" : "invitees.selectedHint")}
    />
  );
}
