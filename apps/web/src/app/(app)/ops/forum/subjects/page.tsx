// SPDX-License-Identifier: AGPL-3.0-only
// The forums on other subjects (P3.42 part C1, F7): whether there are any, and
// all of them by name, since whoever runs the service answers for it. One is
// closed with a reason that its moderators read; for one that nobody
// moderates, a member can be asked.
import { FORUM_NAME_MAX, FORUM_REASON_MAX, isUuid } from "@laganda/shared";
import { LinkButton, openerClass, Tabs } from "@laganda/ui/links";
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";

import {
  ActionForm,
  buttonClass,
  inputClass,
  secondaryButtonClass,
} from "../../../../../components/action-form.tsx";
import { FormError, Notice } from "../../../../../components/form-error.tsx";
import { MoreOf } from "../../../../../components/forum-queue.tsx";
import { forumFacts, memberName } from "../../../../../components/forums.tsx";
import { one, opsFormats, type OpsPageProps, ReasonField } from "../../../../../components/ops.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { PlainText } from "../../../../../components/support.tsx";
import {
  getOpsForum,
  getOpsSubjectForumMembers,
  getOpsSubjectForums,
} from "../../../../../server/data.ts";

const BASE = "/ops/forum/subjects";
const DONE = ["saved", "subjectClosed", "subjectOpened", "subjectAsked"] as const;

export async function generateMetadata() {
  return { title: (await getTranslations())("ops.forum.subjects.title") };
}

/** Its members, to ask one of them to moderate. */
async function Ask({
  forum: { id: forumId, name },
  cursor,
}: {
  forum: { id: string; name: string };
  cursor: string;
}) {
  const [t, members] = await Promise.all([
    getTranslations(),
    getOpsSubjectForumMembers(forumId, cursor || null),
  ]);
  if (!members || members.items.length === 0) {
    return <p className="text-sm text-muted">{t("ops.forum.subjects.noMembers")}</p>;
  }
  return (
    <>
      <ul className="divide-y divide-border" data-testid="ops-forums-members">
        {members.items.map((m) => (
          <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <span className="min-w-0 break-words">{memberName(t, m.person)}</span>
            {m.person ? (
              <ActionForm action="ops-forums-ask">
                <input type="hidden" name="forumId" value={forumId} />
                <input type="hidden" name="memberId" value={m.id} />
                <button type="submit" className={secondaryButtonClass}>
                  {t("forums.moderate.ask")}
                </button>
              </ActionForm>
            ) : null}
          </li>
        ))}
      </ul>
      <MoreOf
        base={BASE}
        query={{ unmoderated: "1", q: name, ask: forumId }}
        cursor={members.nextCursor}
      />
    </>
  );
}

export default async function OpsSubjectForumsPage({ searchParams }: OpsPageProps) {
  const query = await searchParams;
  const unmoderated = one(query.unmoderated) === "1";
  const asked = one(query.q).trim().slice(0, FORUM_NAME_MAX);
  const ask = isUuid(one(query.ask)) ? one(query.ask) : "";
  const cursor = one(query.cursor);
  const [t, format, forum, page] = await Promise.all([
    getTranslations(),
    opsFormats(),
    getOpsForum(),
    // While one is asked in, the cursor is that of its members.
    getOpsSubjectForums(unmoderated, asked, ask ? null : cursor || null),
  ]);
  if (!forum || !page) forbidden();
  const done = DONE.find((d) => d === query.done);
  const on = forum.subjects === true;
  return (
    <div className="max-w-2xl space-y-8" data-testid="ops-forum-subjects">
      <div className="space-y-2">
        <PageHeading helpTopic="ops.forums">{t("ops.forum.subjects.title")}</PageHeading>
        <p className="text-muted">{t("ops.forum.subjects.intro")}</p>
      </div>
      <FormError code={query.error} />
      {done ? <Notice>{t(`ops.forum.done.${done}`)}</Notice> : null}

      <section aria-labelledby="switch" className="space-y-3">
        <h2 id="switch" className="text-lg font-semibold">
          {t(on ? "ops.forum.subjects.on" : "ops.forum.subjects.off")}
        </h2>
        <p className="max-w-prose text-sm">
          {t(on ? "ops.forum.subjects.onText" : "ops.forum.subjects.offText")}
        </p>
        <details>
          <summary className={openerClass}>
            {t(on ? "ops.forum.subjects.turnOff" : "ops.forum.subjects.turnOn")}
          </summary>
          <ActionForm
            action="ops-forum-subjects"
            className="mt-2 max-w-prose space-y-3"
            testId="ops-forums-switch"
          >
            <input type="hidden" name="on" value={on ? "0" : "1"} />
            <ReasonField />
            <button type="submit" className={buttonClass}>
              {t(on ? "ops.forum.subjects.turnOff" : "ops.forum.subjects.turnOn")}
            </button>
          </ActionForm>
        </details>
      </section>

      <section aria-labelledby="forums" className="space-y-3">
        <h2 id="forums" className="text-lg font-semibold">
          {t("ops.forum.subjects.list")}
        </h2>
        <form method="get" action={BASE} role="search" className="flex gap-2">
          <input
            type="search"
            name="q"
            required
            minLength={2}
            maxLength={FORUM_NAME_MAX}
            defaultValue={asked}
            autoComplete="off"
            aria-label={t("forums.search.label")}
            placeholder={t("forums.search.label")}
            className={inputClass}
          />
          <button type="submit" className={secondaryButtonClass}>
            {t("forum.search.submit")}
          </button>
        </form>
        <Tabs
          label={t("ops.forum.subjects.list")}
          items={[
            {
              key: "all",
              href: BASE,
              label: t("ops.forum.subjects.all"),
              current: !unmoderated,
            },
            {
              key: "unmoderated",
              href: `${BASE}?unmoderated=1`,
              label: forum.subjectsWithoutModerator
                ? t("forums.moderate.count", {
                    part: t("ops.forum.subjects.unmoderated"),
                    count: forum.subjectsWithoutModerator,
                  })
                : t("ops.forum.subjects.unmoderated"),
              current: unmoderated,
              testId: "ops-forums-unmoderated",
            },
          ]}
        />
        {page.items.length === 0 ? (
          <p className="text-muted">
            {t(
              asked
                ? "forums.search.none"
                : unmoderated
                  ? "ops.forum.subjects.noneUnmoderated"
                  : "ops.forum.subjects.none",
            )}
          </p>
        ) : (
          <ul className="divide-y divide-border" data-testid="ops-forums-list">
            {page.items.map((f) => {
              const stopped = f.state === "closed_by_operator";
              return (
                <li key={f.id} className="space-y-2 py-4" data-state={f.state}>
                  <div>
                    <h3 className="break-words font-semibold">{f.name}</h3>
                    <p className="break-words text-sm text-muted">
                      {[
                        t(`ops.forum.subjects.states.${f.state}`),
                        ...forumFacts(t, f),
                        t("forums.members", { count: f.members }),
                        t("ops.forum.subjects.moderators", { count: f.moderators }),
                        format.day(f.createdAt),
                      ].join(" · ")}
                    </p>
                  </div>
                  <PlainText>{f.description}</PlainText>
                  {f.closedReason ? (
                    <div className="max-w-prose">
                      <p className="text-sm font-medium">{t("ops.forum.decisions.reason")}</p>
                      <PlainText>{f.closedReason}</PlainText>
                    </div>
                  ) : null}
                  {f.state === "unmoderated" ? (
                    ask === f.id ? (
                      <Ask forum={f} cursor={cursor} />
                    ) : (
                      <LinkButton
                        href={`${BASE}?${new URLSearchParams({ unmoderated: "1", q: f.name, ask: f.id })}`}
                        data-testid="ops-forums-ask"
                      >
                        {t("ops.forum.subjects.ask")}
                      </LinkButton>
                    )
                  ) : null}
                  {stopped ? (
                    <ActionForm action="ops-forums-open">
                      <input type="hidden" name="forumId" value={f.id} />
                      <button type="submit" className={secondaryButtonClass}>
                        {t("forums.moderate.openTitle")}
                      </button>
                    </ActionForm>
                  ) : (
                    <details data-testid="ops-forums-close">
                      <summary className={openerClass}>{t("forums.moderate.closeTitle")}</summary>
                      <ActionForm action="ops-forums-close" className="mt-2 max-w-prose space-y-3">
                        <input type="hidden" name="forumId" value={f.id} />
                        <label className="block space-y-1">
                          <span className="block text-sm font-medium">
                            {t("ops.forum.subjects.why")}
                          </span>
                          <textarea
                            name="reason"
                            required
                            rows={2}
                            maxLength={FORUM_REASON_MAX}
                            className={inputClass}
                          />
                          <span className="block text-xs text-muted">
                            {t("ops.forum.subjects.whyHelp")}
                          </span>
                        </label>
                        <button type="submit" className={buttonClass}>
                          {t("forums.moderate.closeTitle")}
                        </button>
                      </ActionForm>
                    </details>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {ask ? null : (
          <MoreOf
            base={BASE}
            query={{
              ...(unmoderated ? { unmoderated: "1" } : {}),
              ...(asked ? { q: asked } : {}),
            }}
            cursor={page.nextCursor}
          />
        )}
      </section>
    </div>
  );
}
