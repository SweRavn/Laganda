# Word list

One word per thing, in every text people read: the web, the app, emails,
notifications, help pages and demo data. Code keeps its own names (`club`,
`chat`, the permission `club.channels.create`); they are not shown to anyone.

`packages/i18n/src/words.test.ts` fails when a word in the last column is used
in a message, a help page or an automation that comes with the product.

| Thing | Svenska | Norsk (bokmål) | English | Not used |
|---|---|---|---|---|
| The organisation people are members of | förening | klubb | club | sv: klubb |
| A place to write to each other | chatt | chat | chat | sv, nb: kanal; en: channel |
| The chat a group always has | gruppens chatt | gruppens chat | the group's chat | sv: standardkanal |
| All one's own chats | Mina chattar | Mine chatter | My chats | sv: Mina kanaler |
| What one writes to a group's leaders | Skriv till ledarna | Skriv til lederne | Write to the leaders | |
| The code or key asked for besides the password | tvåstegsverifiering | totrinnsbekreftelse | two-step verification | sv: tvåfaktorsinloggning, tvåstegsinloggning, andra faktor, MFA; nb: tofaktorautentisering, totrinnsinnlogging, andre faktor, ekstra faktor; en: two-factor, second factor, two-step login |
| Whoever runs the club, and the built-in role's own name | föreningsadministratör | klubbadministrator | club administrator | sv: föreningsansvarig; nb: klubbansvarlig; en: club manager |
| Whoever runs the server | den som driver servern, driften | den som drifter serveren, driften | whoever runs the server, the operators | "the administrators" |
| Whoever keeps the member register | medlemsansvarig | medlemsansvarlig | registrar | sv: registeransvarig; nb: registeransvarlig |
| A message from the product, in the app or on the phone | notis | varsel (pushvarsel) | notification | sv: avisering; nb: push-varsel; en: notice |
| What is written on the noticeboard | anslag | kunngjøring | announcement | nb: oppslag (the board is still "Oppslagstavlen") |
| Waiting for a place | kö | venteliste | waiting list | sv: väntelista; nb: kø; en: queue |
| Saying yes to an expense or a trip | godkänna | godkjenne | approve | sv: attestera; nb: attestere; en: attest |
| A person whose details are secret | skyddad identitet | beskyttet identitet | protected identity | sv: skyddade personuppgifter; nb: beskyttede or skjermede personopplysninger |
| What a team does between matches | träning | trening | training | en: practice |
| What one person wants to get better at, written down with the leaders | utvecklingsplan; the page: Min utveckling | utviklingsplan; Min utvikling | development plan; My development | |
| Asking people to come to an activity | kallelse; kalla | innkalling; innkall | call-up; call up | nb: kall inn |
| Teams that do something together until a last day | tillfällig grupp | midlertidig gruppe | temporary group | |
| Somebody from another group who is in the group for longer (the built-in role) | gästspelare | gjestespiller | guest player | |
| What a club or group does, and the words and tools it gets for it | idrott och verksamhet; verksamhetsprofil | idrett og virksomhet; aktivitetsprofil | sport and activities; activity profile | sv: only "Verksamhet" |
| What members pay the club | avgift | kontingent (treningsavgift for that kind) | fee | nb: avgift alone |
| What somebody eats and does not eat | kost och allergier | kosthold og allergier | diet and allergies | nb: kost |
| Travelling together | samåkning | samkjøring | car pool | en: car pooling, carpool |
| What a club turns on for its country | tillägg | tillegg | add-on | en: plugin |
| Where something happens | plats | sted | place | en: location |
| Getting into the product | logga in | logge inn | log in | en: sign in |
| What the club pays for the product | abonnemang | abonnement | subscription | sv, nb: plan |
| What the product runs with on the server: the database, the web server and the rest | tjänsterna | tjenestene | the services | |
| The server itself with its system | maskinen | maskinen | the machine | |
| Fixes for security, of the services or the machine | säkerhetsuppdateringar | sikkerhetsoppdateringer | security updates | |
| Turning the whole server off and on | starta om servern | starte serveren på nytt | restart the server | |
| Nothing is updated until somebody says so | pausa uppdateringarna | sette oppdateringene på pause | pause updates | |

## Roles
A club names its own roles. Wherever a role somebody holds is shown, the
club's name for it is used (`clubRoleName` and `ownRoleName` in
`packages/i18n/src/profiles.ts`; `roleNames` in the API's answers), and the
built-in name only when the club has none. Texts that explain a role in general
keep the general name. Permissions decide what somebody may do, never a name.

## Not the same thing
These look alike but differ, and keep a word each:

- **avgift / faktura** (fee, invoice): what is owed, and the document that
  asks for it.
- **grupp / lag** (group, team): a team is one kind of group. General texts say
  group.
- **medlem / person** (member, person): a guardian or a leader need not be a
  member.
- **förälder / vårdnadshavare** (parent, guardian): "vårdnadshavare" where the
  law decides who it is, "förälder" in everyday texts.
- **aktivitet / evenemang** (activity, event): what a group does, and what one
  signs up for.
- **inbjudan / kallelse** (invitation, call-up): into the club, and to an
  activity or a meeting.
- **gästspelare / gäst** (guest player, guest): in the group for longer, and
  somebody who came to one training.
- **avanmäl / avboka** (nb: meld av / avbestill): what one has signed up for
  (an event, a duty shift), and what one has booked (a seat, a hall).
- **kontingent / avgift** (nb only): what members pay, and the fee of an event.
- **anslag / notis**: what somebody wrote for many to read, and the product
  saying that something happened.
- **mejl / e-post(adress)**: the message, and the address it goes to.

## Dates and times
One style each, in the web and the app, in the reader's language:
`dateStyle: "medium"` ("27 dec. 2026"), `"full"` where the weekday matters, and
`timeStyle: "short"`. The clock has 24 hours in every language, English too
(`hourCycle: "h23"`; "15:30", never "3:30 PM"). Norwegian and Swedish weekdays
and months are written in lower case inside a sentence; only the first letter
of a heading or a line is a capital. `packages/ui/src/date-time.tsx` and
`apps/mobile/src/components/date-time.tsx` write them; the time zone is
named only when its clock differs from the reader's. `date-style.test.ts` in
both apps stops other styles.

## Swedish grammar
"Klubben" was a common-gender word and so is "förening": *en förening,
föreningen, föreningar, föreningarna; föreningens*. In compounds the word
gets an *s*: *föreningsadministratör, föreningssida, föreningskläder*.
"Chatt": *en chatt, chatten, chattar, chattarna*.

## Where the old words stay, and why
- **Search words** (`functionSearch.items.*.words` and `keywords:` in help
  pages): somebody who searches for "kanal" or "klubb" must find the page.
- **Consent texts that have been released** (`consentTexts.*.v1`): what
  somebody agreed to is never edited (ADR 0041). The next version of a text
  uses this list.
- **Names**: a club called "Strandvikens Volleybollklubb" and a house called
  "Klubbstugan" are names. Clubs write their own texts as they like.
- **Norwegian**: "klubb" is the everyday word there.

## Adding a word
Add a row here and, when a word must not be used, a line in `NOT_USED` in the
test. An exception goes in `ALLOWED` there, with its reason. Add the old word to
the search words too (`function-catalogue.test.ts` in the web tests some).
