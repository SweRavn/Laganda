# 0099 — Open costs: the operator writes them, a buffer decides when clubs pay

**Status:** Accepted 2026-12-28 (direction; the points under "Open" remain)

**Context.** The manifesto says that everybody can see what the service costs
and how the cost is shared. The direction was decided on 2026-12-24 (roadmap,
D.1): shared by active members, free for the smallest clubs, a cap for the
largest, the maintainer's own time as a line of its own, a buffer that anyone
can see. The amounts were left open, and they cannot be known before the
service runs. On 2026-12-28 the maintainer decided that no amounts are set in
advance: the operator writes in the console what running the service has cost,
from the start. The company that runs the service pays in a buffer of twelve
months. Invoicing is off at launch and is turned on by the operator when the
margin comes near six months. Six months is the limit because it gives clubs
time to move if the service should ever stop.

**Decision.**

1. **An account of the service in the console.** Three kinds of entry: what is
   paid in (the company's contribution, or a gift), what running costs, and what clubs
   have paid (read from the invoices, never typed twice). Each has a month, a
   kind and an amount. Costs repeat by themselves until they are changed, as
   *expected*, and are confirmed or corrected when the bill has come.
2. **Closed kinds of cost,** the same on the public page: servers, storage and
   backups, messages, maps, film, domains, fees and insurance, work, other.
   Never a supplier's name: neither in the code nor on the public page. The
   operator may note a name for themselves; it is not published.
3. **Work is a line of its own** and each entry says whether it was paid or
   given. Work that is given is shown but takes nothing from the buffer: the
   page then says what the service would cost if the work were paid.
4. **The margin** is the balance divided by what a month costs now (the mean
   of the last three confirmed months, or the expected month until there are
   three). It is shown in months. No money is held by Laganda: the figures
   describe the company's account, and the operator compares them with it.
5. **Warnings before the limit, not at it.** Clubs need notice before a first
   invoice, and paying takes time. The operator is told at nine months and
   again at seven, with the month when six is reached at the present rate.
   Both limits are settings.
6. **Invoicing never starts by itself.** The operator starts it with a second
   factor, on a date at least the notice period ahead (three months unless the
   terms say otherwise). Before that the console shows what each size of club would
   pay and what it would bring in, and the message that club managers will
   get. It can be called off until the first invoice has been made.
   `BILLING_ENABLED` still says whether the installation can invoice at all;
   the start date says when it does. Until it, every club has everything.
7. **What a club pays** is worked out by one function from settings in the
   console: free up to a number of active members, an amount per member above
   it, a cap. The invoice shows the figures it was worked out from. A changed
   price holds from the next period, after the same notice.
8. **A surplus** above the upper limit of the buffer lowers the price; the
   console proposes the new one, the operator decides.
9. **A public page** shows month by month what was paid in, what it cost, what
   clubs paid and the margin. The operator publishes a month when it is right;
   a correction afterwards is shown as one. The page is only there where the
   operator has turned it on.
10. **Nobody's name.** The page and the account hold no person, and no club: what
    clubs paid is a sum, shown when at least five clubs are in it.

**Costs and the manifesto.** Two small tables and one cached public page:
no measurable cost to run. It makes the service more transparent, and a club
can judge for itself how long it is safe.

**Consequences.** The buffer is an aim and is described as one. Money in the
company's account belongs to the company, also if it goes bankrupt, so the
page never calls the six months a guarantee. The terms say what is promised
if the service stops: how long in advance clubs are told, and that they can
take their data with them.

**Open.** The size where a club begins to pay, the amount and the cap (set in
the console when the costs are known). The notice period and the wording about
the buffer, which a lawyer reads with the terms. The upper limit of the buffer:
twelve months, as at the start, until decided otherwise.
