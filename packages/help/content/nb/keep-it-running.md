---
id: keep-it-running
title: Slik holder du driften i gang
summary: Mislykkede jobber, sikkerhetskopier, automatiseringer som lager trøbbel, og en database som blir treg.
guides: operator 30
screens: /ops/jobs, /ops/updates, /ops/applets, /ops/backups, /ops/database, /ops/hosting
keywords: jobber, feil, sikkerhetskopi, database, automatisering, tregt, oppdatere, omstart
related: operator-console
updated: 2027-01-01
---

Du trenger «Drift» for dette.

## Jobber som har mislyktes {#jobs}

E-poster, påminnelser og opprydding gjøres av jobber i bakgrunnen. Hver jobb prøver flere ganger. Under «Har mislyktes» står de som har gitt opp, samlet etter årsak.

1. Ordne årsaken først. Står det for eksempel «en tjeneste kunne ikke nås», må tjenesten startes.
2. Velg «Kjør på nytt».
3. Trengs ikke jobben lenger? Velg «Fjern». Da blir den aldri gjort.

E-poster og varsler som ikke ble sendt den siste uken, står på samme side. De sendes på nytt med «Send på nytt».

Under «Planlagte jobber» ser du når hver jobb kjørte. Står det «Har ikke kjørt i tide» på mange linjer, står bakgrunnsjobbene trolig stille.

## Oppdater serveren {#updates}

Øverst under «Oppdateringer» står det om serveren er oppdatert, og hva det ellers er å gjøre. Så følger versjonen av {product}, tjenestene, maskinen og pausen. Versjonen oppdaterer du også i appen, under «Innstillinger» og «Oppdateringer av serveren». Der ser du også hva som venter på maskinen.

Testserveren oppdaterer seg selv. En ny versjon er klar til bruk her når testserveren har kjørt den i en uke.

1. Les hva som er nytt i versjonen.
2. Velg versjonens knapp og så «Oppdater nå». Du må ha logget inn nylig med totrinnsbekreftelse.
3. Vent. Serveren tar en sikkerhetskopi og er så borte en kort stund.

Går det ikke, kommer den forrige versjonen tilbake av seg selv. Du får et varsel i appen uansett hvordan det går.

> Velg en hasteoppdatering bare når versjonen retter en sikkerhetsfeil som ikke kan vente. Skriv hvilken feil det er.

## Tjenestene, maskinen og omstart {#machine}

Tjenestene er databasen, webserveren og det andre som {product} kjører med. De får sikkerhetsoppdateringer en gang i uken. Maskinen er selve serveren med systemet sitt.

- «Hent sikkerhetsoppdateringer nå» gjør ukens kjøring med en gang. Hver tjeneste er borte i noen sekunder.
- «Installer maskinens oppdateringer» installerer pakkene som venter. Tjenestene kan gå tregt en stund.
- «Start serveren på nytt» gjør at {product} ikke kan nås på noen minutter, for alle. Velg et tidspunkt når få bruker det. Du kan starte på nytt også når det ikke trengs.
- «Sett oppdateringene på pause» stopper alt til noen avslutter pausen.

Hver knapp sier hva den innebærer før du bekrefter. Skriv hvorfor, og ha logget inn nylig med totrinnsbekreftelse. Så viser siden hvert steg. Under en omstart svarer ikke serveren. La siden stå åpen, den kommer tilbake av seg selv.

Mangler en knapp, står det hvorfor, og hva du gjør i stedet. Står det at dette ikke er slått på på serveren, må noen med root kjøre kommandoen som vises. En pause som er satt på selve serveren, avsluttes bare der. Dockers pakker installeres alltid for hånd på serveren.

Nederst står de siste kjøringene. «Detaljer» viser en linje fra serverens logg, på engelsk.

## Automatiseringer som lager trøbbel {#automations}

Under «Klubbenes automatiseringer» ser du hvor ofte hver automatisering mislykkes. Velg «Sett på pause for alle» hvis en lager problemer. Klubbene ser at den er på pause.

Når feilen er ordnet, velger du «Tillat igjen». Hver klubb slår så på sin egen.

## Sikkerhetskopier {#backups}

Under «Sikkerhetskopier» ser du når hver del sist ble kopiert, og når en kopi sist ble gjenopprettet på prøve. Å ta en kopi eller gjenopprette gjøres på serveren.

> En kopi ingen har prøvd å gjenopprette, vet man ingenting om. Gjør en prøvegjenoppretting hvis det står at det er lenge siden.

## Databasen {#database}

Under «Databasen» ser du hva som tar mest tid. Spørringene vises uten verdier, så her er det ingen personopplysninger. Det meste er for dem som utvikler {product}. Send det videre hvis en spørring er blitt mye tregere.

Begynner disken å bli full, trenger serveren mer plass.

## Hvem som driver tjenesten {#hosting}

Nederst på hver side kan det stå hvem som driver {product} her: navn, lenke, en kort tekst og en logo. Endre det under «Hvem som driver tjenesten». Lar du feltene stå tomme, vises ingenting.
