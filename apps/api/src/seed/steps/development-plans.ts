// SPDX-License-Identifier: AGPL-3.0-only
// Demo development plan (P3.41 part A, ADR 0103; docs/seed-data.md), through
// the service: SVK and F2017 use plans, with a written reason. Sara, who
// manages the team, offered Elsa (9) one; Anna said yes after asking her.
// There is an agreed goal, a proposed one, a follow-up by each, and a question
// with an answer in the conversation. The next follow-up is in two weeks, and
// the club has written two templates (part C). Erik has offered Maja one that
// nobody has answered. Seen only with FEATURE_DEVELOPMENT_PLANS=true.

import type { ActorContext } from "@laganda/db";
import { DEVELOPMENT_PLAN_TEXT_VERSION } from "@laganda/shared";

import type {
  DevelopmentPlanResource,
  DevelopmentRights,
  GroupResource,
} from "../../modules/authorization/index.ts";
import type { DemoStep } from "../environment.ts";

const DAY = 86_400_000;
/** The club's own headings and questions: about what one does and wants. */
const TEMPLATES = [
  [
    "Samtal under säsongen",
    ["Vad har gått bra?", "Vad vill du öva mer på?", "Hur hjälper vi dig?"],
  ],
  ["Kort avstämning", ["Vad har du övat på?", "Vad blir nästa steg?"]],
] as const;

export const developmentPlansDemoStep: DemoStep = {
  name: "development-plans",
  async run(env, _data, core) {
    const { developmentPlans: plans, developmentConversation: talk, encryption } = env.services;
    if (!encryption.available) {
      env.log?.("development-plans: skipped (no ENCRYPTION_MASTER_KEYS)");
      return;
    }
    const id = (key: string) => {
      const value = core.ids.get(key);
      if (!value) throw new Error(`no id for ${key}`);
      return value;
    };
    const as = (person: string): ActorContext => ({
      actorKind: "person",
      personId: id(person),
      requestId: "seed:demo",
    });
    const clubId = id("svk");
    const [groupId, personId] = [id("svk-f2017"), id("elsa")];
    const atClub = (person: string) => ({ ...as(person), clubId });
    await plans.updateClubSettings(atClub("anna"), {
      plansOn: true,
      withoutAssessment: { reason: "Styrelsen provar planerna i ett lag i vår." },
    });
    const team: GroupResource = {
      kind: "group",
      clubId,
      groupId,
      ancestorIds: [],
      archived: false,
      ownersCanAppointCoOwners: false,
    };
    await plans.updateTeamSettings(atClub("sara"), team, true);
    await plans.offer(atClub("sara"), groupId, personId);
    const planId = await plans.start(as("anna"), {
      personId,
      clubId,
      groupId,
      textVersion: DEVELOPMENT_PLAN_TEXT_VERSION,
      childAsked: true,
    });
    const plan: DevelopmentPlanResource = {
      kind: "development_plan",
      planId,
      clubId,
      personId,
      age: 9,
      guardianIds: [id("anna")],
      ended: false,
      closed: false,
      yes: { person: false, guardian: true },
      chatId: null,
      teams: [{ groupId, chosenAt: new Date(0).toISOString(), on: true, participates: true }],
    };
    const own: DevelopmentRights = {
      needsBirthDate: false,
      ...{ leads: [], consent: true, decide: true, teams: true, propose: true },
      ...{ writes: "guardian" as const, as: "guardian" as const, end: true, download: true },
      ...{ conversationClosed: null, converse: "guardian" as const, readsFrom: null },
    };
    const leads: DevelopmentRights = {
      needsBirthDate: false,
      ...{ leads: [groupId], consent: false, decide: false, teams: false, propose: true },
      ...{ writes: "leader" as const, as: "leader" as const, end: false, download: false },
      ...{ conversationClosed: null, converse: "leader" as const, readsFrom: null },
    };
    const [anna, sara] = [
      { plan, rights: own },
      { plan, rights: leads },
    ];
    const goalId = await plans.writeGoal(atClub("anna"), anna, {
      text: "Slå passningar med fingrarna så att bollen går högt",
      practice: "Tio passningar mot väggen, två gånger i veckan.",
    });
    await plans.writeGoal(atClub("sara"), sara, {
      text: "Ropa ”min” när bollen är din",
      practice: "Vi övar det i spelet på slutet av varje träning.",
    });
    await plans.writeFollowup(atClub("sara"), sara, {
      text: "Du går in under bollen nu och tar den med fingrarna. Prova att böja benen lite mer.",
      goalId,
    });
    await plans.writeFollowup(atClub("anna"), anna, {
      text: "Elsa säger att väggen är roligast när vi räknar högt tillsammans.",
      goalId,
    });
    await talk.write(atClub("anna"), anna, {
      text: "Elsa undrar om hon får prova att stå framme vid nätet på lördag?",
      goalId: null,
    });
    await talk.write(atClub("sara"), sara, {
      text: "Ja! Vi börjar med det efter uppvärmningen, och övar passningen där.",
      goalId,
    });
    await plans.putNextFollowup(atClub("sara"), sara, {
      day: new Date(env.clock.now.getTime() + 14 * DAY).toISOString().slice(0, 10),
    });
    for (const [name, questions] of TEMPLATES) {
      await plans.createTemplate(atClub("anna"), { name, questions: [...questions] });
    }
    await plans.offer(atClub("erik"), groupId, id("maja"));
  },
};
