# "Download my data": the file (schema version 1)

A person (or a full guardian, for a ward) requests the file on
`/me/privacy` or with `POST /api/v1/me/data-exports`; the API's job runner
writes it (`privacy:export`, ADR 0041) and the requester downloads it for
seven days with `GET /api/v1/me/data-exports/{exportId}/download` (a
pre-signed link valid five minutes; a recent login). The file is a ZIP
with two entries:

- `index.html`: the same data for people, in the requester's language,
  with a README (who is responsible for each part, what is not included,
  how to ask a club for more). Self-contained: no scripts, no external
  resources.
- `data.json`: the data for machines, described here.
- `files/`: the files the subject gave (issue #41): the profile pictures
  (`files/pictures/<pictureId>.webp`, a club's own under
  `files/<clubId>/pictures/`, the largest size), the pictures and films of
  their own training programmes (`files/training/<id>.webp` or `.mp4`, as
  they are kept), their pictures in the forum
  (`files/forum/<id>.webp`) and the document versions
  they uploaded (`files/<clubId>/documents/<versionId>/<file name>`), as
  stored. A row's `file` names its path; `null` when there is none (a
  picture not ready, a document deleted or refused by the virus scan). A
  file the storage no longer has is left out.

## data.json

```json
{
  "schemaVersion": 1,
  "generatedAt": "2026-11-02T10:00:00.000Z",
  "locale": "sv",
  "subjectPersonId": "…",
  "requestedByPersonId": "…",
  "parts": [
    { "controller": "platform", "sections": { "person": [ … ], "account": [ … ] } },
    { "controller": "club", "clubId": "…", "clubName": "…", "sections": { "memberships": [ … ] } }
  ],
  "people": { "<personId>": { "name": "Anna Lindqvist", "protected": false } }
}
```

- `parts` lists the platform's part first, then one part per club the
  subject has or had a relationship with (membership, event sign-up or
  application). `controller` says who is responsible for the part under
  GDPR: the platform, or the club.
- Each section is an array of rows. Keys are camelCase forms of the
  database columns; times are ISO 8601 in UTC; dates are `YYYY-MM-DD`.
- People other than the subject appear as IDs (keys ending in `PersonId`,
  `PersonIds` or `WardIds`); `people` names those the requester may see in
  Laganda, as the API would show them (ADR 0022). An ID without an entry
  in `people` is someone the requester cannot see.
- Clients ignore unknown keys and sections: later versions add, never
  remove or rename (`schemaVersion` changes only when they must).

### The platform's part

| Section | Rows |
|---|---|
| `person` | The person: name, birth date, gender, protected identity, phone, address; `personalIdentityNumber` (`country`, `value`) when stored |
| `account` | Login email, language, time zone, theme, notification settings, car-pool defaults (never the identity provider's subject or session handles) |
| `pushDevices` | Phones with notifications: service, platform, app variant, last used, turned off (never the token) |
| `calendarFeeds` | Calendar subscriptions (P1.11): scope, club and group, the chosen people, label, last fetched, revoked and why (never the secret or its hash) |
| `supportMessages` | What the subject wrote to Laganda's support for the club (P3.26 part D): the case's subject, the text and when (decrypted for this file only). The support's answers and notes are not included |
| `dietaryNeeds` | Dietary choices and allergies (P3.4): the choices, the allergies marked severe, the note, when the consent was given (decrypted for this file only) |
| `trainingConsent` | The consent to "Min träning" (P3.25): when, and which text |
| `trainingDevelopment` | That the person sees their own figures over time (P3.38 part D): when it was turned on, and which text. Only in the person's own file: in a guardian's it is empty, on or off. The figures are not in the file, as they are not stored |
| `workouts` | The person's own workouts (P3.25): form, when, measures, title, note, how it felt, pulse, the club's session it belongs to, `programme` (which session of which training programme it was), its splits and intervals, at the gym the exercises with their sets, weights in grams (decrypted for this file only). A guardian's file of a child from 13 has no notes and no names of exercises the child wrote; without the right to read the workouts the section is empty |
| `workoutShares` | What is shared with the leaders of teams (P3.25 part D): the group, `scope` (`chosen` or `all`), `kinds`, from when, which text and when it was chosen, and the choices for single workouts |
| `workoutComments` | What has been written about the workouts, by whom as (`leader`, `person` or `guardian`), and what the person has written as a leader about others' workouts, without whose (decrypted for this file only). A guardian's file of a child from 13 has those by adults |
| `trainingFriendSharing` | What is shared with all friends together (P3.25 part E): `scope` (`none`, `chosen` or `all`), from when, which text and when it was agreed to, and the choices for single workouts |
| `trainingFriends` | Friends and open questions: the other person's ID, `askedByMe`, `status`, `byCode` and when. That somebody has said no is not there, as it is not told |
| `workoutCheers` | "Heja!" between the person and their friends: when, and the workout when it is the person's own |
| `friendComments` | What the person and their friends have written to each other about workouts (`mine`; decrypted for this file only), with the workout when it is the person's own. Not a friend's comment that has been reported. All four sections are in the file of a child from 13 that a guardian asks for, as the guardian reads them in the app |
| `friendProgrammes` | Training programmes given to friends (`given` true) and got from them and not added (P3.38 part C): the friend's ID, the title, when, and while it is kept the description and `sessions` (decrypted for this file only); `putAside` for what was got. What a friend did with one is not there, as it is not told. Also in the file of a child from 13 that a guardian asks for |
| `trainingProgrammes` | The person's own training programmes (P3.38): `title`, `description`, `sessions` with their exercises (decrypted for this file only). A guardian's file of a child from 13 says only that there are some, and when they were changed. A copy of what a leader gave has `givenByLeaderIn` (the club) and `givenToMeAlone`, and is whole in a guardian's file; its pictures and films are the leader's and are not in it. One of what a friend gave has `fromFriend`, `givenAt`, and `friendId` while the two are friends and it is not taken back; it is as whole, and as much without the pictures |
| `givenProgrammeAnswers` | What the person answered to programmes from leaders (P3.38 part B): which, `added` or `put_aside`, which text was agreed to for one meant for them alone, and when |
| `trainingMedia` | Their pictures and films (P3.38): the programme, `kind`, status, `shows` (who is in it), type, size, length, `file`. Not in a guardian's file of a child from 13 |
| `forumPosts` | What the person has written in the forum (P3.42 part B): the thread, its kind, `title` (when it began the thread), `body`, the club it was written from, and whether and why it is hidden. A message in a forum's chat (part C2) has the kind `chat` |
| `forumPictures` | Their pictures in those posts: the post, `alt`, `file` |
| `forumVotes` | The wishes they have voted for: the thread, its title, when |
| `forumReports` | What they have reported: the post's ID, ground, what they wrote, how it ended and when |
| `forumDecisions` | What moderators decided about them: kind, ground, reason, until when, their objection and its answer; never who decided |
| `forumHiddenAuthors` | Whose posts they have hidden: how many and since when, never whom |
| `forumRules` | Which version of the forum's rules they accepted, and when |
| `forumMemberships` | The forums on other subjects they are in (P3.42 part C1): the forum's name, the club they are there from, whether they moderate, since when; `chat` when they are in its chat (part C2): since when, `notices` and how far they have read |
| `forumRequests` | Forums they have asked to join: the name, the club, when, and when it was refused |
| `matchMoveAnswers` | Requests from other clubs to move a match that they have answered for their team (P3.42 part D): the asking club and team, when the match was, and what they answered for each time |
| `forumModeratorInvitations` | Forums they have been asked to moderate and have not answered: the name, the club, when |
| `clothingSizes` | Clothing sizes (P2.11): top, bottom, shoe, when and by whom confirmed |
| `pictures` | Common profile pictures (P3.3): status, type, size, who uploaded, `current` (the one shown), `file` |
| `guardianships` | Family links where the subject is the guardian or the child: kind, rights, status, period, the decision at the adult age |
| `guardianInvitations` | Family invitations the subject sent (without the invited address) |
| `notifications` | The inbox of the last 90 days: type, category, what it is about, read |
| `dataExports` | Requests for the subject's data (also this one) |
| `erasureRequests` | Account deletion and erasure requests concerning the subject |
| `history` | Record history of the person row, the account, the clothing sizes and the common pictures (secrets, hashes and email addresses removed) |

### A club's part

| Section | Rows |
|---|---|
| `clubProfile` | Member number, fields shared with the club, emergency contacts, protected in the club, the club's picture and a common picture taken away in the club (never the club's notes) |
| `memberships` | Status, type, period |
| `groupMemberships` | Group, function, jersey number (P2.11), the details the group's activity profile has about the member (`details`, P3.23), period |
| `roles` | Club roles and who gave them |
| `employments` | Employment in the club |
| `consents` | Purpose, text version, how and by whom given, withdrawn; `text`: the text agreed to, in the file's language |
| `joinRequests` | Applications, the person's message and the club's answer |
| `matchMoves` | Requests to move a match that they have asked or chosen in (P3.42 part D): `title`, `state`, when the match was, the times proposed; for one they asked also `reason` and their own `words` (decrypted for this file only, until 90 days after the match) |
| `waitingLists` | Waiting-list places with the applicant's note (never the owner's) |
| `responses` | Answers to activities, with the activity's title and start |
| `attendance` | Attendance marks |
| `callUps` | Call-ups |
| `eventRegistrations` | Sign-ups with answers; `sensitiveAnswers` decrypted (only in this file) |
| `paymentRequests` | Payment requests (P3.6) for the subject or paid by them: purpose, event, payer, description, amount, due, status, paid or cancelled |
| `payments` | Payment attempts on those requests, or started by the subject: method, status, amount, receipt number, reference, paid, error code, the amount refunded (never the provider's callback token or the payer's phone number) |
| `feeInvoices` | Member fee invoices and credit notes (P3.7) the subject pays or is on: number, payer, dates, reference (OCR/KID), totals, paid, credited, reminder fee, status, a credit note's reason |
| `feeInvoiceLines` | The subject's lines on those invoices: plan, description, period, base, discounts, amount, VAT code, credited |
| `feeInvoiceReminders` | Reminders on invoices the subject pays: step, sent, new due date, balance, fee |
| `feePayers` | Who pays the subject's fees, or whose fees the subject pays, and who chose |
| `feeExemptions` | The subject's exemptions from fee plans: plan and period (never the reason, which only `club.fees.manage` sees; also removed from `history`) |
| `feeRunsLeftOut` | The check before invoicing (P3.40): the runs the subject was left out of, or is below the club's limit in while the run waits, with the groups and what their leaders answered (never who answered or left them out) |
| `feeCredits` | What the club kept for them as a payer (P3.9): from a credit note or an overpayment, used by an invoice or refunded, what is left |
| `cashDeskContributions` | Team cash desk contributions (P3.8) asked of the subject: title, amount, due, the share's status, paid or cancelled (never a cancellation's reason; also removed from `history`) |
| `cashDeskEntries` | The cash desk's entries that refer to the subject (their payments of a contribution): desk, number, date, kind, amount, text |
| `pictures` | The club's own profile pictures of the subject (P3.3): status, type, size, who uploaded, `current`, `file` |
| `chatMessages` | Chat messages the subject wrote (P2.1), hidden ones too: chat, text, reply to, edited, hidden and by whom (`sender` or `moderator`, never the moderator), `earlierVersions` (the texts before each edit); people named with @ by the name the requester may see |
| `chatMentions` | Chats where others named the subject with @ (P3.44): chat and time, never the text or by whom |
| `developmentPlans` | Plans for one's development (P3.41): who has said yes, when and to which text, the teams it is with, the goals (`text`, `practice`, `status`, `reworded`: somebody else has changed the proposer's words; `works` and `badges` under it that the subject may see, by title) and the follow-ups, by whom as (`person`, `guardian` or `leader`), and the day chosen for the next one (`nextFollowupOn`). Decrypted for this file only; the same in a guardian's file of a child under 18. Not a leader's draft, which nobody but its writer reads |
| `developmentPlanTexts` | What the person has written as a leader in others' plans that they still read, without whose |
| `documents` | Document versions the subject uploaded (P2.2): document, folder, version, file name, size, type, scan status, uploaded, deleted, `file` |
| `publicPosts` | Posts the subject wrote, for the club's public page (P3.11) or inside the club (P3.29): group, `reach` (who reads it), kind, title, text (mentioned people as `@{token}`), a change that waits, status, the message when returned, sent in, published |
| `publicAppearances` | Posts that mention the subject and pictures they are in (P3.11, P3.29): `kind` (`mention`, `picture`), the post's title, `reach`, group and status, the picture's text and whether it is shown |
| `postFollows` | Groups whose blog the subject has looked at (P3.29): group, when last, and whether they asked for notices |
| `documentSignatures` | Signatures asked of the subject (P2.4): document, version, role, who asked, level, provider, the signed SHA-256, signed |
| `carpoolOffers` | Cars the subject offered (P2.7c): activity, direction, seats, `seatsBooked`, departure place and time, distance, the driver's note |
| `carpoolBookings` | Seats booked for or by the subject: the car (driver, direction, activity), passenger, booked by, status, confirmed (by a guardian), cancelled |
| `dutyShifts` | Duty shifts (P2.6) the subject works or that count for them: type, title, group, time, source, status, bought out, marked |
| `dutyQuotas` | The quotas of the subject's groups per season and the subject's share: shifts per player, done, planned, bought out |
| `dutyBuyouts` | Duties bought out (P3.9) for the subject, or paid for or asked for by them: group, season, shares or the shift, amount, status, when paid |
| `dutySwaps` | Shift swaps the subject offered, asked for or took |
| `dutyUnavailability` | The days the subject cannot take a shift |
| `expenseClaims` | Expense claims (P2.5, P3.9) the subject made: kind (mileage, purchase), group (none: for the club), activity, amount, status, who it went to, the decision and its reason, exported, an explanation in place of a receipt, the receipts' file names, when paid |
| `expenseClaimLines` | Their lines: description, quantity and unit amount or the day bought, amount, VAT, the car pool offer |
| `expensePayouts` | How their claims were paid (P3.9): method, amount, the last digits of the account, status, date |
| `payoutAccount` | Their account for payouts in the club (P3.9): kind, number and holder in full, only in a file the person asked for themselves (otherwise the last digits) |
| `backgroundChecks` | Background-check verification metadata (P2.8): check type, issuing country, issued, verified, by whom and how, valid until, superseded or closed and why (the club never stores the certificate) |
| `backgroundCheckRequests` | Checks the club asked for: type, status, who asked, the check that came of it (never the plugin's reference; also removed from `history`) |
| `clubMessages` | "Från föreningen" (P3.18): the automations' messages about the subject or sent to them, as the reader got them (title and text in the file's language, the given name as the requester may see it), the documents attached |
| `tasks` | Tasks assigned to the subject (meetings' action items, automations' tasks), with their status, and the automations' tasks about the subject |
| `privacyCases` | Questions about personal data the subject asked (P3.31): kind, state, outcome, whom it was about, when it came and was closed, and the conversation (the club's answers without who wrote them). Only in a file the person asked for themselves |
| `trainingTips` | Tips about workouts (P3.25 part D): those the subject wrote for a team, and those sent to them by name: group, form, title, text, measures and the days they were meant for (never how many did them) |
| `givenProgrammes` | Programmes the subject gave as a leader (P3.38 part B): the group, whether it was for one person (never whom), when, title, text and sessions. Only in the subject's own file |
| `givenProgrammeReports` | Reports the subject made about such programmes: reason, note, status and when; not who handled them |
| `invitationsSent` | Club invitations the subject sent (without addresses) |
| `history` | Record history of the rows above (the club's notes, addresses and secrets removed) |

## Not included

The clubs' internal notes on people (a club answers a full access request
itself), other people's contact details, the audit log's IP hashes, and
backups (they expire; ADR 0030), the club's books (vouchers are the
club's accounting records; the subject's payments, invoices and cash desk
entries are in the file above), and the reasons the club writes down for
an exemption from a fee or a cancelled cash desk share.

Also left out: chat reports and safeguarding cases (the club's
safeguarding record), who hid a message, the background-check service's
reference, other passengers on the subject's car, document versions others
uploaded, and records of the club's work that only name the subject as
the one who did it: watched news read or handled (P3.19), folders,
announcements, meetings and programmes created, and assessments and personal
data breaches written, advised on or decided for the club (P3.31). Sections and collections
of groups (P3.20) hold no personal data beyond the group memberships
above.

Not yet in the file ([#45](https://github.com/SweRavn/Laganda/issues/45)):
which announcements the subject read and which documents they viewed,
their chat memberships, reactions and muted chats, and the events they
were invited to. Until then a club answers an access request for these
itself.
