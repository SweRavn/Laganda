---
id: keep-it-running
title: Så håller du driften igång
summary: Misslyckade jobb, säkerhetskopior, automatiseringar som krånglar och en databas som blir långsam.
guides: operator 30
screens: /ops/jobs, /ops/updates, /ops/vulnerabilities, /ops/applets, /ops/backups, /ops/database, /ops/statistics, /ops/hosting
keywords: jobb, fel, backup, databas, automatisering, långsamt, statistik, belastning, disk, minne, uppdatera, starta om, sårbarhet, bibliotek
related: operator-console
updated: 2027-01-01
---

Du behöver ”Drift” för det här.

## Jobb som har misslyckats {#jobs}

Mejl, påminnelser och städning sköts av jobb i bakgrunden. Varje jobb försöker flera gånger. Under ”Har misslyckats” står de som har gett upp, samlade efter orsak.

1. Ordna orsaken först. Står det till exempel ”det gick inte att nå en tjänst” behöver tjänsten komma igång.
2. Välj ”Kör igen”.
3. Behövs jobbet inte längre? Välj ”Ta bort”. Då görs det aldrig.

Mejl och notiser som inte kom iväg den senaste veckan står på samma sida. De skickas om med ”Skicka igen”.

Under ”Schemalagda jobb” ser du när varje jobb kördes. Står det ”Har inte körts i tid” på många rader står bakgrundsjobben förmodligen stilla.

## Uppdatera servern {#updates}

Överst under ”Uppdateringar” står det om servern är uppdaterad, och vad som annars finns att göra. Sedan följer versionen av {product}, tjänsterna, maskinen och pausen. Versionen uppdaterar du också i appen, under ”Inställningar” och ”Serverns uppdateringar”. Där ser du även vad som väntar på maskinen.

Testservern uppdaterar sig själv. En ny version blir klar att använda här när testservern har kört den i en vecka.

1. Läs vad som är nytt i versionen.
2. Välj versionens knapp och sedan ”Uppdatera nu”. Du behöver ha loggat in nyss med tvåstegsverifiering.
3. Vänta. Servern tar en säkerhetskopia och är sedan borta en kort stund.

Går det inte kommer den förra versionen tillbaka av sig själv. Du får en notis i appen hur det än går.

> Välj en brådskande uppdatering bara när versionen rättar ett säkerhetsfel som inte kan vänta. Skriv vilket fel det är.

### Godkännande med passkey {#approval}

En server kan vara inställd så att den bara tar en version som någon har godkänt med sin passkey. Då heter knappen ”Godkänn och uppdatera”, och du bekräftar med fingeravtryck, ansikte eller pinkod. Godkännandet gäller bara den versionen, i en timme.

Under ”Godkännande med passkey” ser du vilka nycklar som gäller. Där skapar du också en ny. Den börjar gälla först när någon med root har lagt till den på själva servern. Ha minst två, på olika enheter.

## Tjänsterna, maskinen och omstart {#machine}

Tjänsterna är databasen, webbservern och det andra som {product} körs med. De får säkerhetsuppdateringar en gång i veckan. Maskinen är själva servern med sitt system.

- ”Hämta säkerhetsuppdateringar nu” gör veckans körning direkt. Varje tjänst är borta några sekunder.
- ”Installera maskinens uppdateringar” installerar paketen som väntar. Tjänsterna kan gå långsamt en stund.
- ”Starta om servern” gör att {product} inte går att nå på några minuter, för alla. Välj en tid när få använder det. Du får starta om även när det inte behövs.
- ”Pausa uppdateringarna” stoppar allt tills någon avslutar pausen.

Varje knapp säger vad den innebär innan du bekräftar. Skriv varför, och ha loggat in nyss med tvåstegsverifiering. Sedan visar sidan varje steg. Under en omstart svarar inte servern. Låt sidan vara öppen, den kommer tillbaka av sig själv.

Saknas en knapp står det varför, och vad du gör i stället. Står det att det inte är påslaget på servern behöver någon med root köra kommandot som visas. En paus som är satt på själva servern avslutas bara där. Dockers paket installeras alltid för hand på servern.

Längst ner står de senaste körningarna. ”Detaljer” visar en rad ur serverns logg, på engelska.

## Kända sårbarheter {#vulnerabilities}

Varje natt jämför servern biblioteken den kör med den öppna listan över kända sårbarheter. Ett bibliotek är färdig kod som {product} är byggt med. Jämförelsen görs på servern, och ingenting om servern skickas ut.

Under ”Kända sårbarheter” ser du när servern tittade senast och vad den hittade.

- Under ”Kan spela roll” står allvarliga och kritiska sårbarheter i bibliotek som körs på servern och som vi inte har bedömt som ofarliga. Om var och en av dem får du en notis, en gång.
- Under ”Övriga” står resten: sådant som är mindre allvarligt, som bara finns i appen eller i verktygen vi bygger med, eller som vi har bedömt som ofarligt. Välj ”Visa övriga”. Vid varje bedömning står skälet, på engelska.

Vid varje sårbarhet står om det finns en rättad version av biblioteket. Du gör ingenting på den här sidan. En rättning kommer med en ny version av {product}, som du installerar under ”Uppdateringar”.

Gick kontrollen inte? Då står det varför, och från när det du ser kommer. Servern försöker igen nästa natt. Står det likadant flera dagar i rad når servern förmodligen inte ut på nätet.

Vill du inte att servern hämtar listan? Slå av ”Kontroll av kända sårbarheter” under ”Funktioner”. Då försvinner sidan.

Sidan gäller bara biblioteken i {product}. Databasen, de andra tjänsterna och maskinen får sina säkerhetsuppdateringar för sig.

## Automatiseringar som krånglar {#automations}

Under ”Automatiseringar hos föreningarna” ser du hur ofta varje automatisering misslyckas. Välj ”Pausa för alla” om en ställer till problem. Föreningarna ser att den är pausad.

När felet är ordnat väljer du ”Tillåt igen”. Varje förening slår sedan på sin själv.

## Säkerhetskopior {#backups}

Under ”Säkerhetskopior” ser du när varje del kopierades senast och när en kopia senast återställdes på prov. Att ta en kopia eller återställa görs på servern.

> En kopia som ingen har provat att återställa vet man ingenting om. Gör en provåterställning om det står att det är länge sedan.

## Databasen {#database}

Under ”Databasen” ser du vad som tar mest tid. Frågorna visas utan värden, så här finns inga personuppgifter. Det mesta är till för den som utvecklar {product}. Skicka det vidare om en fråga har blivit mycket långsammare.

Börjar disken bli full behöver servern mer plats.

## Statistik {#statistics}

Under ”Statistik” ser du hur servern mår och hur mycket {product} används: processor, minne, disk och data in och ut över tid, hur många föreningar och personer som finns här, hur många som är aktiva och loggar in per dag, om de använder webben, iPhone eller Android, och vilka funktioner de använder.

Välj 24 timmar, 14 dagar, 90 dagar eller 3 år. Under varje bild finns ”Visa som tabell” med samma siffror.

Under ”Vad som används” står de mest och minst använda funktionerna. ”Visa alla funktioner” visar resten. Under ”Där någon trycker om och om igen” står knappar som har tryckts minst tre gånger i rad utan att något hände. Där är ofta något trasigt eller svårt att förstå.

- De antalen är avrundade nedåt till hela femtal.
- Bara sidor bakom inloggningen räknas, aldrig operatörskonsolen. Den som har bett sin webbläsare att inte bli följd räknas inte.
- Det här räknas bara när ”Statistik över vad som används” är på under ”Funktioner”. Där står också vad som ska vara gjort först. [Så slår du på en funktion](help:turn-functions-on#change)

- Allt är summor. Ingen person och ingen förening går att se i dem.
- Ett antal under fem visas som ”färre än 5”.
- Överst står det i ord om disken eller minnet håller på att ta slut. Då behöver servern mer plats.

Står det att siffrorna kommer från {product} och inte från servern själv? Då saknas data in och ut, och disken är bara den disk där {product} ligger. Den som driver servern slår på serverns egna siffror på själva servern. Det är samma tjänst som sköter uppdateringarna, och hur det görs står i driftdokumentationen, i avsnittet om statistik.

## Vem som driver tjänsten {#hosting}

Längst ner på varje sida kan det stå vem som driver {product} här: namn, länk, en kort text och en logotyp. Ändra det under ”Vem som driver tjänsten”. Lämnar du fälten tomma visas ingenting.
