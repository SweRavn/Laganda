// SPDX-License-Identifier: AGPL-3.0-only
// Demo questions about personal data (P3.31, ADR 0091; docs/seed-data.md):
// Mikael is SVK's data protection contact. Johan asked three weeks ago what
// the club knows about him and has his answer; Erik asked four days ago for
// something about Maja to be corrected, which waits and is not opened yet.
// SVK has assessed its public page: Anna wrote, Mikael advised it with
// changes and Anna decided for it. Naming children there waits for his
// advice (the public-pages step turns it on with a reason). One personal data
// breach from last month is closed: a list to the wrong address.
// Before the notifications step: the events are history, not news.

import type { TenantContext } from "@laganda/db";

import type { DemoStep } from "../environment.ts";

export const privacyCasesDemoStep: DemoStep = {
  name: "privacy-cases",
  async run(env, _data, core) {
    const s = env.services;
    const id = (key: string) => {
      const value = core.ids.get(key);
      if (!value) throw new Error(`no id for ${key}`);
      return value;
    };
    const as = (person: string, at: Parameters<typeof env.clock.at>[0]): TenantContext => ({
      actorKind: "person",
      personId: id(person),
      clubId: id("svk"),
      requestId: "seed",
      seedTime: env.clock.at(at),
    });
    await s.privacyAssessments.write(as("anna", "-60d"), "public_page", {
      purpose:
        "Nya medlemmar ska hitta oss, och familjer ska kunna följa lagen. Vi visar det som annars står på anslagstavlan.",
      audience: "Alla på internet, även sökmotorer.",
      risks:
        "Uppgifter kan kopieras och ligga kvar. Den som har skyddade uppgifter får aldrig synas.",
      measures: "Bara den som har sagt ja syns med namn. Sidan gås igenom varje säsong.",
    });
    const { items } = await s.privacyAssessments.page(as("anna", "-60d"), "public_page", {
      limit: 1,
    });
    const writtenAt = items[0]!.writtenAt!.toISOString();
    await s.privacyAssessments.advise(as("mikael", "-58d"), "public_page", {
      advice: "with_changes",
      text: "Bra, men skriv in vem i kansliet som tar bort uppgifter när någon ångrar sig.",
      writtenAt,
    });
    await s.privacyAssessments.decide(as("anna", "-55d"), "public_page", {
      decision: "on",
      reason: "Kansliet tar bort uppgifter samma dag som någon ångrar sig.",
      writtenAt,
    });
    await s.privacyAssessments.write(as("anna", "-2d"), "public_squads_children", {
      purpose: "Barnen är stolta över sitt lag, och släktingar vill följa dem.",
      audience: "Alla på internet.",
      risks: "Barns namn och lag kan användas för att hitta dem. En vårdnadshavare kan ångra sig.",
      measures: "Bara barn vars vårdnadshavare har sagt ja, aldrig tider och platser samtidigt.",
    });
    await env.admin(`
      UPDATE public.privacy_assessments SET written_at = written_at - interval '60 days',
        advised_at = advised_at - interval '58 days', decided_at = decided_at - interval '55 days'
        WHERE club_id = '${id("svk")}' AND state = 'decided';
      UPDATE public.privacy_assessments SET written_at = written_at - interval '2 days'
        WHERE club_id = '${id("svk")}' AND state = 'waiting';`);

    // Sealed with the field-encryption key: without one there is nothing to seal.
    if (!s.encryption.available) {
      env.log?.("privacy-cases: questions and breaches skipped (no ENCRYPTION_MASTER_KEYS)");
      return;
    }
    const breach = await s.privacyBreaches.record(as("mikael", "-40d"), {
      what: "En närvarolista för ett lag skickades till fel e-postadress.",
      knownAt: new Date().toISOString(),
    });
    await s.privacyBreaches.update(as("mikael", "-40d"), breach, {
      dataKinds: ["names_contact", "children"],
      peopleCount: 14,
      consequences: "Mottagaren kan se barnens namn och vilka dagar de tränade.",
      measures: "Mottagaren har raderat mejlet och bekräftat det. Listor delas nu bara i appen.",
      risk: "risk",
    });
    await s.privacyBreaches.tell(as("mikael", "-39d"), breach, {
      who: "authority",
      status: "told",
    });
    await s.privacyBreaches.tell(as("mikael", "-39d"), breach, {
      who: "people",
      status: "not_needed",
      reason: "Risken är låg: en känd mottagare som har raderat listan. Familjerna fick ändå veta.",
    });
    await s.privacyBreaches.close(as("mikael", "-38d"), breach);
    await env.admin(`
      UPDATE public.privacy_breaches SET known_at = known_at - interval '40 days',
        due_at = due_at - interval '40 days', authority_told_at = authority_told_at - interval '39 days',
        closed_at = closed_at - interval '38 days', created_at = created_at - interval '40 days'
        WHERE id = '${breach}';`);

    const answered = await s.privacyCases.ask(as("johan", "-21d"), id("johan"), {
      kind: "access",
      text: "Vilka uppgifter har föreningen om mig, och vem kan se mitt telefonnummer?",
    });
    await s.privacyCases.open(as("mikael", "-20d"), answered.id);
    await s.privacyCases.answer(as("mikael", "-20d"), answered.id, {
      text: "Hej! Vi har ditt namn, din födelsedag, dina kontaktuppgifter, dina grupper och din närvaro. Telefonnumret ser ledarna i dina grupper och de medlemsansvariga. Du kan ladda ner allt under Integritet och skydd.",
    });
    const waiting = await s.privacyCases.ask(as("erik", "-4d"), id("maja"), {
      kind: "correction",
      subjectPersonId: id("maja"),
      text: "Majas födelsedag är fel i registret. Kan ni rätta den?",
    });
    // The rows' own times, as if the days had passed.
    await env.admin(`
      UPDATE public.privacy_cases SET asked_at = asked_at - interval '21 days',
        due_at = due_at - interval '21 days', answered_at = now() - interval '20 days',
        created_at = created_at - interval '21 days' WHERE id = '${answered.id}';
      UPDATE public.privacy_case_messages SET created_at = created_at - interval '20 days'
        WHERE case_id = '${answered.id}' AND from_club;
      UPDATE public.privacy_case_messages SET created_at = created_at - interval '21 days'
        WHERE case_id = '${answered.id}' AND NOT from_club;
      UPDATE public.privacy_cases SET asked_at = asked_at - interval '4 days',
        due_at = due_at - interval '4 days', created_at = created_at - interval '4 days'
        WHERE id = '${waiting.id}';
      UPDATE public.privacy_case_messages SET created_at = created_at - interval '4 days'
        WHERE case_id = '${waiting.id}';`);
  },
};
