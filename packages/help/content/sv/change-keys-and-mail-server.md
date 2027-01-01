---
id: change-keys-and-mail-server
title: Byta nycklar och mejlserver på servern
summary: Byt en nyckel till en annan tjänst eller servern som skickar mejl, utan att logga in på servern.
guides: operator 36
screens: /ops/secrets
keywords: nyckel, lösenord, api, smtp, mejl, e-post, mejlserver, avsändare, hemlighet, env
related: turn-functions-on, operator-console, keep-it-running
updated: 2027-01-01
---

Du behöver ”Nycklar och mejlserver” för det här. Den som utser operatörer kan ge dig det. Öppna ”Nycklar och mejl” i operatörskonsolen.

Sidan visar om något är inskrivet, varifrån det kommer, när det ändrades och av vem. Det som är sparat visas aldrig, inte ens en del av det.

Alla operatörer får en notis och ett mejl om varje ändring. Får du ett och ingen av er har gjort ändringen kan någon ha tagit över en inloggning. Säg till den som driver servern direkt.

## Byta en nyckel {#key}

Hämta den nya nyckeln hos tjänsten. Tryck på ”Byt nyckel”, klistra in den och tryck på ”Spara nyckeln”. Den gäller inom en minut, utan omstart.

Nyckeln provas inte när du sparar. Kontrollera efteråt att tjänsten fungerar. Ta inte bort den gamla hos tjänsten förrän du har gjort det.

”Tillbaka till .env” raderar det som skrevs in här. Då gäller filen på servern igen.

## Byta mejlserver {#mail}

1. Tryck på ”Byt mejlserver” och fyll i uppgifterna från den som driver mejlservern.
2. Tryck på ”Skicka provmejl”. Mejlet går genom den nya servern till din egen e-postadress.
3. Skriv in koden från mejlet. Den gäller i 15 minuter och du har fem försök.

Först då byts mejlservern, både för vanliga mejl och för dem som gäller inloggningen. Servern gör bytet, och det tar oftast en minut. Sidan säger till när det är klart. Går det inte igenom gäller den gamla för båda, och sidan säger varför.

Kommer inget provmejl är inget ändrat.

Servern måste ha ett namn på internet. En mejlserver på ert eget nätverk ställs in i .env.

## Ångra bytet {#back}

Inställningarna före den senaste ändringen finns kvar i sju dagar. Tryck på ”Ta tillbaka dem”. Sedan raderas de.

## När mejlservern inte går att byta {#blocked}

Sidan säger varför. Vanligast är att uppdateringstjänsten på servern är avstängd eller inte svarar. Den behövs, eftersom inloggningen har en egen kopia av mejlservern som bara den tjänsten får ändra. Den som driver servern slår på den med **sudo scripts/server-updates.sh on**.

## Det som inte går att ändra här {#server}

Serverns egna lösenord går inte att byta på sidan än. Några nycklar ändras alltid på servern, till exempel de som krypterar uppgifter och säkerhetskopior. Går de förlorade går det inte att läsa uppgifterna igen. Sidan räknar upp dem och säger var anvisningen finns.
