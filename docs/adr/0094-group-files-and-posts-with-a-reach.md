# 0094 — A group's files, and posts with a reach

**Status:** Accepted (P3.29; the maintainer approved the prompt's recommended
answers). Built, parts A to D; how the step to the public page and the app
work is in the amendment at the end. The points marked _chosen here_ are the
design's own. Extends
ADR 0049 (documents) and ADR 0077 (public pages); builds on ADR 0022
(protected identity), ADR 0041 (consents) and ADR 0069 (sections).

**Context.** A group's documents exist, but nothing can be put there before a
folder is made, and few find it. A team can write for the public page and for
nobody else, and a club without a public page has nowhere to write. A report
from a trip is written once and has different readers over time: first the
team, then the section, perhaps everybody.

**Decision.**

## The group's files

1. **A file is put on the group, not in a folder.** `POST
   /groups/:groupId/files` puts it in the group's *own folder*: the oldest
   folder at the top of the archive that is named "Filer" (or "Files") and
   whose audience is exactly the group. When there is none it is made, with
   that name in the club's language ("Filer 2" if the name is taken by a
   folder for others). The group's other folders stay folders with their
   names. Nothing is stored about which folder that is (_chosen here_): a flag
   could point at a folder whose audience has been widened since, and a file
   put "on the team's page" would then be read by others. Versions, audiences,
   virus scan and storage quota are ADR 0049 as it is; there is no second
   archive.
2. **`GET /groups/:groupId/files`** is what the tab shows in one answer: the
   files of that folder and the other folders of the group the caller may open.

## One kind of post

3. **One post, with a reach.** `public_posts` keeps its name; the code says
   "post". `reach` is `group`, `section`, `club` or `public`; what exists is
   `public`. A match report is always `public` for now, and the club's news
   are `club` or `public`.
4. **Who may read is one rule in the database.** `app.may_read_post(...)` is
   used by a *restrictive* row-level security policy on the table, by the
   lists and by the authorization of one post. A row with a narrower reach
   than `public` is invisible to every statement that is not

   - by somebody the reach names,
   - by its writer or the writer's guardian,
   - by a job of the system, or
   - by the *post desk*: `withTenant({ postDesk: true })`, set only by the
     service for writing and approving, after a policy has let the caller in.

   The functions the public pages read through also say `reach = 'public'`
   themselves, since the page's preview runs with a person. A new function
   that forgets it still finds nothing as an anonymous visitor.
5. **Whom a reach names.** `group`: those in the group now, and guardians who
   get the messages of somebody in it. `section`: the same for the section and
   every group below it, and the post's own group. `club`: everyone in the
   club, as a document or an announcement for the club. It is asked at each
   reading: somebody who leaves or changes team stops reading at once. When
   the group is archived its posts are read by nobody but those who manage
   them, and come back with it.
6. **A section** is the group itself when it has groups below it, else the
   group above it: it and all groups below. A group without one has no such
   choice. `section_group_id` is kept with the post, so that a team that moves
   does not take old posts to new readers.
7. **Publishers of the club do not read a team's own posts** (_chosen here_).
   `club.public_posts.publish` opens posts with the reach `section`, `club` and
   `public`; one with the reach `group` only while somebody has reported it.
   What a team writes for itself is as closed as its chat (ADR 0047).

## Moving outwards and inwards

8. **Widening is an act of its own.** `PUT /posts/:postId/reach` says who will
   read it from now on. It takes somebody who may publish. The wider reach is
   kept in `wanted_reach` while the check of ADR 0077 (`public_posts:check`)
   reads the text and the pictures for the *new* reach; until it has passed,
   the post is read by those who could read it before. An earlier approval does
   not count for a wider reach.
9. **Narrowing works at once,** also for the writer alone, in the same
   transaction. Links to pictures are given out with a post that may be read
   and work for 15 minutes.
10. **An older app never widens anything.** The writing endpoints of P3.11 take
    `reach`; without it a new post is `public`, as before, and an existing one
    keeps its reach. The reach of a published post is changed only by 8 and 9.
11. A post moves to `public` and back like between the other reaches, and the
    lists inside the club have the public posts too (part C; see the
    amendment).

## Writing and approving

12. **Leaders always write; members when `member_posts` is on.** The setting is
    the one of ADR 0077, and can now be turned on in a club without a public
    page (`PUT /groups/:groupId/posts/settings`). The public page's switches do
    not matter for the narrower reaches, nor does the `public_pages`
    entitlement.
13. **Young writers.** With the reach `group` a post appears at once, and the
    team's leaders are told that somebody under age has written one. With a
    wider reach an adult who may publish approves it, never the writer.
14. **Who approves outside the group.** Nobody, for an adult, unless the club
    wants it: `clubs.approve_inside_posts` (off). Then posts for the section or
    the club wait for a leader of the section or a publisher of the club.

## Names and pictures

15. **Names.** Inside the club a post may name people, as the chat does. A
    protected person is written about only for the group: with a wider reach a
    typed name makes the post wait for a publisher, and a mention shows nothing
    ("en spelare"). Names always go through the presenter.
16. **Pictures.** For the group: anybody may be in them. For the section and
    the club: never a protected person; everyone picked needs the picture
    consent *where the club asks for one*; opponents and spectators need a
    publisher's look; and the country's rule for pictures of children holds
    (Norway: not shown). The consent is `photo_publication` (_chosen here_): it
    asks for more than use inside the club, so it never shows somebody who has
    only said yes to less. A purpose of its own can be added later. The writer
    is told "Bilden kan inte visas som den är", never why. It is asked again at
    every reading (`app.post_pictures`), so a yes taken back takes the picture
    away at once.

## Reading

17. **No push.** The group's tab shows that there is something new since the
    person last looked (`post_follows.last_seen_at`). A person can choose to be
    told about new posts in a group (`notify`, off). The notice holds no title
    and no name.
18. **No comments and no reactions** (reactions may come later): conversations
    belong in the chat, which has the rules for children.
19. **Reports** work inside the club as on the public page: who sent it is not
    kept, a picture may be hidden until somebody has looked, and those who
    publish in the group *and* in the club are told, so that a report never
    ends with the person it is about.

## What is kept

20. Until deleted. Drafts and held pictures go after 30 days, as before. The
    club's months for children (ADR 0077) are for the public page: inside the
    club the names and pictures stay until somebody takes them away. "Här syns
    du" lists posts of every reach, also one the person cannot read, with the
    same right to be taken out. Export, erasure and merging cover them, and
    `post_follows`.

**Consequences.**
- A query on `public_posts` outside the desk sees less than the table holds:
  a new module cannot leak a team's post by forgetting a condition, but may
  wonder where a row is. The history and the retention role see everything.
- The lists read one page from each of the person's groups and sections, by
  index; their cost follows the number of groups the person is in, never the
  number of posts in the club.
- The table's name and the endpoints of P3.11 say "public" about things that
  are not. Renaming would break ADR 0029 and gain nothing.

**Alternatives considered.** A second table for posts inside the club (moving a
post outwards would copy it, with its pictures, answers and reports, and the
two copies would be corrected and removed separately). An audience of ADR 0049
on each post (four fixed choices are easier to understand and to check than a
list of groups, and "public" there has other rules). Only a condition in the
queries (one forgotten condition is a leak; the policy is the net below).

## Amendment: parts C and D (2026-12-28)

**Out to the public page.**

- `PUT /posts/:postId/reach` with `public` asks for the check of ADR 0077 for
  everyone: the consents to names and pictures are asked again, "Även andra"
  in a picture needs a new look, a protected person is never shown, and what
  somebody under age has written waits for an adult. A look at a picture that
  was made for fewer readers is forgotten. The post stays with its readers
  until then, and an approver says yes to the _wanted_ reach.
- What somebody under age (or of unknown age) wrote for a group, a section or
  the club is put out by nobody else (`post_young_writer`), neither published
  nor as a draft (_chosen here_): they wrote for people they know. Whoever wants
  it on the website writes for it from the start, and an adult reads it first.
- It needs the `public_pages` entitlement and that the team's page shows posts
  (`public_item_not_allowed`). `can.reaches` and `PostList.reaches` offer
  `public` only then; in the club's queue, which does not read each team's
  settings, a team's post does not offer it. The other reaches need neither.
- `published_at` stays the first publication (_chosen here_). The club's months
  for children are counted from it, so an old post that goes out may have lost
  its children's names and pictures already: the careful side.

**Back in.** The row stops being `public` in the transaction that narrows it,
and `club.public_site.changed` empties the public page's cache with it. Every
function of the public page asks for the reach, so the address, the pictures
and the search engines' list stop at once. The address (`slug`) is kept but
answers nobody, and is the same if the post goes out again (_chosen here_):
links that people have shared work again, and no other post can take them.

**Read inside.** A public post is read in the blog by those in the club, also
when the club's public page is off (migration 0174). Its pictures are those the
public page would show, by that rule (`app.public_post_pictures`), so that
nobody sees more inside than somebody said yes to. An archived group's are not
in the lists. The row-level policy is unchanged. Match reports are still
`public` only, and are in the blog as such. Whoever follows a group is told of
its public posts too.

**In the app.**

- Reading is cache first: the lists and the newest posts are fetched before
  they are opened. The server says at each visit whom a post is for; when it
  answers "not found" the app shows that instead of its copy, and forgets the
  copy. Pictures from the blog are kept in memory only.
- A post is written without a network as in P3.11 part C, with the reach
  chosen; the app begins with the group (_chosen here_). It sends no reach to a
  server without the feature `posts.reach`. A draft from an older app gets the
  choice when it is opened; one that was already on its way is for everyone, as
  its writer was told.
- Changing who reads a published post needs a network: it is about the text and
  the pictures the screen shows, whose revisions go with it.
- The club's own posts, the choice of who may write and the club's setting for
  approval are made on the web.
