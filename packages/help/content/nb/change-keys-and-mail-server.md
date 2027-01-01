---
id: change-keys-and-mail-server
title: Bytte nøkler og e-postserver på serveren
summary: Bytt en nøkkel til en annen tjeneste eller serveren som sender e-post, uten å logge inn på serveren.
guides: operator 36
screens: /ops/secrets
keywords: nøkkel, passord, api, smtp, e-post, e-postserver, avsender, hemmelighet, env
related: turn-functions-on, operator-console, keep-it-running
updated: 2027-01-01
---

Du trenger «Nøkler og e-postserver» til dette. Den som utnevner operatører, kan gi deg det. Åpne «Nøkler og e-post» i operatørkonsollen.

Siden viser om noe er skrevet inn, hvor det kommer fra, når det ble endret og av hvem. Det som er lagret, vises aldri, ikke engang en del av det.

Alle operatører får et varsel og en e-post om hver endring. Får du en, og ingen av dere har gjort endringen, kan noen ha tatt over en innlogging. Si fra til den som drifter serveren med en gang.

## Bytte en nøkkel {#key}

Hent den nye nøkkelen hos tjenesten. Trykk på «Bytt nøkkel», lim den inn og trykk på «Lagre nøkkelen». Den gjelder innen ett minutt, uten omstart.

Nøkkelen prøves ikke når du lagrer. Sjekk etterpå at tjenesten virker. Ikke fjern den gamle hos tjenesten før du har gjort det.

«Tilbake til .env» sletter det som ble skrevet inn her. Da gjelder filen på serveren igjen.

## Bytte e-postserver {#mail}

1. Trykk på «Bytt e-postserver» og fyll inn opplysningene fra den som drifter e-postserveren.
2. Trykk på «Send prøve-e-post». Den går gjennom den nye serveren til din egen e-postadresse.
3. Skriv inn koden fra e-posten. Den gjelder i 15 minutter, og du har fem forsøk.

Først da byttes e-postserveren, både for vanlig e-post og for den som gjelder innloggingen. Serveren gjør byttet, og det tar som regel et minutt. Siden sier fra når det er ferdig. Går det ikke igjennom, gjelder den gamle for begge, og siden sier hvorfor.

Kommer det ingen prøve-e-post, er ingenting endret.

Serveren må ha et navn på internett. En e-postserver på deres eget nettverk stilles inn i .env.

## Angre byttet {#back}

Innstillingene før den siste endringen er her i sju dager. Trykk på «Ta dem tilbake». Etterpå slettes de.

## Når e-postserveren ikke kan byttes {#blocked}

Siden sier hvorfor. Vanligst er det at oppdateringstjenesten på serveren er slått av eller ikke svarer. Den trengs fordi innloggingen har sin egen kopi av e-postserveren, som bare den tjenesten får endre. Den som drifter serveren, slår den på med **sudo scripts/server-updates.sh on**.

## Det som ikke kan endres her {#server}

Serverens egne passord kan ikke byttes på siden ennå. Noen nøkler endres alltid på serveren, for eksempel de som krypterer opplysninger og sikkerhetskopier. Går de tapt, kan ikke opplysningene leses igjen. Siden lister dem opp og sier hvor veiledningen er.
