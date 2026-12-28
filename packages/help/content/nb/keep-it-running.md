---
id: keep-it-running
title: Slik holder du driften i gang
summary: Mislykkede jobber, sikkerhetskopier, automatiseringer som lager trøbbel, og en database som blir treg.
guides: operator 30
screens: /ops/jobs, /ops/updates, /ops/applets, /ops/backups, /ops/database, /ops/hosting
keywords: jobber, feil, sikkerhetskopi, database, automatisering, tregt
related: operator-console
updated: 2026-12-28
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

Under «Oppdateringer» ser du hvilken versjon serveren og testserveren kjører. Det samme finnes i appen under «Innstillinger» og «Oppdateringer av serveren».

Testserveren oppdaterer seg selv. En ny versjon er klar til bruk her når testserveren har kjørt den i en uke.

1. Les hva som er nytt i versjonen.
2. Velg versjonens knapp og så «Oppdater nå». Du må ha logget inn nylig med totrinnsverifisering.
3. Vent. Serveren tar en sikkerhetskopi og er så borte en kort stund.

Går det ikke, kommer den forrige versjonen tilbake av seg selv. Du får et varsel i appen uansett hvordan det går.

> Velg en hasteoppdatering bare når versjonen retter en sikkerhetsfeil som ikke kan vente. Skriv hvilken feil det er.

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
