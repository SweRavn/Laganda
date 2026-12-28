# ADR 0092: A club can make Laganda look like the club

- Status: Accepted (2026-12-26; decisions 11–18 added 2026-12-28)
- Prompt: [P3.32](../prompts/P3.32-club-look.md)

## Context
Laganda has a look of its own (docs/graphic-profile.md). The maintainer wants a
club to be able to replace it, so that its pages feel like the club's. The
public pages (ADR 0077) already let a club choose colours, a theme and a logo,
and compute colours that can be read whatever is chosen. The pages for
signed-in members and the app do not.

## Decision
1. **One look for each club**, used on its public pages, on its pages for
   members and in the app: one or two colours, a logo, a header style and,
   later, a header picture. It is set once. What a club has chosen for its
   public pages becomes its look.
2. **A new club starts with a variant of Laganda's look that suits what it
   does:** the mark in another colour with a small picture in its empty corner,
   a ball for sport, notes for music, a tent for scouting. It follows from the
   club's profile (ADR 0073) and can be changed for another variant. A club
   with no profile, or with several kinds, has Laganda's own lilac. A club that
   removes its own look goes back to the variant.
3. **The club chooses; the system keeps it readable.** The accent colour, the
   text on it and the dark theme are computed from the club's colours, with at
   least 4.5:1 for text and 3:1 for controls. The settings page says when a
   colour was adjusted. The club never picks text colours.
4. **Some things keep their colour in every club:** danger, warnings, protected
   identity, the test server's line and "viewing as". They mean something, and
   must mean the same everywhere.
5. **The look follows the club one is in.** With all clubs chosen, on one's own
   pages, in the help, for the operator and at login it is Laganda's. A member
   of two clubs sees by the colour which one they are in; the name is always
   there too, since colour alone says nothing to some.
6. **A person can turn it off** ("Use the same colours in all clubs"), for
   those who see badly or are used to one look.
7. **The app keeps its icon and name.** One app serves all clubs, and the
   stores allow one icon. Inside it, the club's colours and logo are used.
8. **Laganda is still named** in the footer, with the link to the source code.
9. **No code, style sheets or fonts from a club.** They could hide what matters
   or fetch from other servers. What can be chosen is a list that we test.
10. **Free for every club.** It costs nothing to run: the colours come with the
    list of clubs that every page already reads.

### The header (part B)
11. **The three styles of the public page are the club's**, on every page and in
    the app: `clear` has the page's own surface, `bold` the club's colour as an
    area, `classic` a double line and the club's name with serifs. They change no
    height and no place, only colour and line. In the dark theme a bold header
    is dimmed until white text can be read on it, so that a yellow one does not
    blind. The style is chosen on "Föreningens utseende" and no longer among the
    public page's settings.
12. **Behind the header's text there is nothing, one of six patterns drawn by us,
    or the club's own picture.** Whether the text is dark or light, the pattern's
    colour and how much of the picture is seen are computed: all text has 4.5:1
    on the pattern, and on the whitest and the blackest spot that any picture can
    have. At least 35 % of a picture is seen; a strong colour gives way for it.
13. **In a header's picture nobody can be recognised**, and whoever uploads it
    says so (the API refuses it otherwise). ADR 0077 lets posts have pictures of
    people because each of them can say no afterwards and the post then hides the
    picture. A header has nobody to ask and no place to take a picture down from,
    and it is on every page for years. Only a strip of the picture's middle is
    kept, without metadata. The picture may be seen by anyone while the public
    page is on, like the logo.
14. **A club without a header of its own costs nothing:** no rule, request or
    element. With one, the rules are in the club's own style sheet, whose address
    names the style and what is behind. The pattern is a mask and the picture an
    element of low priority outside the layout: neither is waited for by the
    first paint, and nothing moves when it comes. On a short page a picture is still the
    largest thing drawn, and that comes later ([performance.md](../performance.md)).
15. **In the app** the tabs' header has the pattern or the picture, kept on the
    phone by its ID; the screens above them have the header's colour. A header
    in a strong colour turns the clock and the battery above it white or dark.

### Everywhere else (part C)
16. **An invitation by link or code has the look of the club that invites**, on
    the web and in the app, for whoever is not logged in too: it already names the
    club. **A guardian's invitation keeps the product's look:** it is about a
    child, says less on purpose, and a club's colours would tell whoever got the
    link by mistake where the child is.
17. **On paper:** a printed page has the club's name, logo and line at the top. The
    club's PDFs (invoice, credit note, reminder, receipt, budget papers, signature
    page) have the line and the logo in the margin, so nothing else on them
    moves. A PDF already made is never made again. The operators' invoices to the
    clubs have the product's look. Files with only values (CSV, iCalendar, SIE)
    have none.
18. **Emails are plain text and stay so** until somebody decides that they get a
    layout, which is a decision of its own (what mail programs show, images that
    tell when a mail was opened).

## Consequences
- A picture of the team cannot be a header. If the maintainer wants that, it
  needs the consents of ADR 0077 and a way to take the picture down when one of
  them is taken back.
- `club_public_sites.theme` is written alongside like the other old columns.
- Every colour on the web and in the app must come from the tokens. A test
  goes through random club colours in both themes.
- Colours can change while an app is offline: it uses the last it has seen.
- Groups and sections have no look of their own for now. A section of a club
  with several sports may want one; it would be this look with fewer choices.

## Alternatives
- *A picture with a dark veil and white text:* fails on a light picture unless
  the veil is so strong that no picture is left; the computed share shows as much
  as each colour allows.
- *The pattern in the club's colour as a file:* an address for each pair of
  colours and theme, and a picture that the browser opens before the first paint.
- *A look only on the public pages:* what we had; members spend their time in
  the other pages.
- *An app of its own for each club:* a store account, a review and a build for
  every club.
