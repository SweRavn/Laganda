// SPDX-License-Identifier: AGPL-3.0-only
// Who decides about a place's bookings (P3.15 part D, ADR 0079): the club, or
// the system of whoever owns it, and which of the place's spaces is which
// there. Shown when the club has such a system connected.
import type { BookingSource } from "@laganda/shared";
import { getTranslations } from "next-intl/server";

import { ActionForm, buttonClass, inputClass } from "./action-form.tsx";

export async function BookingSourceForm({
  source,
  clubId,
  locationId,
}: {
  source: BookingSource;
  clubId: string;
  locationId: string;
}) {
  if (source.systems.length === 0) return null;
  const t = await getTranslations("facilities.source");
  const nameOf = ({ name, status }: BookingSource["systems"][number]) =>
    status === "stopped"
      ? t("stopped", { name })
      : status === "paused"
        ? t("paused", { name })
        : name;
  const choice = "flex items-center gap-2 font-medium";
  return (
    <section
      aria-labelledby="booking-source-title"
      className="space-y-3 border-t border-border pt-6"
      data-testid="booking-source"
    >
      <h2 id="booking-source-title" className="text-lg font-semibold">
        {t("title")}
      </h2>
      <p className="max-w-prose text-sm text-muted">{t("intro")}</p>
      <ActionForm action="booking-source" className="space-y-4" testId="booking-source-form" guard>
        <input type="hidden" name="clubId" value={clubId} />
        <input type="hidden" name="locationId" value={locationId} />
        {source.spaces.map((s) => (
          <input key={s.id} type="hidden" name="spaceId" value={s.id} />
        ))}
        <fieldset className="space-y-4" aria-labelledby="booking-source-title">
          <label className={choice}>
            <input
              type="radio"
              name="system"
              value=""
              defaultChecked={source.connectionId === null}
            />
            {t("club")}
          </label>
          {source.systems.map((system) => {
            const chosen = system.connectionId === source.connectionId;
            return (
              // The spaces are shown for the system that is chosen; without
              // JavaScript too (has-checked).
              <div key={system.connectionId} className="group space-y-3">
                <label className={choice}>
                  <input
                    type="radio"
                    name="system"
                    value={system.connectionId}
                    defaultChecked={chosen}
                    data-testid="booking-source-system"
                  />
                  {nameOf(system)}
                </label>
                <fieldset className="hidden space-y-2 ps-6 group-has-[input[type=radio]:checked]:block">
                  <legend className="text-sm font-medium">{t("which")}</legend>
                  <p className="text-sm text-muted">{t("whichHint")}</p>
                  {source.spaces.map((space) => (
                    <label
                      key={space.id}
                      className="grid items-center gap-x-3 text-sm sm:grid-cols-2"
                    >
                      {space.name}
                      <select
                        name={`ref.${system.connectionId}.${space.id}`}
                        defaultValue={chosen ? (space.externalRef ?? "") : ""}
                        className={inputClass}
                      >
                        <option value="">{t("notThere")}</option>
                        {system.spaces.map((s) => (
                          <option key={s.ref} value={s.ref}>
                            {s.name}
                          </option>
                        ))}
                      </select>
                    </label>
                  ))}
                </fieldset>
              </div>
            );
          })}
        </fieldset>
        {source.unknownThere > 0 ? (
          <p
            className="rounded-md bg-protected-soft px-3 py-2 text-sm"
            data-testid="booking-source-unknown"
          >
            {t("unknown", { count: source.unknownThere })}
          </p>
        ) : null}
        {source.connectionId === null ? null : <p className="text-sm text-muted">{t("leave")}</p>}
        <button type="submit" className={buttonClass} data-testid="booking-source-save">
          {t("save")}
        </button>
      </ActionForm>
    </section>
  );
}
