# S.6 — The Android app from laganda.eu, beside Google Play

**Phase:** Security  **Depends on:** S.2 D (Google Play), P3.17 (updates of the app)

## Context
Read first: `docs/operations/google-play.md`, `docs/operations/production.md`
("Updating the mobile app"), `MANIFESTO.md`, ADR 0028.

Decided by the maintainer 2026-12-31. Google Play and the App Store are the main
way to the app: simplest for members, and the store updates it. Whoever does not
want to use Google can fetch the same Android app from laganda.eu. An open system
should not need an account with a company to be used.

## Goal
Somebody with an Android phone without Google Play installs Laganda from
laganda.eu, can check that the file is ours, and is told when there is a newer
one. The same app, signed the same way, so that a person can change between
the two without losing anything.

## Decided from the start: our own signing key
Android installs an update only when it is signed with the same certificate as
the app that is there. Google offers to make the key. A key that Google makes
cannot be fetched, so a file signed by us would be another app to the phone. So:

- **The maintainer makes the app signing key and gives Google a copy** when the
  first release is set up in the Play Console ("Change app signing key", then one
  of "Export and upload"). Google's guide says to do so for an app that is
  published in more than one place
  ([Google](https://developer.android.com/studio/publish/app-signing)).
- **It cannot be put off:** do it before the first release, the internal test
  included. `google-play.md` says so at that step.
- The key is made and kept on the maintainer's own computer, never in GitHub,
  with two copies elsewhere, one of them not connected to anything. Lost, those
  who have the app from laganda.eu can never update it; leaked, somebody else
  can sign as us. It is not the upload key, nor the key for updates over the air.

## Parts
### A. The key and the first release (with the maintainer)
1. Steps in `google-play.md`: make the key, copies, giving it to Google
   encrypted, checking that the fingerprint in the Play Console is ours, and
   putting it in `MOBILE_ANDROID_CERT_SHA256`.
2. Not before node-forge is upgraded (planned for 4 January 2027), as for the
   other keys.

### B. The file
1. GitHub builds the production app as an APK from the same tag and version code
   as the bundle for Play, unsigned. The maintainer signs it at home with one
   command, which checks the fingerprint, that it is not the debug key, the
   permissions and the version (reuse `check-store-bundle.sh`).
2. It is published as a file of the GitHub release with its SHA-256. The site
   links to it, so that the server does not carry the downloads. **No running
   cost.** A self-hosted installation can put another address in `.env`, or none.

### C. The page
1. A public page, `/app`: Google Play first, then the App Store when it is
   there, then the file, with its version, date, size and checksum, how to allow
   the installation in plain words, and how to check the fingerprint. In sv, en
   and nb, with help. It counts nobody.
2. It says that the phone warns, and why; and that one should turn off the
   permission for the browser again afterwards.

### D. Newer versions
1. The small updates over the air work the same for both.
2. When a new file is needed, the app leads whoever has it from laganda.eu to
   the page, and the others to the store. The app is one and the same, so it must
   ask the phone where it was installed from. If that takes a new native module,
   show both links instead.
3. The app never installs anything itself: no permission to install apps.

### E. Google's verification of developers
Google asks for it outside Play too: in four countries since September 2026, and
globally during 2027
([Google](https://developer.android.com/developer-verification)). Check what
holds for Sweden and Norway, and register the app's ID and certificate in time.
The account needs the organisation's D-U-N-S number.

## Acceptance criteria
- The app from Google Play is updated by the file from laganda.eu and the other
  way round, with the login and unsent things kept (by hand, on a real phone).
- A file signed with another key is refused by the script, and by the phone.
- Invitation links open the app however it was installed.
- A phone without Google's services installs it, logs in and works. Notices do
  not come there, as they pass through Google: the page says so, and the app
  shows what is new when it is opened.
- The page passes the accessibility checks and works without JavaScript.

## Out of scope
iPhone from our own site (Apple allows it in the EU on conditions; looked at
again when the app is in the App Store); F-Droid (a candidate later: it builds
the app itself and signs with its own key, unless the build can be repeated
exactly); updates that install themselves.
