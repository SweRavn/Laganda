# S.5 — Laganda as a registered trademark

**Phase:** Security  **Depends on:** P3.21 (the name), P3.32 (the mark)

## Context
Read first: ADR 0071 (the name; decision 8 leaves the registration to the
maintainer), `docs/graphic-profile.md` (the mark), `docs/licensing.md`.

The code is free for all under the AGPL, but the licence gives no right to the
name. Without a registration, anybody can register the name and stop us from
using it, or offer something else as Laganda. The registration protects the
clubs: what is called Laganda is Laganda.

## Goal
The name and the mark are cleared against earlier rights and registered in
Sweden, the EU and Norway, and it is written down what others may do with them.

## Who does what
The maintainer applies, signs and pays. A trademark lawyer clears the name
and reads the application. The agent prepares texts, pictures and lists.
What the search finds and how we judge our chances is kept out of this
public repository: it goes in the maintainer's private notes.

## Parts
### A. Clearance, before anything is filed or launched
1. Search the registers for the same and similar names and marks:
   [PRV](https://www.prv.se/sv/varumarke/), the EU's
   [EUIPO](https://euipo.europa.eu/), Norway's
   [Patentstyret](https://www.patentstyret.no/) and WIPO; also company names,
   domains and the app stores.
2. The lawyer judges the risk of confusion and whether the name can be
   registered as a word, as a figure (name and mark together) or both.
3. **Stop** if an earlier right is in the way: the maintainer decides before
   the app is published, since its identifiers cannot change afterwards.

### B. The application in Sweden
1. What is applied for: the word, and the mark with the name, as the lawyer
   advises. The mark in black and white or lilac: the lawyer's choice.
2. For what: a list of goods and services from the offices' ready-made terms.
   Start from class 9 (apps and programs) and 42 (software as a service), and
   ask about 35 (administration for clubs), 38 (messages) and 41 (sport and
   education). Each class costs, so only what Laganda does or soon will do.
3. After the registration is published others can oppose it, in Sweden for
   three months.

### C. The EU and Norway
1. An EU trademark covers every member state with one application. Norway is
   not in the EU and needs its own, at Patentstyret or through WIPO (Madrid).
2. File within six months of the Swedish application and claim its date
   (priority). The lawyer confirms the time limit.
3. Ask first about the EUIPO's SME Fund, which pays back part of the fees: it
   must be granted **before** filing, and it is not certain who may apply.

### D. What others may do with the name (agent)
1. `TRADEMARK.md`, linked from the README and `docs/licensing.md`: running an
   unmodified Laganda may be called Laganda; a modified version that is offered
   to others uses its own name (`PRODUCT_NAME`, ADR 0071) and may say that it
   is based on Laganda; clubs may write that they use it. Nothing in it limits
   the rights of the AGPL. The lawyer reads it.
2. "Laganda" is written with ® only where it is registered, and never before.
3. An entry in the operator's calendar for renewal every ten years, and for
   the time within which a registered mark must be in use.

## Decisions for the maintainer
1. **Who owns the trademark?** *Decided 2026-12-28:* the maintainer's company,
   which is the applicant in every country. It can be transferred later, for a
   fee, if D.5 (how the project is governed) leads there.
2. **When?** *Recommended:* part A now, part B before the app is published in
   the stores, part C within the priority period.
3. **Which classes?** After part A.

## Cost
Official fees, found on 2026-12-28 in the sources below; check them when
applying. The lawyer's time comes on top.

| Where | First class | Two classes | Source |
|---|---|---|---|
| Sweden, online | SEK 2,700 | SEK 3,700 | [PRV](https://www.prv.se/sv/varumarke/forbered-dig-infor-varumarkesansokan/avgifter-for-varumarke/) |
| The EU, online | EUR 850 | EUR 900 | EUIPO, through secondary sources; each class after the second EUR 150 |
| Norway | NOK 3,800 | NOK 4,800 | [Patentstyret](https://www.patentstyret.no/en/articles/guide-trademark-protection) |

A running cost, shown among Laganda's open costs (D.1): the renewals.

## Acceptance criteria
- [ ] The registers are searched and a lawyer has judged the result, before the
      app is in the stores
- [x] The owner of the trademark is decided (the maintainer's company)
- [ ] Applications filed in Sweden, the EU and Norway, with priority
- [ ] `TRADEMARK.md` says what others may do, and does not limit the AGPL
- [ ] Renewals and deadlines are in the operator's calendar
- [ ] No ® before registration

## Out of scope
- Countries outside Europe.
- Registering the design of the mark or the look of the app.
