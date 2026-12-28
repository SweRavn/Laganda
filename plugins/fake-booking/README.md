# Fake booking system — `dev.laganda.fake-booking`

A booking system of somebody else's that does not exist (P3.15 part D,
[ADR 0051](../../docs/adr/0051-reporting-plugins.md) and
[ADR 0079](../../docs/adr/0079-facility-booking.md)): it proves the
contract's `booking-system` capability. The API bundles it only outside
production (`apps/api/src/plugins.ts`).

- `src/index.ts` is the plugin. It logs in with the club's key, keeps the
  token in `ctx.secretState`, and calls the system over HTTP as a plugin for a
  real one would.
- `src/system.ts` is the system: a hall with two courts, in memory. Tests
  serve it over HTTPS and make it slow, refusing (401), rate limiting (429),
  failing (500), losing answers and changing its mind.
- In development the API answers for the hosts under `.fake-booking.example`
  (a name reserved for examples, so nothing is ever sent out): any key works,
  the school has the first court on weekdays, and a request is answered after
  a minute: yes if the time is free there, otherwise no. It forgets
  everything when the API restarts; the club's own bookings stay.
