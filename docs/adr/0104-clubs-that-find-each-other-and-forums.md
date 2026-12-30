# 0104 — Clubs that find each other, forums, and moving a match

**Status:** Accepted (2026-12-29, the maintainer's decisions of that day). To be
built in P3.42, in the order A, B, C, D. Parts B and C are built when their
assessment (`docs/dpia-forum.md`) is approved. Extends ADR 0084 (support) and
answers one question of D.5: where clubs talk about Laganda. How clubs govern
Laganda stays open and is discussed with the maintainer first.

**Context.** A club manager can write to the operator (ADR 0084), but the page
is one of many under Administration, a member has no way at all, and the same
question is answered again for every club. Clubs with the same activity and the
same everyday problems do not see each other in Laganda. When a club cannot
play on Saturday, its leader looks for phone numbers and asks five people.

**Decision.**

*A. Hjälp och support, and clubs nearby*

1. **One entry, "Hjälp och support",** in the menu of the web and the app, for
   everybody who is logged in. It leads to the help, to the support for those
   who may write to it, else to whom to ask in one's own club, and later to the
   forum. Members do not get a support channel of their own: what concerns
   their data is their club's.
2. **"Föreningar i närheten":** clubs with the same activity, the nearest
   first. The activity comes from the groups' own (ADR 0073, or their sport),
   the place from where the club is. One can choose another of one's club's
   activities and how far away. The clubs may be in another country.
3. **What is shown is about clubs, never about people:** name, town, the
   activities in common, how far it is in steps, the club's public page and its
   own contact address when it has made them public. Not the names, times,
   places or sizes of groups, not who is a member or leads, no street address
   (it is often somebody's home), and no exact distance.
4. **The club decides.** A club that can be found in "Hitta en förening" is
   shown, one by invitation only is not, and a switch of its own changes that
   either way. Turning it off works at once.
5. **The place** is one that the club chooses among its own; until it has, the
   place where most of its activities have been. A club without a place with
   coordinates is found by town only, last in the list. The coordinates are
   never sent to anybody.

*B. The Laganda forum*

6. **One forum about Laganda** with three parts: questions, wishes, and news
   from the operator. Whoever asked marks the answer that helped; wishes can be
   voted for. Votes advise. The maintainer decides what is built until D.5 has
   been discussed.
7. **What concerns a member never belongs there.** The form says so and leads
   to the support instead. Before a question is sent, the help pages and
   questions that are like it are shown.
8. **From 18 years, logged in, with one's name and club.** Without a birth date
   one is not 18. Somebody with a protected identity reads, and does not write.
   Nothing can be read without logging in, nor by search engines; the operator
   can move a good answer into the open help, without names.
9. **No private messages** between people who have met only in a forum.
10. **Reporting, moderators, reasons.** Every post can be reported; a hidden
    post says why, and its author can object. One can hide another person's
    posts for oneself.

*C. Forums on any subject*

11. **Started by club managers and leaders,** for an activity, a district or a
    subject. Open, by approval, or by invitation. Whoever starts one names at
    least one more moderator. "Föreningar i närheten" suggests the forums of
    one's activity and the clubs to invite.
12. **A forum can have one chat for all its members,** with the chat that
    exists (ADR 0016) and without children in it. No other chats come from it.
13. A forum without a moderator is closed for new posts after 30 days.

*D. Moving a match or a gathering*

14. **A request, not a discussion.** A leader proposes up to five times, the
    leaders of the other teams answer for each, and the one who asked chooses
    among those that all can. Only then does the activity change, in each
    team's own calendar and with its ordinary notices.
15. **Who said yes is always clear:** person, team and time, in each club's own
    log. A club sees of another only the team, the leader who answers and the
    answers.
16. **The federation's rules hold.** Laganda reminds of reporting the move and
    never says that it is approved.
17. A team that is not in Laganda gets a link by e-mail from the leader, where
    somebody answers for it without an account. The link says nothing about any
    member.

**Consequences.** For the first time people of different clubs see each other's
names on purpose. The forums are the operator's responsibility, not a club's:
rules of its own, somebody who moderates, and the duties of a hosting service
in the EU's Digital Services Act, which a lawyer reads before start. Moderating
costs time and no money at first; storage is text and a few pictures, far below
the films'. All of it is free for clubs. `FEATURE_FORUM` is off until the
assessment's conditions are met; a self-hosted installation can leave it off.

**Not chosen.** A forum program beside Laganda: another login, another place for
personal data, and no way to know who leads a team. A forum open to the world:
adults' names beside their club, for everybody and for good. Forums for those
under 18: adults and children who do not know each other, without a guardian.
Letting the forum decide a move: nobody could tell what was agreed.

## As built: part A (migration 0216)

- **Kept ready.** `club_nearby_activities` has a row per club and activity
  (`app.refresh_nearby_club()`): the club's name, town and country, and the
  square of the map its place is in. The list starts from the squares around
  one's own club, through the index on activity and square, so its cost follows
  what is nearby and not the country. A change to the club itself (its name,
  town, status, who may join, the switch, the place) is there at once, through
  a trigger; the groups' activities and the usual place are read once a night
  (`clubs:nearby`), so a new group counts from the next day.
- **Squares, not points.** A square is 0.06 degrees of latitude, about 6.7 km,
  and as wide. The step between two clubs is counted from the middles of their
  squares: every club in a square gets the same answer, so asking from many
  places with every distance tells the square and nothing closer. That is about
  a town. In a large city it is a part of the city; the squares can be made
  larger without changing the API.
- **Steps:** under 10, 10-25, 25-50 and 50-100 km, then "same town" for clubs
  where one of the two has no place with coordinates (same country, same name
  of the town). Nothing further away than 100 km is listed.
- **The place** is the one chosen, else the club's own with most activities in
  the last year. Only the club's own places can be chosen; a place that is
  removed counts no longer.
- **The switch** has three states: not chosen (decision 4's rule about "Hitta en
  förening" holds), shown, not shown. A club by invitation only can switch
  itself on. Suspended and closed clubs are never there.
- **The public page and the contact address** are there only while the club's
  page is on (and in its plan), and the address only when the club shows it.
- **Everybody in the club** may open the list, children's own accounts too: it
  holds nothing about people. Changing the switch and the place needs
  `club.settings.update`, with audit and history; there is no new permission.
- **"Hjälp och support"** is `/support` on the web, in the menu beside and at the
  end of "Mer" on a phone, and a screen under "Mer" in the app. Whom to ask in
  one's club is the club's page with its administrators, each shown as the
  reader may see them. The app opens the web to write to the support.
