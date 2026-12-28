# 0090 — Live video and recordings

**Status:** Accepted (the maintainer's decisions of 2026-12-26, changed by
those of 2026-12-28 below; P4.1, not built). Builds on ADR 0072 (match documentation, decision 9), 0022 (protected
identity), 0025 (authorization), 0047 (chat and children) and 0061 (pictures).

**Context.** A grandparent wants to see the match, and a coach wants to look at
it afterwards. Most of those filmed are children. Two authorities on the
matter have said what they think:
- **The Swedish sports confederation** (guidelines of 2025-09-02): clubs should
  in general not stream sport for children under 13, and for ages 13 to 19 only
  after careful consideration. It may be hard to say no, so the choice is not
  always real.
- **The Swedish data protection authority** (guidance of 2026-06-26, IMY-2026-9401):
  the organiser needs a legal basis. Consent given under social pressure is not
  valid, and guardians should always be asked for children under 13. In the
  balance of interests, the age, who can watch, and whether the film is also
  saved weigh heavily. *(Read in full on 2026-12-28, with the Norwegian
  authority's guidance: see `docs/dpia-video.md`.)*

**Decision.**

1. **Never open to the internet.** Watching needs an account, always. There is
   no public stream and no link that works by itself.
2. **The audience follows from where one starts.** From a match: those who may
   see the match. From a chat channel: its members. The person who starts sees
   the audience in words and can narrow or change it before the start, but
   only to people of the club or guests of that activity. The recording has
   the audience of the stream until somebody with the right changes it.
3. **Each group chooses who may film.** A standing setting of the group, not
   for one match at a time: only the leaders (the default), the leaders and
   those they choose, all adults in the group, or everybody, children too.
   The club can turn filming off, or set how far its groups may go. When a
   child films, a leader is told at once and can stop it.
4. **One stream in, many out, through a server of our own.** Not peer to peer:
   - a phone that sends to fifty people needs to send fifty copies, about 125
     megabits a second;
   - people who pass the film on to each other see each other's IP addresses,
     which is unacceptable for people with protected identity;
   - it uses the watchers' mobile data and battery;
   - the server needs a copy anyway, to save it.
   The saving would be small. A match of 90 minutes to 50 people is about 85 GB.
5. **MediaMTX** (MIT) receives, passes on and records, on a server of its own,
   so that a big match never slows down the rest. It asks our API whether each
   person may watch; the permission is short-lived and renewed while watching,
   so whoever loses it loses the picture within a minute. Players:
   `expo-video` in the app (MIT) and `hls.js` on the web (Apache-2.0), fetched
   when a film is opened.
6. **No to being filmed is respected before the start.** The existing purpose
   `streaming` is asked for. Before the start, the person who films sees
   whether somebody in the squad may not be filmed, and who has to be spoken to
   is shown to the leaders only, as "Ska inte filmas", never with a reason:
   protected identity looks the same as a no. The answer is per person and can
   be changed at any time without anybody being told.
7. **Laganda recommends, the club decides.** For groups under 13, filming is
   off, and turning it on shows the confederation's advice and asks the club
   to write down why. That is a recommendation of the country pack, not a lock.
8. **The other team.** Before the first stream of a match against somebody
   else, the person who starts confirms that the other team has been told and
   has not objected. Whoever is filmed can ask to have a recording taken away,
   also without an account.
9. **Recordings are kept 90 days** unless the club chooses otherwise; one can
   be marked to be kept longer, with a date. Taking down a film hides it at
   once and deletes it within 24 hours.
10. **A paid addition in the hosted service.** The entitlement `streaming` and
    the limit `streaming_hours` exist. It pays for what it costs, no more
    (D.1). A self-hosted server without the video server has no such function.

**Changed 2026-12-28.** The maintainer approved the DPIA
([`dpia-video.md`](../dpia-video.md), V1 to V10, where the reasons are). Where the
two differ, these apply instead of decisions 2, 6, 7, 8 and 9:

11. **Two functions with a switch each.** *Film for the team's own learning* is
    seen only by those who took part in the activity and the group's leaders.
    *Showing the match to relatives* is what decisions 1 to 5 describe. The
    audience of the first can never be widened to the second's.
12. **The first is built first**, without a video server: the film is made with
    the phone and sent afterwards, straight to the file storage. It is still
    true that film never passes through the API or the web server.
13. **No consent as the basis in team sports.** The club balances its interest
    in writing after hearing the players; an objection needs no reason and always
    wins. Where one or two are in the picture, each gives their consent, and a no
    means that this match is played without a camera. The consent text for
    `streaming`, version 1, is not used for either.
14. **Ages, counted from the youngest in either team.** Learning: from 13; under
    13 off, turned on with a written reason. Relatives in Sweden: 18 and over
    allowed, 16 and 17 after the club's balancing with saving as a choice of its
    own, 13 to 15 off, turned on with a written reason and live only, under 13
    not offered in team sports. Relatives in Norway: team sports not under 18.
    The ages belong to the country pack.
15. **One "Ska inte filmas" in either squad** means that nothing is filmed while
    that person takes part. Those who are not leaders see only "Matchen kan inte
    filmas", the same words whatever the cause.
16. **The other club says yes before the match**, for itself and its players. No
    answer: no film. This replaces the word of the person who starts.
17. **Only cameras operated on the spot**, never fixed, remote or automatic ones.
18. **Kept 14 days for relatives, 90 for learning.** The club can shorten both.
19. **Live is about 30 seconds late, and sound is off** unless the one who films
    turns it on, for both functions. Who watches is reminded, before the film
    starts, not to record it or pass it on. The club gets a sign to print.

**Still open:** a lawyer reads the DPIA before the first real club films; the
federations and young people themselves are asked (the DPIA's section 9).

**Consequences.** One more server to run, watch and update. The app gets native
libraries, which need a new build in the stores. Someone can always film the
screen: the app says so to the person who starts, and promises nothing else.

**Alternatives considered.** *Peer to peer:* decision 4. *An external video
service:* less to run, but a sub-processor for films of children, and dearer
per match. *OvenMediaEngine:* built for low delay and changes the quality
itself, but AGPL and heavier; the next to try if one quality is not enough.
*LiveKit:* made for conversations between many, not for one to many.
