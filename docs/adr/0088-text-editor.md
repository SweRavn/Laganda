# 0088 — One text editor, with pictures in the text

**Status:** Accepted (decided 2026-12-26; P3.28, parts A and B built). Builds on ADR
0027 (web budgets), 0028 (the app), 0053 (the Markdown subset), 0055 (web
forms), 0061 (pictures), 0077 (public pages) and 0078 (exercises).

**Context.** Exercises, announcements, posts, governing documents, minutes and
letters are formatted texts, written as Markdown signs in a plain field. Few
leaders know the signs, and a picture could only stand beside a text, never in
it. The maintainer asked for one editor that shows the text as it will look,
the same everywhere, with pictures added directly in it.

**Decision.**

1. **ProseMirror, used directly,** with a schema that is exactly our Markdown
   subset. It is MIT, about 68 KB compressed for what we use; Tiptap (the same
   core with a layer on top) came to 130 and Lexical to 163. Nothing can be
   written that cannot be stored.
2. **The text is stored as before:** a Markdown string. HTML is neither stored
   nor sent. New, and only where a text may have pictures: a picture alone on
   its line, `![description](picture:<uuid>)`. Elsewhere such a line is text.
   Older texts need no conversion.
3. **What nobody has changed is stored as it was, to the byte.** The editor
   keeps the source of every block and writes anew only what was edited. What
   it writes is read again by the same parser and must say the same thing.
   The subset has no escape signs, so a text that types signs next to
   formatting can be impossible to write exactly; then the nearest thing is
   stored, and the writer sees that when leaving the field.
4. **The textarea stays the form's field.** The editor covers it, writes to it
   at every change and tells the form as if it had been typed. Everything that
   ADR 0055 gives a form (unsaved changes, drafts, field errors, saving in
   place) works as before, and so does a page without JavaScript or a phone
   that could not fetch the editor: the field is written in as it is, with a
   line on how.
5. **Fetched when a text is written.** The page keeps the toolbar's room
   from the start, so nothing moves; the editor is files of its own, and its
   words are fetched with it (`/editor-texts/<locale>`). None of it is in a
   page's initial JavaScript, and the 150 KB of ADR 0027 is not raised for it:
   a page with the editor carries about 1.5 KB more. Pages that only read a
   text must not import the field, since Next.js then sends it.
6. **Pasted HTML is only read.** ProseMirror parses it in a document that runs
   and fetches nothing, and the schema takes what it knows. Reading it needs a
   Trusted Types policy, `ProseMirrorClipboard`, which the CSP allows on
   signed-in pages and not on public ones. Styles and event handlers are taken
   out of the HTML first; the CSP would refuse them there too.
7. **A picture belongs to what the text belongs to.** It goes through the
   existing pipeline (pre-signed upload, virus scan, new images without
   metadata). The server refuses a text that refers to a picture which is not
   among the item's own; whoever may read the text gets the picture's links
   with it, nobody else. In an exercise the texts' pictures are saved as the
   version's pictures: a picture that no text and no list has any more is not
   in the next version, and is deleted once no version has it. It is shown
   where the text has it, not once more in the list.
8. **The same editor in the app, in a web view** (part D), which shows a
   document bundled with the app and nothing else. `react-native-webview` is
   native code, so it is in the first build for the stores already now; the
   editor itself can then arrive as an update over the air.
9. **Short fields and the chat stay plain.**

**Alternatives considered.** *Tiptap* and *Lexical*: larger, and we would
still write the schema and the Markdown ourselves. *A Markdown field with a
preview*: does not remove the signs. *Storing the editor's JSON or HTML*: every
reader (app, emails, PDF, search) would need a new format, and old texts a
conversion. *A native editor in the app*: a second editor with rules of its
own that must agree with the first.

**Consequences.**

- One schema, one parser and one writer (`packages/shared/src/markdown.ts`,
  `markdown-write.ts`) decide what a text can be. A new kind of block is added
  in the parser, the writer, the editor's schema and the two readers.
- Whoever copies an exercise to another club gives its pictures new IDs in the
  texts too: `remapPictures(source, map)`.
- An app version from before this ADR shows a picture's line as text. None is
  released.
- The editor has no nested lists, tables or underlining, since the subset has
  none. Pasted ones become flat lists and paragraphs.

## As built: part B, announcements and posts (2027-01-01)

- **Announcements have a table of their own, `announcement_pictures`.** A
  common one for all texts was considered. It would need one rule for who may
  read a picture that knows every kind of text, or a picture's owner would be
  a type and an ID without a foreign key. With a table per kind the picture
  goes with its announcement (`ON DELETE CASCADE`), and the only thing that
  hands out its links is the code that has just let somebody read the
  announcement. Posts need none: they have `public_pictures`, with who is in
  them. Part C decides again for documents, and for the same reasons.
- **Which pictures a text may have** is checked when it is saved: the
  announcement's own, or those its writer uploaded in the club and has not
  used. Another announcement's, person's or club's picture is refused with the
  same answer as one that does not exist.
- **Posts' pictures are still added under "Pictures"**, where the writer
  answers who can be recognised (ADR 0077); the editor's button puts one of
  the post's pictures at the cursor. An image that is pasted there is not
  uploaded past that question: the dialog says where pictures are added. A new
  post is saved first, as before. An announcement that becomes a post leaves
  its pictures behind, since nobody has said who is in them.
- **A post's text holds a picture's ID and no description.** The description
  is the picture's own and is checked with it. The API takes out the lines of
  pictures that this reader is not shown, so withdrawing a consent reaches the
  text with no change to it.
- **Names after "@"** are suggested in the editor as in the plain field, from
  the same list, and are stored as the same text.
- **Changing an announcement** is done on the page where it is read, so the
  editor is fetched there only when the field is used (`load="focus"`).
- **No headings** in announcements and posts: short texts under a title of
  their own. A heading that an older text has is kept and shown.
- **Emails** have the description in the picture's place and the link to the
  announcement; push has no text, as before.
- **In the app** the pictures are shown where the text has them. Those of
  announcements are kept on the phone as the training plans' are; a post's are
  not, since who may see it can change. The app's plain field shows a
  picture's line and says to leave it; saving there keeps the pictures.

## As built: part D, writing in the app (2027-01-02)

- **The editor is a package of its own, `packages/editor`.** The web uses it
  as it is. For the app, `pnpm --filter @laganda/editor page` builds it with a
  small page to one HTML document in `built/page.json` (265 KB, 85 KB
  compressed). It is committed, so that neither Metro nor an update over the
  air needs a build step before; a test builds it again and compares.
- **Where it is used:** announcements (new and changed), an exercise written
  from an activity, match reports and posts, training programmes (the
  programme's, a session's and an exercise's text) and the forums. The app has
  no other field for a formatted text.
- **The field is plain until the page is there,** and is exchanged only while
  nobody writes in it. It stays plain when the page fails, has not begun after
  eight seconds, or its process ends, and for everyone with a screen reader:
  a web view inside a native form is hard to find one's way in with one, and
  nobody has tried it on a phone yet. The plain field can preview the text and
  put in pictures too.
- **Rule 1, `originWhitelist`.** The library opens an address that is *not* in
  the list in the phone's browser, without asking us. A list limited to the
  document would therefore let a link leave the app. The list allows
  everything, so that `onShouldStartLoadWithRequest` is asked about every
  address, and it refuses all but the document before the page has begun.
  Android goes on by itself when the answer is late; a page that got anywhere
  else is taken away and the plain field comes instead. The page also stops
  clicks on links.
- **Questions about links and pictures** are asked by the app, between the
  toolbar and the text, not in the page: it has no fields of its own, and the
  camera and library are the phone's.
- **New pictures wait on the phone,** encrypted with the draft, and are
  uploaded when the text is sent, so that nothing that was never sent is on
  the server. In the text they have an ID of the phone's own until then
  (`remapPictures`). One that arrived before something else failed is not sent
  again, unless twelve hours have passed: the server drops a picture that no
  text has after a day. The page gets a picture as a JPEG 480 px wide.
- **Posts** place only the post's own pictures, as on the web. Programmes and
  forums have no pictures in the text: a programme's are beside it, and the
  forums' are added on the web.
- **Drafts** of announcements and exercises are kept for 30 days in the
  account's encrypted store, which is emptied when one logs out. Whoever opens
  one again is told so, and is told when the text has been changed by somebody
  since. Posts, programmes and the forums had drafts already. The photo beside
  an exercise (not in its text) is not kept with its draft.
- **No emoji button:** the phone's keyboard has them.
