// SPDX-License-Identifier: AGPL-3.0-only
import { budgetCategories } from "../budgets.ts";
import { cashDeskCategories } from "../cash-desks.ts";
import {
  addDays,
  type CountryPack,
  easterSunday,
  firstWeekdayFrom,
  isoDate,
  personalIdFormat,
} from "../types.ts";
import { SE_ACCOUNTING } from "./accounting.ts";
import { normalizeOrganisationsnummer } from "./organisationsnummer.ts";
import { parsePersonnummer } from "./personnummer.ts";

export const SE: CountryPack = {
  code: "SE",
  accounting: SE_ACCOUNTING,
  payouts: {
    accountKinds: ["se_account", "bankgiro", "plusgiro", "iban"],
    fileFormats: ["pain.001.001.03"],
    remittanceMaxLength: 140,
  },
  cashDesks: {
    categories: cashDeskCategories({ cups: "4140", material: "5420", referees: "4120" }),
    exemptVatCode: "se.exempt",
  },
  budgets: {
    // RF's model statutes: the annual meeting adopts the budget.
    adoptingBody: "annual_meeting",
    categories: budgetCategories({
      "income.membership": ["3010"],
      "income.training": ["3020"],
      "income.events": ["3030", "3040"],
      "income.cash_desks": ["3050", "3055"],
      "income.grants": ["3980", "3981", "3982", "3985"],
      "income.sponsors": ["3210", "3220", "3987"],
      "income.buyouts": ["3060"],
      "income.other": ["3110", "3120", "3130", "3510", "3960", "3990", "8310"],
      "cost.events": ["4110", "4120", "4140", "4160", "4170"],
      "cost.cash_desks": ["4180"],
      "cost.rent": ["5010", "5020", "5060", "5070"],
      "cost.material": ["4010", "4020", "5410", "5420", "5430", "5460"],
      "cost.claims": ["4150", "5800", "7331"],
      "cost.other": [
        ...["4130", "5910", "6110", "6210", "6230", "6250", "6310", "6420", "6570", "6590"],
        ...["6981", "6990", "7010", "7510", "7610", "7690", "7832", "7960", "8410"],
      ],
    }),
  },
  invoicing: {
    reference: { kind: "ocr" },
    accountKinds: ["bankgiro", "plusgiro", "iban"],
    defaultDueDays: 30,
    reminderSteps: [{ daysAfterDue: 10 }, { daysAfterDue: 25 }],
    // Lagen (1981:739) om ersättning för inkassokostnader m.m.: 60 kr, once, if agreed in advance.
    maxReminderFeeMinor: 6000,
    exemptVatCode: "se.exempt",
    reminderFeeSource: "Lagen (1981:739) om ersättning för inkassokostnader m.m.",
  },
  // GDPR consent age in Sweden is 13 (Lag 2018:218, 2 kap. 4 §).
  // Publication: RF recommends a guardian's consent for pictures of children
  // under 16 (rf.se, "Barns personuppgifter" and "Riktlinjer för bildhantering
  // inom idrottsrörelsen", read 2026-12-24).
  ageRules: {
    consentAge: 13,
    ownAccountMinAge: 13,
    adultAge: 18,
    childSelfBookingAge: 13,
    publicationAge: 16,
  },
  dataProtection: {
    authority: {
      name: "Integritetsskyddsmyndigheten (IMY)",
      url: "https://www.imy.se",
      address: "Box 8114, 104 20 Stockholm",
    },
    answerMonths: 1,
    extensionMonths: 2,
    breach: {
      hours: 72,
      documents: {
        locale: "sv-SE",
        authority: {
          title: "Anmälan av personuppgiftsincident",
          intro: "Till {authority}, {address}",
          labels: {
            club: "Personuppgiftsansvarig",
            organizationNumber: "Organisationsnummer",
            contact: "Kontakt i föreningen",
            reference: "Föreningens referens",
            happenedAt: "När det hände",
            knownAt: "När föreningen fick veta det",
            what: "Vad som har hänt",
            dataKinds: "Vilka slags uppgifter det gäller",
            peopleCount: "Ungefär hur många personer det gäller",
            consequences: "Vad det kan leda till för dem",
            measures: "Vad föreningen har gjort och ska göra",
            risk: "Föreningens bedömning av risken",
            people: "Information till dem som drabbats",
            late: "Varför anmälan kommer efter 72 timmar",
          },
          peopleTold: "De som drabbats informerades {date}.",
          peopleNotTold: "De som drabbats har inte informerats.",
          peopleUndecided: "Föreningen har inte beslutat om information än.",
          risks: {
            unknown: "Inte bedömd än",
            none: "Det är osannolikt att någon drabbas",
            risk: "Det finns en risk för dem som drabbats",
            high: "Det finns en hög risk för dem som drabbats",
          },
        },
        people: {
          title: "Viktigt om dina personuppgifter",
          intro: "Vi i {club} skriver till dig för att dina personuppgifter kan ha hamnat fel.",
          what: "Vad som har hänt",
          consequences: "Vad det kan betyda för dig",
          measures: "Vad vi har gjort",
          you: "Vad du själv kan göra",
          youText:
            "Var försiktig med oväntade samtal, sms och mejl. Lämna aldrig ut lösenord eller koder. Byt lösenord om du använder samma på flera ställen.",
          contact: "Har du frågor?",
          contactText: "Kontakta oss: {contact}.",
          complain: "Du kan också klaga hos {authority}: {url}",
        },
        missing: "(inte ifyllt än)",
        dataKinds: {
          names_contact: "Namn och kontaktuppgifter",
          identity_numbers: "Personnummer",
          health: "Hälsouppgifter och allergier",
          children: "Uppgifter om barn",
          protected_identity: "Uppgifter om någon med skyddad identitet",
          finance: "Betalningar och kontonummer",
          login: "Inloggningsuppgifter",
          pictures: "Bilder eller filmer",
          messages: "Meddelanden",
          other: "Annat",
        },
      },
    },
  },
  childPictures: "standing_consent",
  // RF's guidelines are about streaming; a film only the team sees is not
  // named in them (docs/dpia-video.md, section 3).
  film: {
    learningAge: 13,
    advice: {
      sv: "Riksidrottsförbundet avråder i allmänhet från att strömma idrott för barn under 13 år, och vill att barnens egen syn hörs när de är äldre. Råden handlar om film som andra ser. En film som bara laget ser är något annat, men barnen är lika unga.",
      en: "The Swedish Sports Confederation advises against streaming sport for children under 13 in general, and wants older children’s own view to be heard. The advice is about film that others see. A film only the team sees is something else, but the children are just as young.",
      nb: "Det svenske idrettsforbundet fraråder i alminnelighet å strømme idrett for barn under 13 år, og vil at eldre barns eget syn blir hørt. Rådene gjelder film som andre ser. En film bare laget ser er noe annet, men barna er like unge.",
    },
    source: {
      name: "Riksidrottsförbundet",
      title: "Riktlinjer vid streaming av barn- och ungdomsidrott",
      date: "2025-09-02",
    },
  },
  // February and August: the spring and autumn seasons start (P2.11).
  sizeCheck: { months: [2, 8], untilAge: 20 },
  normalizeOrganizationNumber: normalizeOrganisationsnummer,
  // Former members (P1.8a): at least six months, so a member who left can
  // still be found for the annual report and grant reports of the year.
  retentionLimits: { former_member_retention_months: { min: 6 } },
  personalIdFormat: personalIdFormat(parsePersonnummer),
  localeDefaults: { locale: "sv-SE", timeZone: "Europe/Stockholm", currency: "SEK" },
  // Allmänna helgdagar (lag 1989:253) and the eves that are de facto days off
  // (midsommarafton, julafton, nyårsafton).
  publicHolidays(year) {
    const easter = easterSunday(year);
    const midsummer = firstWeekdayFrom(year, 6, 20, 6);
    return [
      isoDate(year, 1, 1),
      isoDate(year, 1, 6),
      addDays(easter, -2),
      addDays(easter, 0),
      addDays(easter, 1),
      isoDate(year, 5, 1),
      addDays(easter, 39),
      addDays(easter, 49),
      isoDate(year, 6, 6),
      addDays(new Date(`${midsummer}T00:00:00Z`), -1),
      midsummer,
      firstWeekdayFrom(year, 10, 31, 6),
      isoDate(year, 12, 24),
      isoDate(year, 12, 25),
      isoDate(year, 12, 26),
      isoDate(year, 12, 31),
    ].sort();
  },
  // Skatteverket, inkomstår 2026: egen bil 25 kronor per mil (unchanged since 2023).
  mileageRate: { amountMinor: 2500, per: "mil", year: 2026 },
  // No adult alone with a child (ADR 0047; RF's "Trygg idrott"): no duty
  // may mean being alone with children.
  dutyRules: { aloneWithChildren: "forbidden" },
  // The watch catalogue (P3.19): Riksidrottsförbundet publishes no feed;
  // its news archive is read by the reviewed plugin se.rf.news.
  watchSources: [
    {
      key: "se.rf",
      kind: "plugin",
      name: {
        sv: "Riksidrottsförbundet",
        en: "Swedish Sports Confederation (RF)",
        nb: "Riksidrottsförbundet (Sverige)",
      },
      plugin: { key: "se.rf.news", source: "nyhetsarkiv" },
    },
  ],
  agendaTemplates: [
    {
      // Riksidrottsförbundets normalstadgar för idrottsföreningar (årsmöte).
      key: "se.annual_meeting",
      meetingKind: "annual_meeting",
      name: "Årsmöte",
      items: [
        { title: "Mötets öppnande" },
        { title: "Fastställande av röstlängd för mötet" },
        { title: "Val av ordförande och sekreterare för mötet" },
        { title: "Val av protokolljusterare och rösträknare" },
        { title: "Fråga om mötet har utlysts på rätt sätt" },
        { title: "Fastställande av föredragningslista" },
        {
          title: "Styrelsens verksamhetsberättelse och årsredovisning",
          key: "annual_report",
        },
        { title: "Revisorernas berättelse" },
        { title: "Fråga om ansvarsfrihet för styrelsen" },
        { title: "Fastställande av medlemsavgifter" },
        { title: "Fastställande av verksamhetsplan och budget", key: "budget" },
        { title: "Behandling av styrelsens förslag och motioner" },
        { title: "Val av föreningens ordförande" },
        { title: "Val av övriga ledamöter i styrelsen" },
        { title: "Val av revisorer" },
        { title: "Val av valberedning" },
        { title: "Övriga frågor" },
        { title: "Mötets avslutande" },
      ],
    },
    {
      key: "se.board_meeting",
      meetingKind: "board_meeting",
      name: "Styrelsemöte",
      items: [
        { title: "Mötets öppnande" },
        { title: "Val av justerare" },
        { title: "Godkännande av dagordningen" },
        { title: "Föregående protokoll" },
        { title: "Ekonomi" },
        { title: "Rapporter" },
        { title: "Beslutsärenden" },
        { title: "Övriga frågor" },
        { title: "Nästa möte" },
        { title: "Mötets avslutande" },
      ],
    },
  ],
  memberImport: {
    dateOrder: "dmy",
    sources: [
      {
        // The member export of IdrottOnline (Riksidrottsförbundet).
        name: "idrottonline",
        marker: "idrottsid",
        headers: {
          "födelsedat./personnr.": "personalIdentityNumber",
          "födelsedatum/personnummer": "personalIdentityNumber",
          "telefon mobil": "phone",
          mobiltelefon: "phone",
          "e-post kontakt": "email",
          "e-post privat": "email",
          adress: "street",
          postnr: "postalCode",
          "medlem sedan": "startDate",
          "datum medlemskap": "startDate",
          "lag/grupp": "groups",
          "lag/grupper": "groups",
          "målsman 1 förnamn": "guardian.1.givenName",
          "målsman 1 efternamn": "guardian.1.familyName",
          "målsman 1 mobil": "guardian.1.phone",
          "målsman 1 e-post": "guardian.1.email",
          "målsman 2 förnamn": "guardian.2.givenName",
          "målsman 2 efternamn": "guardian.2.familyName",
          "målsman 2 mobil": "guardian.2.phone",
          "målsman 2 e-post": "guardian.2.email",
        },
      },
    ],
  },
};
