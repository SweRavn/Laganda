# 0104 — Clubs that find each other, forums, and moving a match

**Status:** Accepted (2026-12-29, the maintainer's decisions of that day). To be
built in P3.42, in the order A, B, C, D. The assessment for parts B and C
(`docs/dpia-forum.md`) was approved 2026-12-30. Extends ADR 0084 (support) and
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
    Changed when it was built (part C2): the messages are in the forum's own
    tables, since those of ADR 0016 belong to one club in every row, and
    reporting, hiding, objecting and shutting out are there already.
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

## As built: part B (migration 0226)

Switched off (`FEATURE_FORUM`) until section 9 of `docs/dpia-forum.md` is done.
The assessment decides wherever it and this ADR differ.

- **The rules' text has not been read by the maintainer yet.** It is in the
  catalogues (`forum.rules.*`, sv, en and nb) with a version,
  `FORUM_RULES_VERSION`: a change of the text that matters raises it, and
  everybody accepts the rules again before the next post. The additions to the
  privacy notice are not in the product; they are proposed beside the change.
- **Tables for more than one forum.** `forums` has a kind (`product` is the only
  one) and a reach: nobody, the clubs in `forum_clubs`, or everyone. Every
  thread, post, picture, report and decision has its `forum_id`, so part C adds
  kinds, moderators and members without moving anything.
- **A thread's first post has the thread's ID.** Title and text are on posts
  only. The numbers of answers and votes are on the thread, kept by triggers.
- **Who reads is decided twice**: `app.readable_forums()` in the row-level
  security (18 by birth date, a club that the forum is open to) and the policies
  `forum.*` in the API. The answer to a child, to somebody whose clubs are not
  among the chosen and with the switch off is the same 404. It is not among the
  server's public features, and `GET /me` says nothing of it: the few pages that
  lead there ask `GET /me/forums`.
- **While a few clubs try it one writes from those clubs only**, also when one
  belongs to others.
- **The author's name and club** come from `app.forum_authors(posts)` alone, for
  posts that the caller may read, and pass `PersonPresenter`
  (`docs/domain-model.md`, "The forum"). A person whose row is protected has no
  name there from the moment they are, on old posts too.
- **Moderators are operators** with the capability `forum`, given in `/ops`.
  Without one nobody can write; with fewer than two it cannot be opened for
  everyone (a trigger). The database refuses a decision about oneself, and an
  answer to an objection from whoever made the decision. Moderators do not see
  reports about themselves, nor who reported anything.
- **Neither votes, reports nor hidden authors have an audit event or a history
  of who**: either would say what nobody is to know. Votes and hidden authors
  have none at all. What moderators do is audited with IDs and the ground.
- **The reason a moderator writes** is on the decision only, for the author and
  the moderators; everybody else sees the ground, one of six.
- **Marked answers are kept until they are looked through**: an operator says
  each year "still right" or "no longer", and in the latter case the thread is
  kept as long as the others. Nothing is deleted because nobody looked.
- **Only the one who asked is told of answers.** Notices say that there is
  something to read, never what or by whom.
- **The operator writes as the product**, not with a name.
- **Before a question is sent**: the help pages that share its less common words
  (`helpLike`, in the browser's page from the server and on the phone), and
  threads through the search index. The index gives at most some hundred posts
  to choose from, however common a word is.
- **The help pages about the forum are unlisted** (`unlisted: yes`): reached from
  the "?" of its pages, not from the help's lists, its search or a search engine,
  so that they do not tell of something that is not there.
- **The app** reads, asks, answers, votes, reports and hides an author. One's own
  posts are changed, decisions objected to and pictures added on the web. A post
  is a draft on the phone until the server has it. It has an ID made there: sent
  again it is the same post, and is changed if the text was.
- **Not built**: moving a good answer into the open help (decision 8) is done by
  hand by whoever writes the help.

## As built: part C1 (migration 0227), the server

Forums on any subject, behind `FEATURE_FORUM` and a switch of the operators'
own that is off from the start. The chat (C2) is not built.

- **The same tables.** A forum on another subject is a row in `forums` of kind
  `subject`; threads, posts, pictures, reports and decisions are those of part B
  and go through the same services. The existing endpoints answer as before for
  the Laganda forum.
- **The request says which forum it is about.** The API sets `app.forum` for the
  transaction, and `app.readable_forums()` answers for the Laganda forum and that
  one only. Nothing goes through all the forums a person could read, so the cost
  does not follow how many there are, and a query that forgets it reads nothing
  of the others.
- **Every change of who is in a forum is a function in the database** for the
  caller themselves (`app.join_forum()`, `app.answer_forum_request()` and the
  others). They answer with a word; `not_found` wherever the caller is not to
  know more. Row-level security lets the application write no membership itself.
- **A moderator is one while they are**: of age, not protected, belonging to the
  club they are there from, and not shut out. It is asked each time and not kept,
  so nothing has to be cleaned up before it is right.
- **Protected later**: a trigger marks the membership at once. The person reads
  on, is in no list or number, and stops moderating. Unprotected again they are
  counted again, and do not moderate until somebody asks them.
- **What operators see of a forum that is not open** is what the database has
  passed on: a report about a child or a moderator, what no moderator is left to
  look at, and what has waited three days (`forum:waiting`, hourly). They read
  that post and no other. They see every forum's name and description, since they
  answer for the service and can close one.
- **A moderator does not take away or shut out another.** An operator does.
  Otherwise two who disagree would be a race.
- **Being taken away is a decision** with a reason, an objection and an answer,
  as a hidden post is. While it holds the person cannot join again.
- **The way in is never opened wider once somebody has written**: what was
  written for members would be read by everybody.
- **Asking, joining and leaving have no audit event.** Members, requests and
  namings have no history (`history-exclusions.ts`). Letting in, taking away,
  naming and inviting are audited with IDs that lead to no person once the row is
  gone.
- **Limits** (`FORUM_LIMITS`): five forums that are not closed for each
  moderator who starts or opens one, twenty invitations a day over all the forums
  somebody moderates, a hundred memberships, ten moderators in a forum.
- **An invitation reaches those in the club with `club.forums.start`** now, not
  those who had it when it was sent.
- **The search** has the forum as one of a post's words, so that searching a
  small forum does not go through what is written in the others.

## As built: part C2 (migration 0228), the server

A chat for the members of a forum by approval or by invitation
(`docs/dpia-forum.md`, section 10, G1 to G9), with its web and its app.

- **One thread of kind `chat` with the forum's own ID**; its messages are posts
  under it, so `thread_id = forum_id` is what a message is known by in checks,
  indexes and policies. Changing, taking back, reporting, hiding, objecting,
  shutting out, merging and erasing are the ones for posts, at the same
  addresses (`/forum-posts/:postId…`).
- **Reading is decided by restrictive policies** beside those of the forum: who
  has joined (`app.forum_chats()`), the author, and the moderators for a message
  that is reported or decided about (`for_moderators`, set by triggers). So a
  moderator who has not joined reads that message and no other, and the
  operators only what has come to them, as in part C1.
- **One's place is in `forum_chat_members`**: how far one has read and whether
  one wants to be told. Only the person reads the row, not even the moderators.
  It is not a column on `forum_members`, which they do read. It hangs on the
  membership by a foreign key and goes with it, whatever ends it; a trigger ends
  it when somebody gets a protected identity. It has no history, and joining and
  leaving have no audit event. Turning the chat on and off has.
- **On and off** (`forums.chat_on`). A check refuses it in an open forum, and a
  trigger refuses to open a forum that has a chat. Turned off, nobody reads and
  the messages are kept until their time is out; turned off without any, the
  chat is gone and the forum can be opened.
- **In nothing else**: a message is in no list or search (it has no search
  words), counts as no answer, and moves no thread. "Mitt i forumet" has one's
  own, marked `chat`. A post there now says its forum's name and the right kind
  and title in forums on other subjects too (`app.own_forum_places()`).
- **Live**: the client says which chat is on the screen (`forum_chat.open`), one
  at a time, over the connection that exists. The gateway asks the forum module
  who of those listening reads it now, once when it is opened and once for each
  event, whoever listens (`app.forum_chat_readers()`); the others get
  `forum_chat.closed` and nothing more. So opening a connection costs what it
  did, and no right is kept in memory. Events carry IDs.
- **A notice** says that something is written in a forum's chat: only for those
  who have asked for it, and once until they have read (`app.tell_forum_chat()`).
- **Limits**: thirty messages a minute and 500 a day over all chats
  (`FORUM_DAILY.messages`), apart from the posts' limits. The same `clientId`
  twice is one message.
- **Twelve months** for each message (`forum:retention`), but not while a report
  or an objection about it is open. The three years of a thread are not for the
  chat.
- **Whoever answers an objection to being taken away is told who it is about**
  (`app.forum_taken_away()`): a gap in part C1. Only that forum's moderators, and
  never the name of somebody protected.

## As built: part C2, the web

- **`/forums/:id/chat`** has the latest messages, the newest last, and older ones
  by page (`?cursor=`; `?at=` ends with one message, for a moderator who comes
  from a report and is in the chat). The messages are rendered by the server
  with the actions of posts (`PostActions`), so everything works without
  JavaScript. The actions are half a dozen forms, so they come only for the
  message where one presses "Mer" (`?more=`): with each of 50 messages they made
  the page 4 KB too large. The list is turned around (`flex-col-reverse`), so it
  begins at the end by itself.
- **Live means that the page is fetched again.** The browser says which chat is
  on the screen, and an event refreshes the page, at most every 0.4 seconds and
  only while it is looked at. After a break it is always refreshed. On
  `forum_chat.closed` the messages are taken off the screen at once, and the page
  says that one no longer reads the chat.
- **Read** is said when the newest message is on a page that is looked at;
  without JavaScript with a button, never by opening the page.
- **A message on its way** is shown among the others, is sent again by itself or
  with a button with the same `clientId`, and is taken away when the page has it.
- **Before joining** the page says who reads, what they see of oneself, that
  nobody is told, what a moderator reads and when messages go. The same is there
  afterwards. The forum's page has one row, with "Något nytt" and no number.
- **On and off** is among the moderators' settings, not in an open forum, and
  not to be turned on while the forum is closed.
- **A message is called a message** in the moderators' and the operators' lists,
  in "Mitt i forumet" and in decisions about oneself, and is shown as plain text.
  It is changed on the page for one's own posts.
- One connection for all pages that listen (`components/realtime.ts`), which
  "Mina chattar" and the development plan use too.

## As built: part C1, the web

- **A thread has one address**, `/forum/:threadId`, in every forum: the page
  asks the API which forum the thread is in and shows that forum's name, rules
  and way back. The forums are at `/forums`, `/forums/:id` and
  `/forums/:id/moderate` (what waits; below it decisions, members, invited clubs
  and settings), the operators' part at `/ops/forum/subjects`.
- **The components are those of part B.** What differs is one prop: who
  moderates here (`operator`, or the forum's own moderators), which decides
  which actions a post has.
- **No sign of the forums where they are not.** Every way in (the support page,
  Mitt i forumet, Föreningar i närheten, the function search) is shown only when
  `GET /forums` answers. The help pages are unlisted, as those of part B.
- **Starting has two steps**, so that forums with a similar name are seen before
  the rest is written, also without JavaScript.
- **The rules are version 2**: a rule about children in every forum, and in a
  forum on another subject its own first rule, who moderates it, and that the
  members see how many they are. Everybody accepts them again before the next
  post, in the Laganda forum too.
- **Leaving, saying no and deleting lead to the list**: the forum may not be
  there for the person afterwards.
- **A club nearby may not have the forums.** The list of clubs does not tell
  which do, so the invitation is refused with a sentence that says so.

## As built: part C1, the app

- **The same screens for what is written.** Threads, posts, reports and drafts
  are those of the Laganda forum; a thread asks which forum it is in. New are
  the list (`/forums`), a forum (`/forums/:id`) and writing in it. Starting and
  moderating one open the web, and so does the notice to its moderators.
- **Nothing is left of a forum one is no longer in** (`api/forum-cache.ts`): its
  threads, posts and unsent drafts go when one leaves, when the server says that
  one no longer reads it, and when the list no longer has it among one's own.
  What was read is on the phone until the app has asked the server again.
- **The rules are by kind of forum.** A version of the app that lacks one of the
  texts says so and lets nobody accept them.
- **What waits for a moderator** is not told in the app: only the moderators'
  own page asks for it.

## As built: part C2, the app
- **One screen, `/forums/:id/chat`**, from a row on the forum's screen that says
  "something new" and never a number. Before joining it says who reads, what is
  shown, that nobody is told, how long messages are there and what moderators
  read. Turning the chat on or off opens the web.
- **The phone asks again for all it has of the chat** when it is opened, from the
  latest and backwards: what others have taken back since is gone there too, and
  there is never a gap. When one goes to another screen, the 200 latest are kept.
- **Live over the connection of the clubs' chats**, while the screen is shown and
  the app is in front. An event is an ID: a new message is asked for with
  `after`, and a changed one as the first after the one before it. After a break
  in the connection the last 50 are read again with what is new.
- **What one writes goes through the outbox** with its `clientId`. What the server
  refuses keeps its words and its `clientId` in the chat until one sends it again
  or throws it away. The rules are accepted with the first message.
- **Nothing is left** of the chat, what is being written there or what waits to be
  sent when one leaves the chat or the forum, the chat is turned off, the server
  no longer lets one read, or one signs out (`api/forum-cache.ts`).

## As built: part D (migration 0231), the server

With P3.43 part C (ADR 0105 decision 12). `docs/dpia-moving-matches.md`, M1 to
M8, is followed as written; the tables and rules are in `docs/domain-model.md`.

- **The request belongs to the asking club**, and no policy lets another club read
  a row of it. The asked team's part goes through database functions that find the
  request by the team or the link's key, then work in the asking club.
- **One club at a time.** The asking team's match moves with the choice. The
  others' move in a job in the API process, each in its own transaction and by the
  activities module's own rules, as the calendar links do. Their log says that the
  system moved it; that a leader's yes let it is in the event of the answer.
- **The asking team is not told what happened in the others' calendars**: that
  would say something about them (M4). The asked team is told each outcome: moved,
  no room at its place, not in the calendar, from the federation's calendar, gone,
  or refused. The last also covers a match that has since been moved more than 12
  hours from the time asked about.
- **A trigger on `activities` watches the match**, so that no way of changing it
  can leave a request behind. While the federation's calendar has the last word,
  the agreed time there closes the request and starts the others' moves.
- **A link's answer is confirmed by name and time.** A new answer after the leader
  looked is refused as changed, and one after the confirmation has to be confirmed
  again.
- **"No" to every time ends it for that match** (R5): the team cannot be asked
  again about it. Teams are not added to an open request; one takes it back and
  asks anew.
- **The reminder** goes, once, to the teams in Laganda that have not answered. A
  link has nobody whom Laganda could remind.
- **Only activities of the kind match** can be moved this way.

### The web

- `/activities/:id/move` asks and shows the request; `/groups/:groupId/match-moves`
  is for the team that is asked; `/match-move/<key>` is for a team outside, made as
  the page about a film (`/film-answer/<key>`).
- **The form that asks comes back as it was typed** when one searches for a team,
  adds a row or looks at what is in the way: its route
  (`app/actions/match-move/route.ts`) keeps it as a form draft for ten minutes. So
  all of it works without JavaScript; with it, what is in the way is said as a
  time is written.
- **Links are shown once**: the route puts them in a cookie for that page only, for
  five minutes. A new link is made in the same way.
- **The match that begins just then is ticked** in the asked team's answer, or the
  only match that day. It is shown before the answer is sent, and can be changed.
- **The film's way with referrers**: the public page says `same-origin`, not
  `no-referrer`, since its form would else be sent without its origin. Nothing on
  it is fetched from another site. The footer's link to the source code is the only
  one that leads to one, and the address is not sent along.
- A link that does not work answers 404 with one text. Next.js writes the text of
  such a 404 with JavaScript only, here as behind the film's links.

### In the app

- **Nothing is sent later.** Asking, answering and choosing need a connection, as
  an old answer that goes out when there is coverage again could be wrong. What is
  filled in stays as a draft in the account's encrypted cache until it is sent,
  the match begins or the request ends.
- **A new link goes to the phone's share sheet at once** and is on that screen
  only; the phone stores none. The text beside it has the team and the time, never
  the reason or the words.
- **The words leave the phone when the request is over**: when the server says so,
  and by its time at the start and whenever the app is opened, also offline.
- **A colleague's answer is shown before one's own can replace it.**
