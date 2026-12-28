---
id: manage-bookings
title: How to manage the club's bookings
summary: Make a place bookable, answer requests and block times.
guides: administrator 50
permissions: club.bookings.decide, club.facilities.manage
screens: /clubs/[clubId]/facilities/requests, /clubs/[clubId]/facilities/[locationId]/settings, /booking-requests/[requestId]
keywords: hall, pitch, caretaker, approve, decline, block, opening hours, renting out
related: book-facility
updated: 2026-12-28
---

The club chooses which places can be booked. All other places work as before.

## Make a place bookable {#setup}

You need the permission “Manage bookable places”.

1. Open “Administration” and then “Places”. Choose “Booking of the place” at the place.
2. Can the place be divided? Fill in “Number of parts” and choose “Change the number”. Count the smallest pieces that someone can book.
3. Give each space a name and tick the parts it is made of. Under “How the spaces collide” you see what cannot be booked at the same time.
4. Fill in “Opening hours” and “Days that differ”.
5. Go through “Rules” and choose “Save”.

Does it say “Nothing is saved yet”? Then the change affects something already planned or booked. Read what it is, and choose “Save anyway” if that is what you want. Coming activities at the place are then booked. If two of them collide, one waits for an answer.

If you untick “The place can be booked”, no new requests come in. What is already booked still stands.

## Who may book at once? {#direct}

To begin with, someone answers every request. Tick “The club’s groups book at once when the space is free” and the days it is for, and you need not answer those. Without any day, nothing is booked at once.

Do you want to rent out to members? Tick “Adult members may ask to rent for themselves”. Those requests always wait for an answer. There are no prices or invoices here yet, so agree on the payment in another way.

## Answer a request {#requests}

You need the permission “Decide on bookings”. You get a message when someone asks for a time.

1. Open “Calendar”, the tab “Facilities” and then “Requests”.
2. Open the request. Each time shows whether something is in the way.
3. Choose “Approve” or “Approve every time”. If some times are taken, you can approve only the free ones. The rest are then declined.
4. Do you want to say no? Write why and choose “Decline”.

Whoever asked for the time gets your answer. In the app, open the club, “Facilities” and “Requests”. There you approve what does not collide by swiping right.

> The same space can never be booked by two at once, not even by you. Cancel one of the times, or ask someone to choose another space.

Answer before the time starts. Otherwise the request expires.

## Block a time {#block}

Is it time for cleaning? Fill in the time under “Book a time”, choose “Nobody: block the time” and then “Block the time”.

## Somebody else owns the place {#owner}

The municipality or somebody else may have a booking system of their own for the place. If there is an add-on for the system, connect it first under [“Add-ons”](help:club-settings#add-ons). Then choose the system on the place's page, under “Who decides about the bookings?”, and what each space is called there.

The calendar shows when the owner says that the place is taken, but not who has it. The groups ask for times as usual, and the owner answers. You cannot approve, block or rent out times there yourselves.

If the owner takes back a time, whoever asked for it gets a notification. The activity stays without a place.

## Activities without a booked time {#unbooked}

An activity books its place when it is saved. If the group gets a no, or someone cancels the time, the activity stays without a place. You then see it under “Activities without a booking”, below the calendar. Ask the group to choose another time or space.
