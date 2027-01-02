// SPDX-License-Identifier: AGPL-3.0-only
// What in the code has to do with people's data, and where the privacy notice
// (`publicPrivacy` in the message catalogues, the page /privacy) speaks of
// it. Something new without a line here fails before any test runs
// (`pnpm check:privacy`): write in the notice what it means for people, or
// here why it needs no word. The check sees that something is new, never
// whether the notice is good enough: that is for people, and for a lawyer when
// it is a large change (docs/gdpr.md).
//
// Only node's own modules here: CI runs it before anything is installed.

import { readdirSync, readFileSync } from "node:fs";

/** The notice's sections that speak of it, or why none has to. */
export type Said = readonly string[] | string;

const TECHNICAL = "how the app works on the phone; reads nothing about the person";
const OWN = "an address of the installation's own; nobody outside receives anything";
const NOBODY = "holds no data about people";
const NEWS = "fetches public news; sends nothing about people";

export const PRIVACY_NOTICE: Record<string, Record<string, Said>> = {
  /** Modules of the API whose tables point at people (`<module>.references.ts`). */
  people: {
    accounting: ["data", "deletion"],
    activities: ["data"],
    administrators: ["data"],
    announcements: ["data"],
    automations: "keeps who set an automation up; what it reads is told where it belongs",
    badges: ["data"],
    bookings: ["data"],
    budgets: "keeps who wrote a budget",
    calendar: ["data"],
    carpools: ["data"],
    "cash-desks": ["data"],
    chat: ["data"],
    "club-profiles": ["data"],
    "development-plans": ["data"],
    dietary: ["data"],
    documents: ["data"],
    duties: ["data"],
    events: ["data"],
    expenses: ["data", "phone"],
    fees: ["data", "recipients"],
    films: ["film", "phone"],
    forum: "off; the notice says it before it is turned on (docs/dpia-forum.md, section 9; P3.42)",
    groups: ["data"],
    guardianships: ["children"],
    "match-calendars":
      "keeps who added a team's calendar link; fetches times and places, sends nothing about people",
    "match-moves": ["recipients"],
    matches: ["data", "phone"],
    meetings: ["data"],
    members: ["data"],
    memberships: ["data"],
    "my-training": ["data"],
    occasions: ["data"],
    payments: ["data", "recipients"],
    "person-pictures": ["data", "phone"],
    "platform-messages": ["who"],
    plugins: "keeps who connected a system",
    privacy: ["contact", "deletion"],
    programmes: ["data"],
    "public-pages": ["public"],
    roles: ["data"],
    sizes: ["data"],
    support: ["who"],
    "test-server": "who may try the test server: asked for by themselves",
    "training-library": "keeps who wrote an exercise",
    watches: "keeps what somebody chose to follow; seen by nobody else",
  },

  /** What people are asked to agree to (`consentTexts`): each has a text of its own. */
  consents: {
    photo_publication: ["public"],
    video_publication: ["public"],
    streaming: "asked for in its own text; not in use before the film package is approved",
    marketing: "asked for in its own text, by the club",
    federation_sharing: ["recipients"],
    contacts_group: ["data"],
    contacts_club: ["data"],
    name_publication: ["public"],
    contact_publication: ["public"],
    my_training: ["data"],
    training_detail: ["data"],
    training_share: ["data"],
    training_friends: ["data"],
    person_programme: ["data"],
    development_plan: ["data"],
  },

  /** Functions that an installation turns on and off (`FEATURE_*`). */
  functions: {
    FEATURE_ACCOUNTING: ["deletion"],
    FEATURE_AUTOMATIONS: "sends what the club could send by hand",
    FEATURE_CALENDAR_FEEDS: "a secret address for the person's own calendar, without names",
    FEATURE_CHAT: ["data"],
    FEATURE_DEVELOPMENT_PLANS: ["data"],
    FEATURE_DOCUMENTS: ["data"],
    FEATURE_FACILITY_BOOKING: ["data", "recipients"],
    FEATURE_FILM: ["film"],
    FEATURE_FINANCE: ["data"],
    FEATURE_FORUM:
      "off; the notice says it before it is turned on (docs/dpia-forum.md, section 9; P3.42)",
    FEATURE_MEMBER_FEES: ["data"],
    FEATURE_MY_TRAINING: ["data"],
    FEATURE_PAYMENTS: ["data", "recipients"],
    FEATURE_PUBLIC_PAGES: ["public"],
    FEATURE_SPONSORS: NOBODY,
    FEATURE_TRAINING_FRIENDS: ["data"],
    FEATURE_STREAMING: "not built; the notice says it before it is turned on (P4.1)",
    FEATURE_USE_STATISTICS: ["data"],
    FEATURE_VULNERABILITY_WATCH:
      "fetches a public list of known vulnerabilities; sends nothing about the server or anybody",
  },

  /** Connections to others (`plugins/`). */
  plugins: {
    "fake-booking": "for tests",
    "fake-payments": "for tests",
    "no-background-check": "keeps that a certificate was shown, never sends it",
    "no-lam": ["recipients"],
    "no-nif-news": NEWS,
    "se-background-check": "keeps that a certificate was shown, never sends it",
    "se-lok": ["recipients"],
    "se-rf-news": NEWS,
    "se-swish": ["recipients"],
  },

  /** Addresses and services an installation is set up with (`.env.example`). */
  services: {
    ACME_DNS_PROVIDER: NOBODY,
    API_INTERNAL_URL: OWN,
    AUDIT_STREAM_S3_ENDPOINT: ["recipients"],
    BACKUP_S3_ENDPOINT: ["recipients"],
    BACKUP_VAULT_S3_ENDPOINT: ["recipients"],
    BILLING_CARD_PROVIDER: "about the club as a customer, not its members",
    BILLING_TERMS_URL: OWN,
    DATABASE_ADMIN_URL: OWN,
    DATABASE_OWNER_URL: OWN,
    DATABASE_RETENTION_URL: OWN,
    DATABASE_UPDATES_URL: OWN,
    DATABASE_URL: OWN,
    EXPO_UPDATES_URL: OWN,
    FILES_REPLICA_S3_ENDPOINT: ["recipients"],
    FILES_SOURCE_S3_ENDPOINT: OWN,
    HISTORY_DATABASE_URL: OWN,
    LOG_STREAM_S3_ENDPOINT: "logs hold IDs, never data about people",
    MOBILE_API_URL: OWN,
    MOBILE_TEST_API_URL: OWN,
    MOBILE_WEB_URL: OWN,
    OPS_FILES_REPLICA_S3_ENDPOINT: ["recipients"],
    OTEL_EXPORTER_OTLP_ENDPOINT: "measurements hold IDs, never data about people",
    PASSWORD_BREACH_RANGE_URL: "receives the first five characters of a checksum, never who asks",
    PUBLIC_API_URL: OWN,
    PUBLIC_WEB_URL: OWN,
    PUSH_PROVIDER: ["recipients"],
    RIKSBANK_API_URL: "exchange rates; receives nothing about people",
    S3_ENDPOINT: ["recipients"],
    S3_PUBLIC_ENDPOINT: ["recipients"],
    SMTP_URL: ["recipients"],
    SOURCE_URL: OWN,
    VALKEY_URL: OWN,
  },

  /** Packages in the app that reach the phone itself. */
  app: {
    "@maplibre/maplibre-react-native": ["phone"],
    "@react-native-community/datetimepicker": TECHNICAL,
    "@react-native-community/netinfo": "whether there is a network; stays in the phone",
    "expo-application": TECHNICAL,
    "expo-audio": ["phone"],
    "expo-auth-session": TECHNICAL,
    "expo-clipboard": "only when the person presses copy",
    "expo-constants": TECHNICAL,
    "expo-crypto": TECHNICAL,
    "expo-device": TECHNICAL,
    "expo-file-system": TECHNICAL,
    "expo-font": TECHNICAL,
    "expo-image": TECHNICAL,
    "expo-image-manipulator": TECHNICAL,
    "expo-image-picker": ["phone"],
    "expo-intent-launcher": TECHNICAL,
    "expo-keep-awake": TECHNICAL,
    "expo-linking": TECHNICAL,
    "expo-local-authentication": ["phone"],
    "expo-localization": TECHNICAL,
    "expo-notifications": ["phone", "recipients"],
    "expo-router": TECHNICAL,
    "expo-screen-capture": TECHNICAL,
    "expo-secure-store": TECHNICAL,
    "expo-sharing": "only when the person presses share",
    "expo-status-bar": TECHNICAL,
    "expo-updates": TECHNICAL,
    "expo-video": "shows a film the person opens; what the film holds is told under film",
    "expo-web-browser": TECHNICAL,
    "react-native-gesture-handler": TECHNICAL,
    "react-native-mmkv": TECHNICAL,
    "react-native-nitro-modules": TECHNICAL,
    "react-native-reanimated": TECHNICAL,
    "react-native-safe-area-context": TECHNICAL,
    "react-native-screens": TECHNICAL,
    "react-native-svg": TECHNICAL,
    "react-native-webview": TECHNICAL,
    "react-native-worklets": TECHNICAL,
  },

  /** What iOS explains when it asks (`NS…UsageDescription`, a plugin's `…Permission`). */
  iosQuestions: {
    NSFaceIDUsageDescription: ["phone"],
    cameraPermission: ["phone"],
    faceIDPermission: ["phone"],
    microphonePermission: ["phone"],
    photosPermission: ["phone"],
  },
};

/**
 * What the finished Android app may ask the system for: libraries add
 * permissions that no file of ours names. Read from the built app's manifest
 * (`--manifest`), in CI's Android build and before a bundle goes to the store.
 */
export const ANDROID_PERMISSIONS: Record<string, Said> = {
  "android.permission.ACCESS_NETWORK_STATE": TECHNICAL,
  "android.permission.ACCESS_WIFI_STATE": "whether there is a network, never which one",
  "android.permission.CAMERA": ["phone"],
  "android.permission.DETECT_SCREEN_CAPTURE":
    "the library that hides screens needs it to start; the app does nothing when a screenshot is taken",
  "android.permission.INTERNET": TECHNICAL,
  "android.permission.MODIFY_AUDIO_SETTINGS": TECHNICAL,
  "android.permission.POST_NOTIFICATIONS": ["phone"],
  "android.permission.READ_APP_BADGE": TECHNICAL,
  "android.permission.RECEIVE_BOOT_COMPLETED": TECHNICAL,
  "android.permission.RECORD_AUDIO": ["phone"],
  "android.permission.USE_BIOMETRIC": ["phone"],
  "android.permission.USE_FINGERPRINT": ["phone"],
  "android.permission.VIBRATE": TECHNICAL,
  "android.permission.WAKE_LOCK": TECHNICAL,
  // Android 9 and older: the camera needs it to save the picture that is taken.
  "android.permission.WRITE_EXTERNAL_STORAGE": ["phone"],
  "com.google.android.c2dm.permission.RECEIVE": ["recipients"],
  "com.google.android.finsky.permission.BIND_GET_INSTALL_REFERRER_SERVICE": TECHNICAL,
};
/** Only the development app: React Native's error window. The other variants block it. */
const DEVELOPMENT = "android.permission.SYSTEM_ALERT_WINDOW";
/** The number on the app's icon, a permission per maker of phones; and the app's own. */
const HARMLESS =
  /(^|\.)(launcher|home|badge|badger)\.permission\.|DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION$/;

const matches = (text: string, pattern: RegExp) =>
  [...new Set([...text.matchAll(pattern)].map((m) => m[1]!))].sort();

/** What the repository has today, by the same groups as PRIVACY_NOTICE. */
export function foundIn(root: string): Record<string, string[]> {
  const read = (path: string) => readFileSync(`${root}/${path}`, "utf8");
  const directories = (path: string) =>
    readdirSync(`${root}/${path}`, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
  const env = read(".env.example");
  const app = read("apps/mobile/app.config.ts");
  const { dependencies } = JSON.parse(read("apps/mobile/package.json")) as {
    dependencies: Record<string, string>;
  };
  const { consentTexts } = JSON.parse(read("packages/i18n/messages/en.json")) as {
    consentTexts: Record<string, unknown>;
  };
  const modules = "apps/api/src/modules";
  return {
    people: directories(modules).filter((module) =>
      readdirSync(`${root}/${modules}/${module}`).some((file) => file.endsWith(".references.ts")),
    ),
    consents: Object.keys(consentTexts).sort(),
    functions: matches(env, /^#? ?(FEATURE_[A-Z_]+)=/gm).filter((name) => name !== "FEATURE_FLAGS"),
    plugins: directories("plugins"),
    services: matches(env, /^#? ?([A-Z0-9_]+_(?:URL|ENDPOINT|PROVIDER))=/gm),
    app: Object.keys(dependencies)
      .filter((name) => /^(expo-|react-native-|@react-native|@maplibre\/)/.test(name))
      .sort(),
    iosQuestions: matches(app, /\b(NS\w+UsageDescription|\w+Permission):/g),
  };
}

/** The sections of the notice, those that every language has. */
export function sectionsIn(root: string): Set<string> {
  const [first, ...others] = ["sv", "en", "nb"].map((language) => {
    const catalogue = JSON.parse(
      readFileSync(`${root}/packages/i18n/messages/${language}.json`, "utf8"),
    ) as { publicPrivacy: { sections: Record<string, unknown> } };
    return Object.keys(catalogue.publicPrivacy.sections);
  });
  return new Set(first!.filter((section) => others.every((other) => other.includes(section))));
}

const HOW =
  "write what it means for people in publicPrivacy (sv, en, nb) and, if clubs are concerned, " +
  "in a new version of privacyPolicy, then point to the section in " +
  "packages/config/scripts/privacy-notice.ts, or say there why no word is needed";

export function noticeProblems(
  found: Readonly<Record<string, readonly string[]>>,
  sections: ReadonlySet<string>,
  notice: Readonly<Record<string, Readonly<Record<string, Said>>>> = PRIVACY_NOTICE,
): string[] {
  const problems: string[] = [];
  for (const [group, names] of Object.entries(found)) {
    const said = notice[group] ?? {};
    for (const name of names) {
      if (!Object.hasOwn(said, name)) problems.push(`${group}: ${name} is new: ${HOW}`);
    }
    for (const [name, where] of Object.entries(said)) {
      if (!names.includes(name)) problems.push(`${group}: ${name} is gone: take its line away`);
      if (typeof where === "string") continue;
      for (const section of where) {
        if (!sections.has(section)) {
          problems.push(`${group}: ${name}: the notice has no section "${section}"`);
        }
      }
    }
  }
  return problems;
}

/** The permissions in a built app's manifest that nobody has thought about. */
export function manifestProblems(manifest: string, development = false): string[] {
  const asked = matches(manifest, /<uses-permission(?:-sdk-23)?\b[^>]*?android:name="([^"]+)"/g);
  if (asked.length === 0) return ["the manifest asks for nothing at all: is it the right file?"];
  return asked
    .filter((name) => !development || name !== DEVELOPMENT)
    .filter((name) => !Object.hasOwn(ANDROID_PERMISSIONS, name) && !HARMLESS.test(name))
    .map(
      (name) => `the built app asks for ${name}: ${HOW}, or take it away with blockedPermissions`,
    );
}
