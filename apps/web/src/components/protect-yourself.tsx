// SPDX-License-Identifier: AGPL-3.0-only
// Protected identity (P1.12): a guardian's name can reveal the child, so the
// guardian of a protected child is asked to protect themselves too: at once
// when the child was just protected, else a hint that can be hidden.
import { TextLink } from "@laganda/ui/links";
import { getTranslations } from "next-intl/server";

import { getPerson } from "../server/data.ts";
import { ActionForm, buttonClass } from "./action-form.tsx";
import { DismissibleHint } from "./dismissible-hint.tsx";

export async function ProtectYourself({ selfId, ask }: { selfId: string; ask: boolean }) {
  const [t, me] = await Promise.all([getTranslations(), getPerson(selfId, null)]);
  if (me.protection?.global) return null;
  return ask ? (
    <div
      className="space-y-2 rounded-md border border-protected bg-protected-soft p-3"
      data-testid="protect-yourself"
    >
      <p>{t("protection.protectYourself")}</p>
      <ActionForm action="set-protection">
        <input type="hidden" name="personId" value={selfId} />
        <input type="hidden" name="protected" value="1" />
        <button type="submit" className={buttonClass} data-testid="protect-yourself-confirm">
          {t("protection.protectYourselfAction")}
        </button>
      </ActionForm>
    </div>
  ) : (
    <DismissibleHint storageKey="protect-yourself-hint" hideLabel={t("protection.hide")}>
      <p>{t("protection.guardianHint")}</p>
      <TextLink href="/me/privacy#protected-identity">
        {t("protection.protectYourselfAction")}
      </TextLink>
    </DismissibleHint>
  );
}
