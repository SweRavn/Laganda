// SPDX-License-Identifier: AGPL-3.0-only
// The frame around every signed-in page: top bar with the club switcher,
// main navigation, "viewing as" switcher and user menu; the development and
// "viewing as" banners. On a phone the top bar is one row, and the main
// navigation opens from "Mer" in the bar at the bottom (ADR 0055, rule 13):
// the same elements, placed by @laganda/ui/frame.css. Data comes from /me, /me/clubs and /me/wards, read in
// parallel.

import { ClubSwitcher, formatDateTime, Menu, type MenuItem, personLabel } from "@laganda/ui";
import { PhoneBar } from "@laganda/ui/links";
import { getLocale, getTimeZone, getTranslations } from "next-intl/server";
import type { ReactNode } from "react";

import { headerClass, isPlainLook, markHref } from "../server/club-look.ts";
import { getMenuClub, getPageLook } from "../server/context.ts";
import {
  currentPath,
  getMe,
  getMyClubs,
  getMyWards,
  getUnreadCount,
  requireSession,
} from "../server/data.ts";
import { ActionForm } from "./action-form.tsx";
import { ADMINISTRATION_PERMISSIONS } from "./administration.ts";
import { HeaderPicture, PrintedClub } from "./club-header.tsx";
import { LOGOUT_FORM } from "./frame-forms.ts";
import { FunctionSearch } from "./function-search/box.tsx";
import { myPageOf, myPagesOf } from "./my-pages.ts";
import { NewsButton } from "./news/button.tsx";
import { entryOf, MENU_SECTIONS, partsFor, sectionOf } from "./sections.ts";
import { wardEntries } from "./ward-labels.ts";

export const VIEWING_AS_FORM = "viewing-as-form";
const ALL_CLUBS_FORM = "all-clubs-form";
/** The main navigation, opened from the phone's bar. */
const MENU = "menu";
/** What a phone always shows, as the app's tabs; the rest is under "Mer". */
const PLACES: ReadonlySet<string> = new Set(["home", "chat", "announcements"]);

interface NavItem {
  key: string;
  href: string;
  label: string;
  current: boolean;
}

export async function AppFrame({
  children,
  counted = false,
}: {
  children: ReactNode;
  /**
   * The page is one of those whose use is counted while the installation has
   * that on (ADR 0109): the pages behind the login, but for the operators' own.
   */
  counted?: boolean;
}) {
  const session = await requireSession();
  const [t, locale, timeZone, me, clubs, wards, club, path, unread, look] = await Promise.all([
    getTranslations(),
    getLocale(),
    getTimeZone(),
    getMe(),
    getMyClubs(),
    getMyWards(),
    getMenuClub(),
    currentPath(),
    getUnreadCount(),
    getPageLook(),
  ]);
  const csrf = session.record.csrf;
  const pathname = new URL(path, "https://internal.invalid").pathname;
  // My clubs, and my children's that I am not in myself.
  const choices = [
    ...clubs.clubs.map((c) => c.club),
    ...wards.wards.flatMap((w) => w.clubs ?? []),
  ].filter((c, i, every) => every.findIndex((other) => other.id === c.id) === i);
  const actingFor = wards.wards.filter((w) => w.rights.includes("act_on_behalf"));
  const viewingAs = actingFor.find((w) => w.person.id === session.record.viewingAs) ?? null;
  const myName = personLabel(me.person);
  // The page itself shows them, and that marks them as seen.
  const onNews = pathname === "/news";
  const news = onNews ? 0 : Math.min(me.unseenNews ?? 0, 99);
  const countsUse = counted && me.useStatistics === true && !/^\/ops(\/|$)/.test(pathname);

  // Two rows (ADR 0055, rule 12): what is one's own, and below it the chosen club.
  const mine: NavItem[] = [
    // Home is "Mitt schema" too (P2.7d): an activity's page belongs to it.
    {
      key: "home",
      href: "/",
      label: t("nav.home"),
      current: pathname === "/" || pathname.startsWith("/activit"),
    },
    // "Mina chattar" (P2.1): every chat across clubs and groups.
    {
      key: "chat",
      href: "/me/chats",
      label: t("nav.chat"),
      current: pathname.startsWith("/me/chats") || /^\/clubs\/[^/]+\/chats/.test(pathname),
    },
    // "Anslagstavlan" (P2.3): the announcements of the viewer's clubs and groups.
    {
      key: "announcements",
      href: "/me/announcements",
      label: t("nav.announcements"),
      current:
        pathname.startsWith("/me/announcements") ||
        /^\/clubs\/[^/]+\/announcements\/[0-9a-f-]{36}/.test(pathname),
    },
    // "Mina uppgifter" (P2.4): the viewer's and their children's action items.
    {
      key: "tasks",
      href: "/me/tasks",
      label: t("nav.tasks"),
      current: pathname.startsWith("/me/tasks"),
    },
    // "Mina samåkningar" (P2.5): the viewer's drives and their family's seats.
    {
      key: "carpools",
      href: "/me/carpools",
      label: t("nav.carpools"),
      current: pathname.startsWith("/me/carpools") || pathname.startsWith("/me/expenses"),
    },
    // "Mina dokument" (P2.2): the newest files of the viewer's groups and clubs.
    {
      key: "documents",
      href: "/me/documents",
      label: t("nav.documents"),
      current: pathname.startsWith("/me/documents"),
    },
  ];
  // The chosen club's pages, on every page (context.ts): no page may take
  // them away. Only "Alla föreningar" in the switcher does. What belongs
  // together has one entry and tabs on its pages (sections.ts).
  const ofClub: NavItem[] = [];
  if (club) {
    const base = `/clubs/${club.id}`;
    const permissions = club.mine?.permissions ?? [];
    const path = pathname.startsWith(`${base}/`) ? pathname.slice(base.length) : null;
    const here = path ? sectionOf(path, MENU_SECTIONS) : null;
    const sections = MENU_SECTIONS.flatMap((section) => {
      const parts = partsFor(section, permissions);
      return parts.length > 0 ? [{ section, parts }] : [];
    });
    const inMenu = sections.some((s) => s.section === here?.section);
    ofClub.push(
      {
        key: "club",
        href: base,
        label: t("nav.club"),
        // The clubs nearby are read from the club's page (P3.42).
        current: pathname === base || path === "/nearby",
      },
      {
        key: "groups",
        href: `${base}/groups`,
        label: t("nav.groups"),
        current: pathname.startsWith(`${base}/groups`) || pathname.startsWith("/groups/"),
      },
      ...sections.map(({ section, parts }) => ({
        key: section.key,
        href: `${base}${entryOf(section, parts).path}`,
        label: t(entryOf(section, parts).label),
        current:
          // An announcement opened from the board belongs to the board.
          (here?.section === section && !mine[2]!.current) ||
          (section.key === "calendar" && /^\/(events|booking-requests)\//.test(pathname)),
      })),
    );
    // The club's administration in one place (P2.7c): places, roles,
    // settings, money, logs and the rest are there.
    if (permissions.some((p) => ADMINISTRATION_PERMISSIONS.has(p))) {
      ofClub.push({
        key: "administration",
        href: `${base}/administration`,
        label: t("administration.nav"),
        current:
          path !== null &&
          !inMenu &&
          !ofClub.some((item) => item.current) &&
          !/^\/(chats|announcements)(\/|$)/.test(path),
      });
    }
  }

  // The forums are reached from the help and support (P3.42).
  const inHelp = pathname === "/support" || /^\/forums?(\/|$)/.test(pathname);
  // What is about oneself is a submenu of its own; the same list as on /me/profile.
  const myPage = myPageOf(pathname);
  // Who may start a club, or ask for one, whatever clubs they have (ADR 0018). The page says which.
  const startsClubs = me.clubCreation === "create" || me.clubCreation === "request";
  const startingClub = pathname === "/clubs/new";
  const userMenu: MenuItem[] = [
    {
      kind: "sub",
      key: "me",
      label: t("userMenu.profile"),
      current: myPage !== undefined,
      items: myPagesOf(me).map((group) =>
        group.pages.map(([key, path, label]) => ({
          label: t(label),
          href: `/me/${path}`,
          ...(key === myPage ? { current: true } : {}),
        })),
      ),
    },
    ...(startsClubs
      ? [
          {
            kind: "link" as const,
            key: "new-club",
            label: t("userMenu.newClub"),
            href: "/clubs/new",
            ...(startingClub ? { current: true } : {}),
          },
        ]
      : []),
    // Only for those who run the installation (P3.26); the console asks the API itself.
    ...(me.operator
      ? [
          {
            kind: "link" as const,
            key: "ops",
            label: t("ops.title"),
            href: "/ops",
            ...(pathname === "/ops" || pathname.startsWith("/ops/") ? { current: true } : {}),
          },
        ]
      : []),
    // The help, the support and whom to ask (P3.42); on a phone also under "Mer".
    {
      kind: "link",
      key: "help",
      label: t("helpSupport.title"),
      href: "/support",
      ...(inHelp ? { current: true } : {}),
    },
    {
      kind: "link",
      key: "about",
      label: t("userMenu.about"),
      href: "/about",
      ...(pathname === "/about" ? { current: true } : {}),
    },
    { kind: "separator", key: "sep" },
    { kind: "submit", key: "logout", label: t("userMenu.logout"), form: LOGOUT_FORM },
  ];

  const viewable = [
    { id: "", label: `${t("viewingAs.self")} (${myName})` },
    ...wardEntries(actingFor, {
      noClub: t("viewingAs.noClub"),
      possibleDuplicate: t("viewingAs.possibleDuplicate"),
    }),
  ];

  return (
    <>
      <header
        className={`border-club-line bg-surface print:hidden ${look && !isPlainLook(look) ? `border-b-4 ${headerClass(look)}` : "border-b"}`}
      >
        <HeaderPicture look={look} />
        <div className="topbar">
          <a href="/">
            {/* Low: a preloaded picture competes with the style sheet (docs/performance.md). */}
            <img src={markHref(look)} alt="" width={28} height={28} fetchPriority="low" />
            <span>{t("common.appName")}</span>
          </a>
          {choices.length > 0 ? (
            <span className="tb-club">
              <ClubSwitcher
                clubs={choices.map((c) => ({ id: c.id, name: c.name, href: `/clubs/${c.id}` }))}
                currentId={club?.id ?? null}
                label={t("clubSwitcher.label", { club: club?.name ?? t("clubSwitcher.all") })}
                placeholder={club?.name ?? t("clubSwitcher.all")}
                prefix={t("clubSwitcher.prefix")}
                all={{ label: t("clubSwitcher.all"), form: ALL_CLUBS_FORM }}
                logo={look?.logo?.small}
              />
            </span>
          ) : null}
          <FunctionSearch
            clubId={club?.id ?? null}
            locale={locale}
            texts={{
              label: t("functionSearch.label"),
              placeholder: t("functionSearch.placeholder"),
              help: t("functionSearch.help"),
              loading: t("functionSearch.loading"),
              failed: t("functionSearch.failed"),
              count: [0, 1, 2].map((count) =>
                t("functionSearch.count", { count }).replace("2", "#"),
              ) as [string, string, string],
            }}
          />
          {/* Two rows of their own. On a phone a sheet, the same two lists with their names. */}
          <nav id={MENU} popover="auto" aria-label={t("nav.label")} className="mainmenu">
            {[mine, ofClub].map((items, i) =>
              items.length > 0 ? (
                <ul
                  key={i}
                  aria-label={i === 0 ? t("nav.mine") : club?.name}
                  className="mainnav sidescroll"
                >
                  {items.map((item) => (
                    <li key={item.key} {...(PLACES.has(item.key) ? { className: "place" } : {})}>
                      <a
                        href={item.href}
                        {...(item.current ? { "aria-current": "page" } : {})}
                        data-testid={`nav-${item.key}`}
                      >
                        {item.label}
                      </a>
                    </li>
                  ))}
                </ul>
              ) : null,
            )}
            {/* Only on a phone: elsewhere it is in the menu beside. */}
            <div className="mainnav viewas">
              {startsClubs ? (
                <a
                  href="/clubs/new"
                  {...(startingClub ? { "aria-current": "page" } : {})}
                  data-testid="nav-new-club"
                >
                  {t("userMenu.newClub")}
                </a>
              ) : null}
              <a
                href="/support"
                {...(inHelp ? { "aria-current": "page" } : {})}
                data-testid="nav-help"
              >
                {t("helpSupport.title")}
              </a>
            </div>
            {actingFor.length > 0 ? (
              <div role="group" aria-label={t("viewingAs.label")} className="mainnav viewas">
                {viewable.map((w) => (
                  <button
                    key={w.id}
                    type="submit"
                    form={VIEWING_AS_FORM}
                    name="personId"
                    value={w.id}
                    {...(w.id === (viewingAs?.person.id ?? "") ? { "aria-current": "true" } : {})}
                  >
                    {w.label}
                  </button>
                ))}
              </div>
            ) : null}
          </nav>
          <div>
            <a
              href="/me/notifications"
              aria-label={t("notifications.bell", { count: unread ?? 0 })}
              {...(pathname.startsWith("/me/notifications") ? { "aria-current": "page" } : {})}
              data-testid="notifications-bell"
              className="i-bell"
            >
              {unread ? (
                <span aria-hidden="true" data-testid="notifications-badge">
                  {unread >= 100 ? "99+" : unread}
                </span>
              ) : null}
            </a>
            {/* What is new in the product (P3.49): a menu with a script, the page /news without. */}
            <NewsButton
              count={news}
              labels={[t("whatsNew.button", { count: 0 }), t("whatsNew.button", { count: news })]}
              csrf={csrf}
              current={onNews}
            />
            {/* On a phone the same choice is in the menu under "Mer". */}
            {actingFor.length > 0 ? (
              <span className="tb-as">
                <Menu
                  label={t("viewingAs.label")}
                  testId="viewing-as"
                  trigger={
                    <span className="truncate">
                      {t("viewingAs.label")}
                      {": "}
                      {viewingAs ? personLabel(viewingAs.person) : t("viewingAs.self")}
                    </span>
                  }
                  items={viewable.map((w): MenuItem => ({
                    kind: "submit",
                    key: w.id || "self",
                    label: w.label,
                    form: VIEWING_AS_FORM,
                    name: "personId",
                    value: w.id,
                  }))}
                />
              </span>
            ) : null}
            <span className="tb-me">
              <Menu
                label={t("userMenu.label")}
                testId="user-menu"
                trigger={<span className="truncate">{myName}</span>}
                items={userMenu}
              />
            </span>
          </div>
        </div>
      </header>
      <PrintedClub look={look} club={club?.name} />
      {session.record.devAuth ? (
        <p
          role="status"
          data-testid="dev-banner"
          className="bg-notice px-4 py-1 text-center text-sm text-notice-fg"
        >
          {t("devBanner", { name: myName })}
        </p>
      ) : null}
      {viewingAs ? (
        <div
          role="status"
          data-testid="viewing-as-banner"
          className="viewbar flex flex-wrap items-center justify-center gap-3 bg-viewing-as px-4 py-2 text-sm text-viewing-as-fg"
        >
          <span>{t("viewingAs.banner", { name: personLabel(viewingAs.person) })}</span>
          <button
            type="submit"
            form={VIEWING_AS_FORM}
            name="personId"
            value=""
            className="rounded-md border border-viewing-as-fg px-2 py-0.5"
          >
            {t("viewingAs.stop")}
          </button>
        </div>
      ) : null}
      {me.pendingDeletion ? (
        <div
          role="status"
          data-testid="deletion-banner"
          className="flex flex-wrap items-center justify-center gap-3 bg-notice px-4 py-2 text-sm text-notice-fg"
        >
          <span>
            {t("privacy.deletion.banner", {
              date: formatDateTime(me.pendingDeletion.scheduledFor, {
                locale,
                timeZone,
                dateStyle: "medium",
              }),
            })}
          </span>
          <ActionForm action="cancel-deletion" back={path}>
            <button
              type="submit"
              className="rounded-md border border-notice-fg px-2 py-0.5"
              data-testid="banner-cancel-deletion"
            >
              {t("privacy.deletion.bannerCancel")}
            </button>
          </ActionForm>
        </div>
      ) : null}
      <form id={LOGOUT_FORM} method="post" action="/auth/logout" hidden>
        <input type="hidden" name="csrf" value={csrf} />
      </form>
      <form id={ALL_CLUBS_FORM} method="post" action="/me/current-club" hidden>
        <input type="hidden" name="csrf" value={csrf} />
      </form>
      <form id={VIEWING_AS_FORM} method="post" action="/me/viewing-as" hidden>
        <input type="hidden" name="csrf" value={csrf} />
        <input type="hidden" name="returnTo" value={path} />
      </form>
      {/* `data-use`: frame-keys.ts fetches what counts (use-statistics.ts). */}
      <main
        id="main"
        className="mx-auto w-full max-w-5xl flex-1 px-4 py-6"
        {...(countsUse ? { "data-use": "" } : {})}
      >
        {children}
      </main>
      <PhoneBar
        label={t("nav.places")}
        items={mine.filter((item) => PLACES.has(item.key))}
        more={{
          label: t("nav.more"),
          opens: MENU,
          current: [...mine, ...ofClub].some((item) => item.current && !PLACES.has(item.key)),
        }}
      />
    </>
  );
}
