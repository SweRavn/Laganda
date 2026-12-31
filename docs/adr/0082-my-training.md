# 0082 — My training: the person's own workouts, shared only by the person

**Status:** Accepted (2026-12-24: the maintainer accepted the proposals, and
decided that everything tracked can be shared with a coach, by the person's own
choice; points marked _chosen here_ are the design's own). Part A built
2026-12-28 (see "As built"), and switched off: its DPIA is approved,
with conditions left (its section 10). Builds on
ADR 0022 (person visibility), ADR 0023 (global tables), ADR 0041 (privacy), ADR
0047 (children and adults), ADR 0073 (tools) and ADR 0078 (the training
library). Amended 2026-12-25 (accepted): how a route is shown to others, and
following a route, at the end.

**Context.** The maintainer wants a tool, "Min träning": one overview of a
person's training, with the sessions of every club they are in and workouts
of their own. Strava is an inspiration for what it does, and nothing more: the
tool has no connection to it (the maintainer, 2026-12-24). It starts with running, walking, gym, swimming and skiing and
grows from there. The app tracks a run by GPS and
shows pace, distance and a map afterwards; a gym session shows its weights.
Coaches can see workouts, comment on them and suggest some, and friends can
follow each other.

Everything Laganda has stored so far belongs to a club. This does not: a run
on a Sunday is nobody's business but the runner's. It is also more sensitive
than most of what we have. Where a run starts is usually where somebody
lives: researchers found homes from the aggregated heatmap of a large training
service, also those of people with private accounts
([Malwarebytes on the study](https://www.malwarebytes.com/blog/news/2023/06/strava-heatmap-loophole-may-reveal-users-home-addresses)).
Pulse and how one felt are health data, and many users are children.

**Decision.**

1. **The person owns it, not a club.** Workouts have a person and no
   `club_id`. Row-level security lets the person read them; everyone else
   gets in only through a share the person made (4, 6). A club never holds a
   copy, and leaving a club changes nothing except that its leaders lose
   their access at once. The operator of the installation, not the club, is
   the controller of this data; that is new, and `docs/gdpr.md` and the terms
   say so. A DPIA is written and approved before the hosted service turns
   the tool on: `FEATURE_MY_TRAINING` is off until it is set, like
   `FEATURE_PUBLIC_PAGES`.
2. **The clubs' sessions are read, never copied.** The overview lists the
   activities the person took part in from the existing tables. The person
   may add a result of their own to one (what they lifted, how it felt); that
   result is a workout that points at the activity. It never changes the
   attendance, and the club does not see it.
3. **Forms of training are modules.** A registry in `packages/shared` (as
   `ACTIVITY_TOOLS`) says for each form which measures it has, how they are
   entered, what the result shows and whether GPS applies. First: `run`,
   `walk`, `ski`, `gym`, `swim`. A new form is an entry and, when it needs
   something of its own, a component; no table changes.
   - Run, walk and ski: distance, time, pace (ski: speed), splits per
     kilometre, climb, route.
   - Gym: exercises with sets, repetitions and weight; the last time beside
     today's; best sets.
   - Swim: pool length and lengths, or distance, time and stroke. By hand to
     begin with: GPS does not work in a pool.
4. **Leaders see what the person chooses, team by team and kind by kind.**
   Everything that is tracked can be shared with the leaders, and nothing is
   until the person says so. For each team the person chooses
   - which workouts: none, those shared one at a time, or all;
   - which data: distance, time and pace; splits and climb; sets and weights;
     the map; pulse; how it felt. Each is a switch of its own, off from the
     start except the first and the sets, which are what "share a workout"
     means. Pulse and feeling are health data and ask once more.
   The private note is written for oneself and is not tracked data; it stays
   private. A choice can be changed for one workout, and a change takes effect
   at the next request, for old workouts too.
   For a child under 13 the guardian chooses. From 13 the child chooses, and
   the guardians see what is shared and with whom; the child's **map** also
   needs a guardian's yes until 18 (_chosen here_: a map leads an adult to
   where a child runs alone).
   A leader is never told who has *not* shared, nor that a kind of data is
   held back: a list of refusals would make a free choice into a duty.
   Selection for a match must not depend on it, and the screen says so.
5. **Feedback and tips.**
   - A leader comments on a workout they may see. Comments are kept with the
     workout. ADR 0047 holds: guardians of a child see every comment by an
     adult, automatically, and an adult needs the same background check as
     for writing to children in the chat.
   - A leader suggests a workout to the team or to some of it, written
     directly or taken from the training library (P3.13), with an optional
     week. It shows in "Min träning" as a tip with "Starta" and "Inte nu".
     A tip is never an order: there is no deadline, no reminder and no list of
     who did not do it. The leader sees how many did it, and results only from
     those who share.
6. **Friends are mutual and made on purpose.** Both must say yes. One becomes
   a friend through a QR code or link, or by asking somebody in a team one is
   in. There is no search among all users, no suggestions and no public
   profile. Friends see workouts shared with friends, can say "Heja!" and
   comment. Removing a friend or a workout takes effect at the next request.
   - **Children**: friends only with children of the teams they
     are in, from 13 (the consent age); under 13 no friends. Guardians see
     who the friends are and what is written.
   - **Protected identity:** nobody can ask them; they may show their own
     code; a route is never shared.
7. **Routes are the most private thing.**
   - A route is the person's own until they share it, with leaders (4) or with
     friends, workout by workout. The server makes the line that others see;
     the raw route never reaches anyone else. A run that starts and stops at
     the same place is shown as a closed loop that says nothing about where it
     began; of other runs the ends are left out; the hidden places the person
     has set are left out of all. How: decision 14 (changed 2026-12-25; before
     that the ends of every route were cut).
   - **A child's route is never shared with friends.** The child and their
     guardians see it, and leaders only as in 4.
   - No heatmap, no segments and no statistics made of people's routes.
   - The points are encrypted at field level, never logged, never in the record
     history, and removed with the workout.
8. **Position only while a workout is running.** The person starts the
   tracking and sees that it runs all the time (Android: a notification;
   iOS: the system's marker). We ask for the position "while using the app",
   never "always". Points are written to the phone as they come, so a crash or
   an empty battery loses seconds, and nothing is sent until the workout is
   saved. Without a network it waits (ADR 0040).
9. **Our own maps** (ADR 0089). The map is drawn from map tiles we host (an extract of
   OpenStreetMap in one file), so no map company learns where people run.
   "© OpenStreetMap" is shown on every map, as its licence requires. Without
   the map the route is drawn on an empty background.
10. **Numbers, not verdicts.** No calories, no body weight, no "form" score
    and no comparison lists. Weekly goals are the person's own and private.
    This matters most for young people, where such figures do harm.
    (ADR 0100, decision 8: from 16 one may turn on more detail for oneself.)
11. **Moving data.** GPX import and export come with the first version of
    routes; everything is in "Download my data". Apple Health and Health
    Connect come later, as imports the person starts. No connections to other
    training services; a GPX file the person has is imported wherever it was
    made.
12. **Legal basis: explicit consent** (art. 9(2)(a)), given when the tool is
    first opened, since workouts say something about a person's health. Under
    13 a guardian gives it. Withdrawing it offers export and deletes.

**Consequences.**
- The first data that belongs to a person across clubs, with a social side.
  Module `my-training`; policies ask the person's shares, never a club role
  alone.
- The app gets two native parts (position in the background, maps). That
  means a new build in the stores: updates over the air (P3.17) do not reach
  apps without them.
- The stores review position in the background. Google requires a declaration
  and a film for the "always" permission and says that a service started by
  the user must be temporary
  ([Google Play](https://support.google.com/googleplay/android-developer/answer/9799150?hl=en)).
  Expo's documentation says its background tracking needs the "always"
  permission on Android
  ([expo-location](https://docs.expo.dev/versions/v57.0.0/sdk/location/)).
  Part B therefore starts with a trial on real phones: "while using" with a
  service of our own if Expo's cannot do it.
- The map file and its hosting: the whole world is some 120 GB
  ([Protomaps](https://protomaps.com/about)), the Nordic countries a small
  part of it. Self-hosters choose their area or none.

**Alternatives.**
- *Workouts as club activities:* simple, but the club would own people's
  private training and lose or keep it when they leave.
- *A map service (Mapbox, Google):* less work, but gives another company
  everyone's routes.
- *An app of its own:* a second app to publish and log in to; the club's
  sessions and the coach are the point of having it here.

**Amendment (2026-12-25, accepted by the maintainer; P3.25 parts D and F): the
line others see, and following a route.** The maintainer wants a run to be
saved as a route that others can follow, with Laganda helping them find the
way, and to share what is worth seeing and pictures from the workout. They also
decided how a run is shown: when it starts and stops at the same place, as a
closed loop, with start and end not published at all, instead of cutting parts
away (14). Unchanged: a child's map never to friends, and to leaders only with
a guardian's yes until 18; position only between start and stop.

13. **A route is a copy without a runner.** `saved_routes` holds a line, its
    length and climb, a form, a title and the points of 17. No date, time,
    pace, pulse or link to the workout, not even for the database's own reader:
    the row has an owner and nothing about which run it came from. It is made
    from one's own workout or a GPX file.
14. **The line others see.** One function on the server makes it, for every map
    shown to anybody but the owner (and a child's guardians): coach, friends,
    team, link, area; for the picture, the data, the answer from the API and
    any file. The owner sees first exactly what others will see.
    - **Why.** Researchers found up to 85 % of the places that a training
      service hid behind a circle, from the points where lines went into it,
      the streets and the distances that were shown ([KU Leuven,
      2022](https://lepoch.at/files/epz-inference-attacks-ccs22.pdf)). A cut
      line points at what was cut. A closed loop has no such point: the door
      can be anywhere along it.
    - **A loop:** start and stop at most `LOOP_CLOSE_M` apart. The line is
      closed, the join smoothed, and there is no start, stop, marker or
      direction of running. The points are laid out anew at equal distances, so
      that no cluster shows where somebody stood and waited for the GPS. The
      first point in the data is drawn by lot along the whole loop, and so is
      the direction; both are kept for the route, so that asking again gives
      the same answer. Points carry no time.
    - **The same way out and home** (from the door to where the loop begins, a
      "lollipop") would point straight at the door. What is run both ways at
      the start and the end, within `SAME_WAY_M`, is left out, and only the
      loop remains. That is what "do not publish start and end at all" means
      here.
    - **No loop:** a run from A to B, or out and back the same way (less than
      `LOOP_MIN_M` of loop is left). Only here are the ends left out by an
      area: everything within 200 m of the end is inside, but the area is
      irregular, not centred on it, and the same each time for that place.
    - **Figures beside a map come from the shown line:** distance, climb, pace,
      and splits counted from another place drawn by lot, which is not told, so
      that a split cannot be placed on the map. No climb or pulse per split and
      no curves: a pulse that begins low shows where one began. Whoever does
      not get the map gets the ordinary figures.
    - **The coach may see much more** (the maintainer, 2026-12-25). Coaches
      usually have the home address already, and most people want to share to
      get better training. So the limits on figures above are for friends,
      team, link and area, not for the leaders the person shares with: they get
      every kind the person has chosen as it was recorded, with real splits,
      climb, pulse and curves, beside a map too. The map is the closed loop
      from the start, and one more choice, "Visa hela rundan för tränaren",
      gives the leaders the whole line with start and stop.
    - **What remains, honestly.** One loop says "somewhere along here". Several
      loops from the same home meet there, and where they meet can be the home.
      We do not cut for that by ourselves. Instead the person's own **hidden
      places** (off until set) apply to loops too: the part inside the
      irregular area is replaced by a bridge, along other ways in the map file
      or a soft curve at the edge, so that the loop stays closed without a gap.
      A bridge can be recognised by someone who looks closely; it tells of an
      area, not a door. When a second loop from the same place is shared, the
      owner is asked once: "Flera av dina rundor möts här. Vill du dölja
      platsen?" What has been seen before cannot be taken back. A slower
      kilometre may hint at a beginning. The screen says: "Den som känner dig
      kan ändå gissa."
    - **For a child** the rules for who sees the map are the same as before.
      The area round the home is left out from the start, bridged as a hidden
      place, for everyone under 18: where the child's runs usually begin and
      end, without asking for an address. The guardian sees the line the leader
      will see and can turn it off, or choose the whole run, when saying yes to
      the map. Nothing else is held back from the leader for it: distance, pace,
      splits, pulse and curves are shared as chosen.
    - `LOOP_CLOSE_M` (100), `SAME_WAY_M` (25) and `LOOP_MIN_M` (500) are named
      constants with first values, tried on real runs in part D.
15. **Who can follow.** The owner chooses, one route at a time, off from the
    start:

    | Reach | Who may share | Who sees it |
    |---|---|---|
    | Friends | adults | friends |
    | A team I am in | adults; a child only to its leaders, with a guardian's yes until 18 | its members, or for a child's route its leaders only |
    | A link | adults | logged-in adults who have it; can be withdrawn |
    | The area | adults | adults who look for routes near them |

    - An adult's route to a team with children counts as writing to children:
      only the team's leaders may share it, with the background check of
      decision 5, and the guardians see it. A stranger's route never reaches a
      child: it would lead them to a place chosen by somebody unknown.
    - A leader who sees a child's route cannot save it or pass it on.
    - A person with protected identity shares no route (decision 6).
    - Friends and team see who shared it, through the presenter, if the owner
      wants the name on it. By link and in the area **no name** is shown
      (_chosen here_: it would show names to strangers and need rules of its
      own).
    - Withdrawing works at the next request. A copy saved in a phone goes away
      when it next has a network; what somebody remembers or has photographed
      does not. Others' routes cannot be exported.
    - Nobody is told who has followed a route, and there are no times to
      compare: that would be the segments we have refused.
16. **Finding the way happens in the phone.** No position leaves it and no
    other company is asked.
    - _Distance left and off the route_ come from the line alone: the nearest
      point, looked for near where one last was, so that a route that crosses
      itself or goes back the same way works. **A loop** is joined at its
      nearest point and followed in either direction; the phone sees which from
      the first steps, and the distance left counts round to where the follower
      joined. "Du har lämnat rutten" comes after several positions in a row,
      with their accuracy counted in.
    - _The next turn_ is worked out once, by the worker, when the route is
      saved: where the line bends, compared with the roads and paths in our map
      file, whose layer has kinds
      ([Protomaps](https://docs.protomaps.com/basemaps/layers)). A bend where
      no other way meets is not a turn; a fork is said even when one keeps
      straight on. A loop gets its turns for both directions. The owner can
      remove or add a turn.
    - _What is uncertain and must be tried:_ map tiles are made for drawing.
      They cut and simplify the lines, and many paths have no name, or are not
      there. Where the map does not help, the app says "Håll vänster" from the
      bend alone, or only shows the line. We do not promise more than a line, a
      warning and good guesses until part F's trial has measured it.
    - _Without a network:_ the route is saved with its strip of map. MapLibre's
      documentation says that its offline packs do not work with our kind of
      map file
      ([Android](https://maplibre.org/maplibre-native/android/examples/data/PMTiles/)),
      so the worker cuts out a small file per route and the phone opens that.
      Whether the React Native library opens a local one is part B's and F's
      trial.
    - _Signals:_ vibration and a short text, also with a locked screen. A voice
      comes later if the trial shows that it works in the pocket.
    - The app says each time: a route is somebody's suggestion. Look where you
      go, and turn round when it is closed.
17. **Worth seeing.** A point on the route with a kind from a list (view,
    water, toilet, something to see, take care, other), at most 280 characters
    and three pictures. It lies on the line others see, so it can never stand
    in a part that is left out. Those who follow get it when they pass, if they
    want.
18. **Pictures from a workout** are the person's own, at most ten (_chosen
    here_), and shared by a choice of their own, never with the numbers by
    default.
    - Made anew by the phone and again by the worker (ADR 0061), which leaves
      place, time and camera behind. Where a picture was taken is known only if
      the person makes it a point.
    - Before sharing: "Vem går att känna igen?" as in ADR 0077, decision 14.
      _Ingen_: may go anywhere the route may. _Vänner eller laget_: each picked
      adult is asked, and the picture waits until all have said yes; it then
      stays among friends or in the team. _Någon annan_, or a child: hide the
      face or do not share. No face recognition.
    - **Children's pictures from workouts are not shared** in the first version
      (_chosen here_); the child and the guardians see them. A team that wants
      to show pictures has the club's own posts, with their consents.
19. **Reports.** Everything shared has "Anmäl". A picture is hidden at once;
    the person in it removes it for good. A leader can take a route out of
    their team. The rest goes to the operators (`ops.shared_content.review`,
    ADR 0078), since no club owns it. Both sides get the reason.

**The manifesto's four questions.** _Easier for the club, and it decides?_ The
club is not involved; a leader may suggest a route. _Everyone?_ A line, a
distance and a vibration are enough on a cheap phone. _As well protected?_ Only
with 14 and 15; the area is the riskiest step and comes last. _Cheap?_ See
below.

**Running cost.** No charge per use: no routing or map company. A strip of map
per saved route and up to 30 small pictures; how much is measured in the trial.
The cost that grows is people's: looking at reports once routes are shown to
the area.

**Alternatives.** *A routing service of our own* (Valhalla, OSRM): real turn
instructions and new routes on request, but a second large service that runs
all the time; taken up again if the trial fails and people miss it. *Another
company's navigation:* learns where people run. *Opening the route in another
app by GPX:* exists for one's own routes and is enough for whoever wants a
watch.

**As built: part A (2026-12-28).** What the decision left open, all
_chosen here_:

- **What a guardian sees from 13 to 17:** the workouts, but not how they felt, the
  pulse or the note (the maintainer's decision, 2026-12-28), and they change
  nothing. "Guardian" means a parent or legal guardian; a relative with
  rights to a child's schedule sees nothing. The child under 13 may write
  workouts once a guardian has said yes. An unknown birth date counts as an
  adult's.
- **The ages 13 and 18 are the decision's own**, the same in every country,
  and stand once in TypeScript and once in SQL, compared by a test with the
  country packs. A pack with another age makes that test fail, and the
  question is asked then.
- **`GET /me/training` answers with the sums too**, so that the page is one
  request; there is no `/me/training/summary`.
- **"Took part"** is the leaders' mark, or a yes where nobody marked. Sessions
  one leads are not one's own training. Marks are kept for a limited time
  (`docs/gdpr.md`), so older sessions leave the overview; own workouts do not.
- **Tables:** `suggestion_id`, `moving_s`, sets and routes come with the parts
  that use them.
- **Merging:** in a database trigger, without telling whoever merges.

## As built: part C (2026-12-28, migration 0200)

- **One table**, `workout_exercises`: an exercise of a workout with its sets in
  one value. The sets are always read and written together, so a table of sets
  would only add rows, history and statements.
- **An exercise is its name.** `exercise_key` is a keyed hash of the person
  and the name (without case and extra spaces), so that nobody who reads the
  database finds others by writing a name of their own. Merging two people
  therefore lists an exercise both have done twice. "Last time" and the progress start from the
  person's index on it. The same name is the same exercise, whether it was
  written or picked in the training library of one club or another.
- **From the library the name is copied**, without a reference: the history
  reads the same when the person has left the club or the exercise is
  archived, and nothing is looked up across clubs. The API reads the title
  itself, in that club's own transaction, only where the person has
  `club.training_library.read` (leaders, not members). A name it may not read
  is kept as the person's own and nothing is refused, so a workout written
  without a connection is never lost to a changed role.
- **A name that the person wrote is treated as the note** (decision 6): it can
  say something about health ("rehab, left knee"). It is sealed, and a guardian
  of a child from 13 sees "own exercise" with the sets, and nothing of it in
  the list of exercises or its progress. Names from the library are shown.
- **The consent text is version 2**, and version 3 since P3.38 (decided 2026-12-28, before anybody had
  agreed to version 1): it names exercises, sets and weights.
- **No records, estimated maximum or verdicts** (decision 10): the progress is
  each time with its sets and a bar for the top set, in the text's grey.
- **In the app** the next set is filled in from the last one, so that most sets
  are one tap. The session is kept in the account's encrypted store until it is
  saved; saving goes through the outbox as in part A. Searching the training
  library and changing a saved workout need a connection.
- `exercises` left out of a change leaves them as they are, so an older app
  does not remove what it does not know.

## As built: part D, the server (2026-12-29, migration 0207)

The approved DPIA (section 13) decides where it differs from decisions 4 and 5
above. What it left open, all _chosen here_:

- **"Leads the team" is a role in that very group** with
  `group.activities.manage`: coaches and team managers. Not a role of the
  club, not owning the group, not leading the section above. It stands once in
  SQL and once in TypeScript, and a test compares them, as it does the rule for
  which kinds a choice gives.
- **Only groups that train:** `team`, `training_group`, `age_group` and
  `other`; never a section, a board or a committee.
- **One function gives the leader's answer**, `app.shared_workouts()`, also for
  "Så här ser tränaren det". It masks what is not shared before the
  application reads it. The answer has no field that says what is held back:
  a pulse that was not entered and one that is not shared are both null. The
  time of day, the title, the source and the club's session are never in it.
- **Leaving the team ends the share for good.** The row is deleted when the last
  open participating membership ends, so coming back starts with nothing.
  Turning the club's switch off keeps the choices, which give nothing meanwhile.
- **What a guardian left out stays left out** when the child turns 13; what a guardian
  shared does not stay shared.
- **`since` is the beginning of the day at the club**, so that a workout from the
  morning is shared when one says yes in the evening.
- **Another club's session is never shared** (the DPIA: "Sessions with another
  club: never"). `workouts.activity_id` is emptied when a session is deleted, which
  would turn it into a workout of one's own; so a trigger keeps the club in
  `activity_club_id`. It stands last in `workouts_person_idx`, so a team's page
  sorts such workouts out in the index, before it is cut, without looking up a
  session. Choosing one answers `training_share_other_club`; the
  person's page gets `otherClub`, and a leader only the usual 404.
- **Comments are per team.** Two teams that get the same workout do not read each
  other's. Only the person (and a guardian below 13) takes one away; its
  author cannot. When the sharing stops, the person keeps them and the leaders
  read nothing.
- **The chat's rules are asked of the chat** (`requireMayWriteToInTx`): a valid
  background check where the club asks for one, and nobody who is muted there.
  It holds for tips too, whose text also reaches children.
- **Reports** go to holders of `club.safeguarding.handle`, not into the chat's
  own cases (those are about a chat and its members). The one it is about is
  left out of the list, the notice and the closing of it, also as an officer.
- **A tip without a last day is shown for 28 days.** It is not a deadline and
  nobody is reminded. Only those who use "Min träning" see one.
- **The consent text is version 4.** Version 3 said that only the person and a
  child's guardians can read, which is untrue once there is something to
  choose. Sharing has a text of its own, `consentTexts.training_share`.
- **New leaders** are found by comparing with whom the person was shown, a
  moment after a membership or a role changed and once a day.

## As built: part D, the web (2026-12-29)

What the server's part and the DPIA left open, all _chosen here_:

- **Choosing takes two steps**, and works without scripts: what is shared, then
  a page that says who can read it by name, shows one of the person's own
  workouts as the coach would see it, and has the text one agrees to. Nothing
  is saved before the last button. Stopping is one form, without questions.
- **Pulse and how it felt are asked about on that second page** when they are
  new: a box to tick, or a link that goes on without them.
- **Leaving out one workout is one tap** on its page. Showing one, or changing what
  is shown of it, goes by the same second page.
- **Nobody is asked to share.** A workout's page says who can see it. Teams are
  listed there only when something is shared with them.
- **The leaders' pages** say that sharing is voluntary and that selection must not
  depend on it. They list the workouts, the newest first, with no sum, no order
  between people and no file. A workout that is not shared is the usual
  "not found".
- **The rows in the group** ("Delade pass", "Tipsa om pass") are there for
  those who lead that very group, once the club has turned sharing on.
- **The club's switch is a page of its own**, `/clubs/<id>/workout-sharing`:
  `/clubs/<id>/training` is the training library. The assessment links to it.
- **Reported comments** have a page beside the chat's reports, with what was written,
  and never the workout.

## As built: part D, the app (2026-12-29)

The same steps, rights and texts as on the web. What is the app's own, all
_chosen here_:

- **A leader's phone keeps nothing of others' workouts.** They are never in the
  cache on the disk and never fetched beforehand. They leave the memory with the
  screen, and are asked for again each time it is shown or the app is opened
  again. A refusal, no answer or no coverage takes away what was there. This is
  the exception from "cache first" (ADR 0040): what somebody stops sharing must
  not be read on.
- **One's own choices, comments and tips are cached** and read without
  coverage. A choice, a comment and a report need the network. They are sent at
  once or not at all, never from the outbox, so that nothing is shared hours
  after one said yes. A workout never says "only you" before the app knows.
- **A workout started from a tip** has its form and name, and the tip's distance and
  time beside it, never filled in: they are what was suggested, not what was done.
- **The club's switch and the reported comments are on the web only**; the notice about
  a reported comment opens the web.

## As built: part E, the server (2026-12-31, migration 0233)

The approved DPIA (section 14, V1–V8) is built as written. What it left open,
all _chosen here_:

- **A friendship counts only as the kind it was made as.** `young` is kept on the row.
  When one of two under 18 has their birthday the rule gives no answer, and when the
  other has theirs it gives another one than the row says. So it ends for good on
  the day itself, without a job; the worker deletes the row at night. As
  adults they may ask anew.
- **"A team in common" is any team, now**: both take part in a `team`,
  `training_group`, `age_group` or `other` that is not archived. Which one is
  not stored; a report goes to the club of the first of them when it is made.
- **Asking needs a team in common for adults too**, since that is where one asks.
  Once friends, adults stay friends without one.
- **A no is not told, in any way.** The question stays with whoever asked for its 14 days,
  asking again answers as the first time, and after that it is refused like
  everything else. An ended friendship closes the asking for 90 days both ways.
- **Every refusal to ask is `training_friend_cannot_ask`, every code that does not
  work `training_friend_code_invalid`.** Only what is about the person who
  asks has an answer of its own: no consent, ten questions a day, 200 friends.
- **The ten questions are counted over 24 hours**, also those taken back, by hand or with
  the consent. A question taken back is not asked again before it would have
  been too old.
- **Two who ask each other are friends**: that is a yes from both.
- **A code that fails is not used up**, so a stranger cannot spoil it. Two who use one
  at the same time wait for each other, and one becomes a friend.
- **Protected identity afterwards rests the friendship**, unless it was made by a
  code: then they have shown themselves on purpose.
- **A workout has another ID for friends.** Its own is a UUIDv7, which has the
  time it was written down in it. `app.friend_workout_ref()` is a checksum of it,
  with an index, and is the only one in a friend's addresses, answers,
  notices and events.
- **Each friend has their own thread** about a workout. None sees the others', nor
  that there are others. "Heja!" is counted for the owner and a child's
  guardians only.
- **"All from that day" begins when that day did** where the person is. "None" also
  takes back workouts shared one by one, which would otherwise wait to be shown again;
  those left out stay left out.
- **A reported comment is hidden for everybody but its author**, who is not told.
  "No action" shows it again, "removed" deletes it, "referred" keeps it hidden.
- **Reports between adults use the operators' capability `forum`** and pages of
  their own under `/ops/training-friends/reports`; the forum's module is not
  involved. The operators see the text and the author's name, not who reported.
- **Guardians** of somebody aged 13–17 read with `personId` what the child
  reads, and may report. A guardian of a child under 13 has no friends to
  read about.
- **The export names friends by ID**, not by name.

## As built: part E, the web (2026-12-31)

The words are those of the consent text. What was left open, all _chosen here_:

- **The consent is a yes of its own and shows nothing.** It is saved with "Inga pass";
  what friends get is chosen after it, with one tap, for all friends together.
  When the text changes it is read and agreed to again before anything
  more is shown, and what was chosen stays.
- **"Så här ser en vän det" is in words**, not one of the person's workouts: the
  same for everybody, and it also says what a friend never sees.
- **A code is made and drawn in the browser** (`friend-code.tsx`), which asks for
  it through the usual proxy. No page, form or address from the server
  has it. It is shown until the page is left; after that the page says only until when a
  code works. This is the one thing that needs JavaScript.
- **A code's link does nothing when it is opened.** The browser takes the code out of
  the address and the history and fills in the field. The page says what
  being friends means, and asks. Consent comes first on the same page, and the
  code waits meanwhile. Without JavaScript the code, or the whole link,
  is pasted. Logging in loses what follows the `#`: then the link is opened again.
- **The one who is asked reads that a no is not told.** The one who asks reads only when they
  asked. Lists that are empty say that there is nothing to show, never why.
- **Who reads a comment stands above the field**, before anything is
  written. Before a report it says who gets it, and that the writer is not told.
- **On one's own workout** friends have a part of their own below the leaders', only for
  those who have agreed. "Who can see it" says so when they do.
- **A guardian has the same pages** with `?person=`, without anything to change; the
  pages for asking and for a code are always one's own.
- **Reports have a page beside the leaders' comments** in the club and one in
  the operator console, under the forum's capability but not its switch.
- **The app opens a code's link** when it is installed (`APP_LINK_PATHS`).

## As built: part E, the app (2026-12-31)

The same steps, rights and addresses as on the web. What is the app's own, all
_chosen here_:

- **What friends show and write is treated as a leader's reading is** (part D, the
  app): never on the disk, never fetched beforehand, gone with the screen, with a
  refusal and without coverage. That goes for the feed, a friend's workout, those one
  may ask, one's own comments, and "Heja!" and the threads on one's own workout. **One's
  own list of friends and choice are cached**; a guardian's reading of a child's is not.
- **Every change needs the network** and never goes through the outbox. Showing all
  workouts, showing none again, ending, taking back a question and withdrawing
  the consent ask once more; "one at a time" and an answer to a question do not.
- **A code is in the memory of its screen only.** It is asked for with a button, after
  the app has said that whoever uses it sees one's name. A code that is still valid is
  said to exist, but cannot be shown again. The picture is black on white in dark mode
  too, and is drawn on the phone (`packages/shared/src/qr.ts`).
- **The app has no scanner.** The phone's own camera reads the picture and opens
  `/me/training/friends/code#<code>` in the app, or one pastes the link. This needs no
  permission and no new native module, but a new build, as the address is a new
  link that Android lets the app open. The code is taken out of the link before
  there is a route: it waits in the memory through a login and through the consent, and
  is always asked about before it is used. On the test server it is dropped.
- **A workout never says "only you" before the app knows whether friends see it**, and
  names the friends among those who do.
- **Reported comments are handled on the web only**; those notices open the web.

To try on real phones, one Android and one iPhone, signed in as two adults and as
two people aged 13–17 in the same team: the camera on another phone's screen in light and
dark mode, with the app open, closed and signed out; the link in a message;
sharing the link; a notice about a question, a yes and a comment, also with the app
closed; a friend's workout when the network is turned off and when the other stops
showing it; the picture with the largest text; and a screen reader through the consent, a
question and a comment.
