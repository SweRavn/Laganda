# 0100 — Training programmes: sessions somebody writes for themselves, a friend, a player or a team

**Status:** Accepted (2026-12-29: the maintainer asked for the four uses below
and accepted the proposals). Nothing is built from it before "My training"'s
DPIA covers it, and decision 6 is turned on only when a lawyer has answered.

**Context.** "My training" (ADR 0082) keeps what somebody has done. The
maintainer wants it to say what to do, too, shown with pictures or film and
written with the same formatting as the rest of the product:

- rehabilitation led by a coach or a physiotherapist in the club;
- friends who share sessions they do together;
- a coach who gives the whole team a programme for a holiday;
- for older users, following one's development in more detail in running, gym,
  cycling, swimming and skiing.

What exists: the training library has exercises with formatted text, pictures
and links to films, versions and rights, for a club's leaders (ADR 0078); a
gym session has exercises with sets (part C); a leader may suggest **one**
session (ADR 0082, decision 5); film from a phone is received, cleaned and
shown by our own server (ADR 0090, part A). "Programme" is taken in the code by
cups and camps (ADR 0054), so these are `training_programmes`, "träningsprogram".

**Decision.**

1. **One kind of thing, three ways to share it.** A programme is a title, a
   text and up to 60 sessions in order, each with exercises (how many sets,
   times, weight, seconds or distance), and optionally a week or a day. The
   person who writes it owns it. It is kept for oneself, or given to a friend,
   a person in a team one leads, or a whole team. A leader may also save it in
   the club's training library, where its exercises come from.
2. **Showing an exercise.** Text in the shared Markdown subset with the shared
   editor, up to 8 pictures, up to 3 films of at most 2 minutes, and links to
   films elsewhere as today. Pictures and films pass the existing processing:
   place, time and device are removed, and viruses looked for. Films have no
   sound unless it is chosen. They are backed up as pictures are (decided
   2026-12-29), unlike films of a team's training (ADR 0090), so they are kept
   in the files bucket: one that is taken away is gone from Laganda at once,
   and from the locked copy when its retention ends (at least 35 days).
3. **Who may be seen in them.** Oneself, or an adult who has said yes.
   Somebody under 18 may keep pictures and films of themselves, and does not
   share them (as ADR 0082, decision 18). A person who "must not be filmed" is
   not filmed here either.
4. **A programme is an offer.** It appears as "Program från Erik" with "Lägg
   till" and "Inte nu". No deadline, no reminder and no list of who did not do
   it. Whoever gave it sees how many of a team added it, never who, and results
   only from those who share theirs (ADR 0082, decision 4).
5. **For one person: only the two of them.** A programme for one person can
   say something about their health by existing. It is therefore seen by the
   one who wrote it and the one who got it, and for somebody under 18 by the
   guardians: not by other leaders, managers or the operator. Its text is
   sealed as the note is. Nobody is asked why it is needed, there is no field
   for a diagnosis, and the page asks the writer not to write one.
6. **Not a medical record.** A physiotherapist who treats somebody
   has a duty to keep records in a system made for that. Laganda holds the
   exercises, not the treatment, and says so where a programme is written for
   one person. The club decides which leaders may write one for a single
   person, off from the start.
7. **Adults and children.** An adult who writes to somebody under 18 needs the
   same background check as in the chat, and the guardians see the programme
   (ADR 0047). Friends as in part E: from 13, in one's own teams.
8. **Development in detail, from 16** (changes ADR 0082's decision 10). Whoever turns it on for themselves sees best times and distances, the
   heaviest sets, pace and climb over months, splits and intervals, per form of
   training. Cycling becomes a form. Still no calories, body weight, verdicts
   or comparison with others, and nobody else is told that it is on. Under 16
   everything stays as in part A and C.
9. **What is given is a copy.** Changing the programme gives those who have it
   "Det finns en nyare version"; what they have done stays as it was. Taking it
   back removes it from those who have not started, and its pictures and films
   for all.

10. **Between friends** (decided 2026-12-31). A gift, not something shared: a
    copy to the friends one ticks, kept by the friend and never followed up.
    The giver is not told whether it was added, since a friend who says no
    should not have to explain it. It lives with the friends' function and its
    rules, consent and reports (ADR 0082, part E), not with the club's.

**The manifesto's four questions.** _Easier for the club, and it decides?_ A
coach gives a holiday programme in one place; the club decides whether
programmes for single persons exist. _Open to everyone?_ Free, on the web and
in the app, films with a text beside them. _Safe?_ Decisions 3 to 7. _Cheap to
run?_ Films cost storage, and every byte is kept four to five times with the
backups. The operators set how much, in the console: from the start 25 MB for a
film of two minutes, 250 MB for a person and 50 GB for everybody together
(changed 2026-12-29 from 50 MB and 1 GB, which the maintainer feared would
drive up the running costs). A club's programme counts in the club's space.

**Consequences.** Three people share responsibility for one text, so the DPIA
has to say who the controller is: whoever runs the server for a person's own
programme, the club for one that is written for its team or by its leader. A
lawyer answers decision 6 before it is turned on.

**Alternatives.** *Only links to films elsewhere:* sends children to video
sites. *Files in the group's folder:* no sets to tick off, no "last time".
*Letting leaders see who has done it:* makes an offer into a duty.

## As built: part A, one's own (migration 0202)

- **A programme is one sealed value.** It is always read and written whole, so
  tables of sessions and exercises would only add rows, history and statements,
  and would say in plain numbers what the text hides. A change sends the whole
  content with the `revision` it was made from: another device's change in
  between answers 409, and the same change sent again, by a phone that never
  got the answer, is no conflict. At most 40 sessions, not the 60 of decision
  1, and 50 programmes a person.
- **The list opens every programme** for its title and number of sessions. With
  at most 50 of a person's own it costs less than a second sealed value to keep
  in step.
- **Pictures and films are rows** (`training_media`), sent to the storage by
  the client itself and looked at by the worker. One belongs to one programme
  of the same person. A row that goes, however it goes, has its files deleted
  through a trigger.
- **The operators' limits** (migration 0204, `GET` and `PUT /ops/storage`,
  capability `maintenance`): 25 MB for a film of two minutes, less for a
  shorter one; 250 MB for a person; 50 GB in
  all. A person's are counted as they are kept. On its way a picture counts as
  it is sent, and a film as what it may take when it is made smaller, since the
  upload can be larger than a person's whole room. The worker counts
  everybody's in the background. A film that is larger than its share is made
  smaller (H.264, 720 lines), and so is every film in HEVC, which many browsers
  cannot play. When the total is reached nothing new is
  taken, nothing is deleted, and the operators are told. A limit may be set
  below what is used, with the same effect. Whether a club can pay for more
  room is open (P3.38 part E).
- **From 13 a guardian** gets the number of programmes and when they changed;
  a workout does not tell them that it was done from one.
- **The consent is held** while something is added, so that nothing is added
  behind its being taken back, and the limits hold for two devices at once.

## As built: part B, the server (migration 0211)

- **What is given is the club's, what is added is the person's.**
  `given_programmes` has the leader's sealed text; adding makes a row in
  `training_programmes`, with the same ID as `client_id`, so that adding twice
  is once. The copy is read, started and deleted by the same code as one's own.
- **A change after it was given** (decision 9) touches no copy. It says that
  there is a newer one, and adding again puts the leader's text in the copy.
  That is the simplest rule that never changes what somebody has said yes to.
  A copy cannot be edited: the leader's name is on it.
- **Taken back**, it goes for those who have not added it, and its pictures and
  films for all. The copy keeps its text, unlike a stricter reading of decision
  9: whoever has added one has it for as long as they like (the DPIA).
- **One file, many programmes.** A picture or film stays one row of the leader's,
  counted in the leader's room, and `training_media_uses` says where it is
  shown. Copies of the file would have to be found again to take it back.
- **One read rule in two places**: `app.given_programme_opens()` for the
  database and `opensGiven()` for the policy, compared over all their 2,048
  combinations by a test.
- **Hidden is not a mark but a question.** Whether something is reported is
  asked of the open reports each time, so a copy made earlier, or found by
  another road, is hidden too.
- **Who may write for one person** is a permission of its own,
  `group.person_programmes.write`, that no role has from the start, beside the
  club's switch. It counts through a role in that very group only.
- **No events in the club's log** about one for one person: such a line would say
  that there is one. They are kept as a person's own events are.
- **Limits**: 50 for a team and 10 for one person from the same leader at a time.
- **At most one notice a day** for each programme and person that it was changed
  (UTC days): a leader who saves ten times has said one thing.
- **What an officer let be stays let be.** The same person who reports the same
  revision again is answered as before, but nothing is hidden
  (`given_programme_reports.origin_revision`). Somebody else, or a later
  revision, hides it: that is something new to look at.
- **A film on its way is told of.** Whoever reads a programme, a copy or a
  report gets it as `processing` until it is ready, with nothing of the file
  that was sent. A refused one is left out: why is the leader's.

## As built: part B, the web

- **One editor, one player, one page of sessions.** `ProgrammeForm` and
  `ProgrammeSessions` are part A's. Of a programme that is only read nothing is
  said about what was done, also not "not done yet".
- **Pictures are fetched again where they stand.** A film or picture is the
  leader's own row, which nobody else opens by its ID. A page whose addresses
  have run out asks the programme, the copy or the report for new ones.
- **The leader** has "Training programmes" on the group's page, and "To one
  person" beside it only with the permission. How many have added a group's is
  said from five; below that nothing is said, not that they are few.
- **Whoever gets it** answers on `/me/training/given/:id`, where the notices
  lead. A leader who follows such a link comes to the group's page. The list
  works without the consent of "My training"; adding leads there and back.
- **The yes for one person's** is a box of its own under the whole text. The
  server action asks for it too, for a browser without scripts.
- **A guardian of somebody from 13** reads a leader's programme whole, and the
  page leaves out when it was done instead of saying that it was not.
- **The club's switch** is on the page of sharing workouts, with the same
  question about an assessment, and names the permission a role also needs.
- **Reports** have a list without titles and a page each. Everything but "no
  action" needs a box that says that it cannot be undone.

## As built: part B, the app

- **One screen for whoever opens it**: whom it is for, a child's guardians and
  the leaders. What each may do comes from the server's answer.
- **What is read at the leader's address is in the memory only**
  (`keptOnPhone`), goes with the screen, and its pictures go with it. Whoever
  the programme is for has the list of what has come on the phone, and after
  adding it the whole copy, with pictures and films, without coverage.
- **A programme that is gone** takes its place in the lists, its files and what
  was being written about it from the phone.
- **What a leader is writing** is kept encrypted on the phone until it is given.
  A change of one that is for one person is in the memory only, since it
  begins as what the server sent. Drafts for one person go when the server says
  that the leader may not write any.
- **Giving, changing, answering and reporting** happen at once or not at all,
  never later behind the screen: other people are told. Pictures and films are
  sent as in part A, and the phone keeps them until then.
- **Only on the web**: the club's switch, the reports, and the list of one's
  pictures that others have.

## As built: part C, the server (migration 0234)

- **One gift is one row** in `friend_programmes`, with the text sealed in it.
  It names nobody: who gave it and who got it follow from the friendship, so
  ending that, a consent taken back, erasure and a merge need no code of their
  own. An added one is a row in `training_programmes`, as a leader's, that only
  says which gift it came from.
- **Who may** is asked of the two as they are now by `app.friendship_counts()`,
  the friends' own rule, in every function and in the policy
  (`friendProgrammeRights`). No policy opens the tables to anybody.
- **The giver is never told, and cannot work it out.** What they see, count and
  are refused reads nothing of the friend's:
  - their line, its times and its limit are the same whether the gift is
    unanswered, put aside, added, deleted, reported or removed; a test compares
    every answer and refusal after each of these;
  - "ten at a time" counts what was given in the last 30 days and not taken
    back. Counting what is unanswered would free a place when a friend adds one;
  - pictures and films hang on the gift, not on the copy, so "others have these"
    does not change;
  - a picture that a report keeps and its owner deletes is gone for the owner
    as any other (`training_media.gone_at`), not refused as with a leader's;
  - when a judge has removed a programme, giving the newest version answers as
    ever, and gives the friend nothing.
- **The text of a gift goes after 30 days for everybody**, added or not, and the
  title stays for the giver until they take it back. Keeping it for those that
  were added would tell. A guardian of the giver therefore reads the whole for
  30 days, and then the title; a guardian of the friend reads the copy as long
  as it is there.
- **Somebody who is not a friend is refused with one answer** for the whole gift,
  `friend_programme_people`, whatever the reason, and nobody gets anything.
- **Only from the second consent text**: the first said that programmes are never
  shown to friends. It is asked of whoever gives, not of whoever gets. A yes to
  a new text is now also taken from somebody who shows their friends nothing.
- **Under 18** every picture and film is left out of the sealed text itself, and
  the database refuses to show one. An adult's film of themselves from before
  they were 18 stays too. `mediaLeftOut` says so. Links to films elsewhere are
  part of the text and stay.
- **Which club's library** an exercise came from is not given along.
- **Reports** have the reasons, judges and limits of a friend's comment. The friend, their
  guardians and the copy lose it at once. The giver keeps their line and is not
  told, as the author of a comment is not. A judge sees the programme as it was
  read: the offer, or the copy that was added.
- **Taken back**, it is kept a day because it counts among the day's ten, and
  as long as somebody has a copy, so that the copy can be reported. When the
  friendship has ended a copy cannot be reported: nothing says whose it was. It
  can be deleted.
- **A merge** of two people who both were friends with the same third keeps the
  friendship of the one that is kept. What was given within the other is out of
  sight until the merge is undone; copies stay.

## As built: part C, the web

- **"Ge till en vän"** is a page of its own under one's own programme, not on one
  from a leader or a friend: what the friend gets, what stays behind and, for
  somebody aged 13–17, that the guardians on both sides read it, all before the
  friends to tick. Below it stands to whom it is given, with "Ge den nyaste
  versionen" when it has changed and "Ta tillbaka". The page says that one is
  not told what became of it, so that nobody waits for an answer.
- **A third tab among the friends**, "Program", has what friends have given and
  what one has given them. The same offers stand in "Träningsprogram", beside
  those from leaders. The friends' own page got nothing but the tab.
- **One page per gift** for both sides and their guardians; the answer decides
  what it offers. Nothing says that text is deleted after 30 days except to the
  giver whose text is gone, and in the help: a last day would be pressure.
- **A copy without a name** says "Program från en vän" and, if it had any, that
  pictures and films are not included. Not why.
- **A new consent text** is asked for at the top of the friends' page and where
  a programme is given, and what one had chosen to show stays as it is.
- **The reports** have pages of their own beside the friends' comments, for the
  club and for the operators. Everything but "Ingen åtgärd" is asked about once
  more, as for a leader's. The operators' notice leads to the comments, which
  say when there are programmes to look at.

## As built: part C, the app

- **What a friend offers and what one has given are read as friends' workouts
  are** (ADR 0082, part E, the app): in the memory only, asked for each time the
  screen is opened, gone without coverage and behind an answer that does not
  come. An offer's pictures and films are shown from the network and never
  written to the phone (`NotOnPhone`).
- **Once added, the copy is one's own**: on the phone with its pictures and films,
  read and done without coverage, never changed or given on. When the list of
  programmes says that it is not said whose it is any more, the name, the
  pictures and the films leave the phone, and the text stays. Ending a friendship
  or taking the consent back on the phone does the same at once.
- **A child's copy from a friend is not kept on a guardian's phone**, nor the list
  that has one. The child's own phone has it.
- **One screen for one programme**: whoever got it, whoever gave it, and the
  guardians of either. What each may do comes from the server's answer. Whoever
  gave it is shown nothing of what became of it, even if an answer were to say.
- **Giving has its own screen**, opened from one's own programme, so reading a
  programme costs no more requests. It says what stays behind and who reads it
  before the button. With something unsent in the programme nothing is given:
  the server would give the older version.
- **A friend who has a programme can be ticked again when 30 days have passed.**
  That follows the date only and is the same for everybody, so it tells nothing.
- **At once or not at all**: giving, taking back, answering and reporting are never
  queued. The same gift sent again after a lost answer has the same `clientId`.
- **A newer consent text than the app has** is refused by the server; the app then
  says that it needs to be updated.
- **Only on the web**: the judges' pages.

To try on a real phone, with two accounts that are friends (and one aged 13–17
with a guardian):

1. Agree to the second text after the first; give one programme to two friends.
2. Open the notice; look at a picture and play a film before adding, on Wi-Fi and
   on mobile data; then add it, turn on flight mode and open both again.
3. Take it back on the other phone; open the list of programmes on the first one:
   the name, the picture and the film are gone, also in flight mode afterwards.
4. End the friendship with a copy added, and look at the copy on both phones.
5. Give the newest version; the friend changes to it, or does not.
6. As somebody aged 13–17: the words before giving; as the guardian: what is given
   and got, and that flight mode shows none of it.
7. Report an offer, and a copy: gone at once, and nothing on the giver's phone.
8. A programme with 20 exercises, large text and a screen reader: the switches say
   the friend's name, and the buttons which programme and to whom.

## As built: part D, the server and the web (2027-01-02, migration 0246)

- **The choice is one row that hangs on the consent** to "Min träning"
  (`training_development_choices`, a foreign key to `training_consents` by the
  person, both ways in cascade). Taking the consent back, erasing, merging two
  people and undoing it take it along without code of their own. When both of
  two merged people have the consent, the kept one's choice counts. Turning it
  off deletes the row.
- **16 is asked at every request, in the API and in the database**
  (`app.training_development()`), on the day it is where the person's teams are;
  with teams in several time zones on the earliest of their days, and in Sweden
  without a team. A yes from before the 16th birthday is no yes, also when a birth date
  is corrected later: the person is then asked again.
- **The figures are read as the acting person's own** and no address takes a
  person's ID. The queries compare with `app.training_development_person()`, null
  for everybody else, so a mistake in the API gives nothing. Under 16, while it
  is off, on behalf of a child and for anybody else the answer is 404. The
  overview has `development` only about oneself; a guardian's page is the same to
  the letter whether it is on or off (tested).
- **What it costs has a ceiling.** The longest distance and the shortest time of
  whole workouts are single steps in an index over all the years. Splits and
  the sets of an exercise are read from the 5,000 newest, and the months from
  two years. "All of it" (N4) is thus true of everybody with fewer than 5,000
  workouts with splits in a form, about 14 years of one every day. Three years
  of them, every other day with ten splits, is about 230 pages for a form and
  140 for an exercise (the request budgets).
- **Distances with a shortest time:** running 1, 5 and 10 km, half marathon and
  marathon; swimming 50, 100, 200, 400, 800 and 1,500 m; skiing 5, 10, 15, 30,
  50 and 90 km; cycling 20, 40, 90, 100 and 180 km. A half marathon may be written as
  21,097, 21,098 or 21,100 m and a marathon as 42,195 or 42,200; nothing else is
  rounded. The rest between two intervals has no shortest time.
- **No date of a best** in the answer or on the page (R33: nothing says that it was
  long ago), only a link to the workout.
- **Splits are one value** (`workouts.splits`), as an exercise's sets are: always read and
  written together, at most 100. They are not in `measures`, which every
  leader gets and which an app that does not know of them replaces. Left out
  of a change they stay; `[]` removes them. Lists leave them out.
- **A leader gets `splits` only with that kind**; empty means none, and does not say that
  some are held back. A friend's answer has no such field.
- **The months are a table, and above it bars of the distance** in the text's own
  grey. There is no curve of the pace: one that falls says more than it should
  (R34), and up would be slower.
- **The switch is one plain row** under "Inställningar" at the bottom of one's own
  page, and, once on, a plain link among the others.
- **In no statistics of use** (R38): the page's help topic and its controls are
  left out of the lists that are counted.

## As built: part D, the app

- **The figures are on the phone as the rest of "Min träning" is**: in the
  account's encrypted store, under its key, shown at once and read again, also
  without coverage. They are the person's own, so an answer that does not come
  takes nothing away. They leave the phone when it is turned off (before the
  server has answered), when the server answers 404 for any of them (under 16
  after a corrected birth date, turned off elsewhere, the function off: the app
  cannot tell and does not say), when the consent to "Min träning" is taken back,
  and at logout, with the store.
- **Nothing is asked for while acting on behalf of a child**, and nothing is
  shown: not the row, not the screens, not the figures on an exercise's page.
  A 404, and a child, give the screen that an unknown address gives.
- **An exercise's figures are asked for only while the overview on the phone
  says that it is on**, so that nobody under 16 sends a request that is
  refused each time an exercise is opened.
- **One plain row** under "Inställningar" at the bottom of one's own page while it
  is off, a link among the others once it is on, as on the web. Nothing on
  the home screen or the overview.
- **The text one agrees to is shown word for word** with the advice under it as a
  text of its own, and the version that was shown is sent. Turning it on and
  off needs the network and is never queued; off is behind one more tap, with
  the advice. A newer text than the app has is refused by the server, and the
  app says so.
- **The same figures in the same order as the web.** The months are rows of text,
  newest first, with what each has; an empty month is a dash, and "Inga
  uppgifter" to a screen reader. Above them bars of the distance in the text's
  grey, drawn with plain views: no new dependency, and no curve of the pace.
  A best is a row that opens its workout, and says which one to a screen reader.
- **Splits are written in the workout's form by everybody who may write the
  workout**, folded until there are some, and a new workout takes them through the
  outbox as the rest. They are sent only when somebody has touched them on
  this phone: left out, the server keeps what it has, and an emptied list
  removes them. A workout known from a list only, which leaves them out, has
  no fields for them until it has been read. A leader who is given that kind
  reads them on the shared workout; a friend's answer has none.
- **Cycling** is in every list of forms, which all come from `TRAINING_FORM_KEYS`.
- **In no statistics of use**: every control of the screens has a name that
  begins with `training-development`, which the lists leave out (R38).

To try on a real phone, with one account of 16 or more, one of 15 and a
guardian of the younger one:

1. As the adult, at the bottom of "Min träning": the row under "Inställningar".
   Read the text, turn it on in flight mode (refused, and it says why), then
   with coverage.
2. Write a run of 5 km with three splits and a rest, and a bike ride; open the
   run and read the splits; change one, remove one, then all of them.
3. Write a workout with splits in flight mode, close the app, open it with
   coverage: the splits are on the saved workout.
4. Open each form: the longest, the shortest times (one from a split), the
   months with an empty one between two. Then in flight mode: the same, at once.
5. Open an exercise from the gym: the heaviest set and the most times.
6. Turn it off: the figures are gone at once, also in flight mode afterwards,
   and the workouts with their splits are there.
7. As the 15-year-old: no row, and splits can be written. As the guardian,
   and while acting on behalf of the child: no row and no figures, whatever
   the other account has chosen.
8. Take back the consent to "Min träning" with it on; say yes again: it is off.
9. The largest text size and TalkBack or VoiceOver on the form's screen: every
   figure is read, the chart says what it is, and an empty month says so.
