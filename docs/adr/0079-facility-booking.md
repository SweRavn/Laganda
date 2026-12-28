# 0079 — Facility booking: places made of units, requests that are decided, slots that never overlap

**Status:** Accepted (2026-12-24, P3.15; parts A, the booking core, C,
activities that book their place, and D, places in somebody else's system,
built). The points
marked _chosen here_ were confirmed the same day. Builds on ADR
0034 (places and activities), ADR 0054 (programmes), ADR 0065 and ADR 0081
(invoices) and the integration plugins (ADR 0051, amendment of the same day).

**Context.** `locations` holds the club's places. Activities point at a
place, and overlaps are **shown** to those with `club.activities.read` and in
programme previews, never prevented. Nobody can ask for a time, nobody
decides, half a hall is a place of its own that the whole hall knows nothing
about, and an outside renter has nowhere to go but the phone. Many Swedish
clubs do not own a hall: the municipality does, in a system of its own.

**Decision.**

1. **A place becomes bookable by choice.** `locations` stays the one register
   of places. A place gets a `booking_places` row when the club turns booking
   on; every other place works as today, with warnings only.
2. **Units and spaces.** A bookable place is divided into **units** (at most
   24), the smallest pieces that can be let. A **space** is what people book:
   a name and the units it covers ("Hela hallen": 1–4, "Halva A": 1–2,
   "Bana 1": 1). Two spaces collide when they share a unit. This handles
   halves and courts that do not nest, which a tree does not.
3. **A request is decided, its slots are booked.** `booking_requests` says who
   wants what, for what, at what price, and is approved or declined as one.
   `bookings` holds one row per time. A weekly series is one request with
   many bookings. The approver sees colliding dates in a list and can
   approve the rest.
4. **Confirmed bookings never overlap, and the database says so.** Each
   confirmed booking writes its units to `booking_occupancies` with an
   exclusion constraint on unit and time (`btree_gist`). There is no "book
   anyway" (_chosen here_): sharing a hall is done by booking parts of it, and
   two teams training together are one activity with two groups. The warning
   policy of ADR 0054 stays for places without booking.
5. **An activity books its place.** Choosing a bookable place for an activity,
   a series or a programme creates the request in the same transaction. A
   place says who may book **directly** (confirmed at once if it is free) and
   whose requests are **decided**. **Saving an activity never fails because of
   a place:** if the space is taken the request waits, the leader sees what
   is in the way and the nearest free times, and the activity's place is
   shown as "inte bekräftad".
6. **Moving keeps what you have.** A changed time keeps the confirmed slot
   until the new one is confirmed. Cancelling or deleting the activity
   releases the slot at once.
7. **The activities module does not know about bookings.** It calls hooks
   registered at start (`ActivityHooks`, the pattern of the payment purposes'
   handlers), in its own transaction. The `bookings` module registers and
   writes only its own tables.
8. **Three kinds of renter:** a group of the club, a person in the club (for
   a birthday party), or an outside **customer** (ADR 0081). Blocked times
   (cleaning, maintenance) are bookings without a renter.
9. **Prices are rules, the request keeps the result.** A price per hour by
   space, renter kind and time of the week; the most specific rule wins. The
   sum is stored on the request and can be changed by the one who decides,
   until it is approved. **The club's own groups pay nothing between
   themselves** (_chosen here_); sharing hall costs between teams is a budget
   question (P3.10).
10. **Invoices are the fees module's.** Confirmed, priced and past bookings
    are listed "att fakturera"; someone with `club.fees.manage` issues them,
    per renter and month. A cancelled, invoiced booking gives a credit note.
11. **Who sees what.** Everyone who may see the club's places sees free and
    busy times and the group's name. A private renter or a customer is
    "Uthyrt" to all but those who decide or read bookings; what the time is for
    is hidden in the same way (decided 2026-12-25). No attendee ever appears
    (CLAUDE.md rule 4).
12. **A place in someone else's system** has the same spaces, requests and
    calendar. The difference is who decides: the owner's system, through its
    plugin. What that system says is busy is stored as busy, without names or
    texts. If it takes a time we had confirmed, ours becomes `displaced` and
    the leader is told; the owner's system is always right about its own
    hall.

**Consequences.**

- `btree_gist` is a new extension (trusted, ships with PostgreSQL), created in
  the migration as `pg_trgm` was. Check that a restore into the backup image
  works with it.
- Occupancies are derived rows: excluded from record history, rebuilt from
  bookings, and counted in the budget for series (units × dates; 24 × 60 is
  the worst case and one statement).
- Turning booking on for a place in use goes through a preview: future
  activities get bookings where they fit; collisions become waiting requests.
- Phase 4 tournaments take their fields and slots from spaces.

**Added when part A was built.**

- `btree_gist` is trusted, so `laganda_owner` creates it, as `pg_trgm`; the
  official PostgreSQL images hold it.
- **Every write that confirms a time locks the place's row first**, so the
  answer to a collision names what is in the way. The constraint is what
  guarantees it; an approval that still loses answers `409 space_taken`.
- `booking_occupancies` also stores the range's start and end as columns with
  a B-tree index: `&&` is not leakproof, so under row-level security the
  queries could not use the constraint's index and read the place's whole past.
- Spaces are archived, never deleted. The smallest pieces are the units, so
  three courts and two halves of one floor are six units.
- A place that is turned off keeps its bookings and takes no new requests.
- The setup's preview counts future activities at the place. They get their
  bookings when it is saved (part C).
- Someone who may decide is confirmed at once when they book, and may book
  outside the opening hours.

**Added when part C was built.**

- **The space is the activity's own choice** (`space_id` beside
  `location_id`, null: the whole place), what is booked is in `bookings`. An
  older app that sends no space asks for the whole place, and one that
  changes only the time keeps the space.
- **One request per group, space and outcome.** A series of thirty Tuesdays of
  which two are taken is one confirmed request and one that waits, so whoever
  decides sees only the two. Sessions added by the daily extension join what
  already waits. A programme makes one request per group and space.
- **An activity's request ignores the place's rules** (opening hours, how far
  ahead, how late): saving never fails, so it waits to be decided instead.
- **Waiting times expire one by one** for activities; a request someone made
  by hand still expires as a whole with its first time.
- **Turning booking on** gives the coming activities their bookings, the
  earliest first, whoever books directly: they were there before. What
  collides waits.
- **Members learn only confirmed or not**, on the activity's own page. What is
  in the way, and that a request waits, is for those who manage it.
- An activity longer than seven days is not booked; the place is agreed by
  hand.
- After a no or a cancelled time the activity stays, without its place; a
  changed time or place asks again.
- Without the feature, activities at the place behave as before booking.

**Added when part D was built.**

- **Chosen per place.** `booking_places.connection_id` says whose system
  decides, and each space is paired with one of the owner's
  (`booking_spaces.external_ref`; a space there is one space here). There is no
  `source` column: the connection says it. A space without a pair cannot be
  asked for.
- **Nobody in the club decides there,** not even those who decide otherwise,
  and nothing is booked at once. Members do not rent and times are not
  blocked at such a place: the owner's system is where that is done.
- **What the owner says is busy** is a booking with the status `external`,
  without a request. It is replaced and deleted freely. Their system may say
  twice that a floor is busy, which the exclusion constraint does not allow:
  the first has the unit, the next goes on where it ended, and the club's own
  confirmed times come before both.
- **Only what the owner's system has said yes to can be displaced.** What was
  booked before the place was connected is unknown there: it stays, is
  counted on the place's settings page, and is for people to agree about.
  A booking that the owner's system has forgotten stays as well, but whoever
  asked for it is told once to check with the owner, and the request says so:
  otherwise a team may come to a hall that somebody else has.
- **Never two at once, whoever says so.** If the owner confirms a time while
  the club already has another there, the new one is declined here and
  cancelled there.
- **An activity that moves** keeps its earlier time until the owner has said yes to
  the new one, as elsewhere; the earlier one is then cancelled there.
- **A late yes counts,** also after a no, as long as the time is to come and
  the activity has not arranged something else.
- **Turned back to the club,** the owner's coming busy times go and the club's
  own bookings stay.

**Alternatives considered.**

- *A tree of places (hall → half → court):* two halves and three courts of the
  same floor do not form a tree.
- *Overlap checked in code only:* two simultaneous approvals both pass.
- *Refusing to save the activity:* a coach in a hurry would write the place
  as text, and the club would know less than before.
- *Booking as a kind of activity:* an outside renter has no group, and the
  calendar would show who rents.
