---
id: accounting-year
title: Räkenskapsåret från början till slut
summary: Slå på bokföringen, lås perioder, gör bokslut och få det fastställt.
guides: treasurer 10, board 73
permissions: club.accounting.read, club.accounting.manage, club.accounting.close
screens: /clubs/[clubId]/accounting, /clubs/[clubId]/accounting/years/[fiscalYearId]
keywords: bokslut, årsredovisning, SIE, låsa, revisor, årsmöte, räkenskapsår
related: vouchers, accounting-reports, chart-of-accounts
updated: 2026-12-31
---

## Slå på bokföringen {#start}

1. Öppna ”Bokföring” under ”Administration”.
2. Välj ”Kontoplan” och första räkenskapsåret. Är du osäker på metoden, fråga revisorn.
3. Välj ”Slå på bokföringen”.

Byter ni från ett annat program? Läs in årets siffror med ”Importera en SIE-fil”. Prova först utan krysset som genomför importen.

## Under året {#during}

Öppna året. När en period är klar, till exempel efter en momsdeklaration, fyller du i ”Låst t.o.m.” och väljer ”Spara låsningen”. Då kan inget bokföras där av misstag.

## Nästa år {#next}

30 dagar innan räkenskapsåret tar slut får den som sköter bokföringen en notis, om det inte finns något år efter det. Det kommer en till på sista dagen och en sista när året är slut.

1. Öppna ”Bokföring”.
2. Välj ”Skapa nästa räkenskapsår”. Det blir tolv månader, med samma valuta och metod.

Ska det vara på något annat sätt, välj ”Nytt räkenskapsår” i stället.

## Bokför i efterhand {#afterwards}

Utan ett räkenskapsår bokförs inga avgifter, betalningar, utlägg eller poster i lagkassan. Då står det under ”Inte bokfört” hur mycket det gäller. När året finns väljer du ”Bokför i efterhand”. Varje post får sitt eget datum och bokförs en gång.

- Har du redan bokfört något av det för hand, rätta den verifikationen först. Annars blir det dubbelt.
- Det som inte går att bokföra räknas upp, med orsaken.
- Pengar från innan ni slog på bokföringen räknas inte med. Det gör inte heller ett ändrat pris på ett evenemang vars avgift redan är bokförd.

## Gör bokslut {#close}

1. Bokför allt som hör till året. Kontrollera [rapporterna](help:accounting-reports).
2. Skapa nästa år om det inte finns.
3. Välj ”Gör bokslut”.

Fram till årsmötet kan bokslutet ångras.

## Efter årsmötet {#adopt}

Skriv in beslutet under ”Fastställelse av räkenskaperna”. Då låses året. Sedan krävs det flera personers signatur för att öppna det igen.

## Till revisorn {#auditor}

Välj ”Ladda ner SIE-filen” på årets sida. Den går att läsa i andra bokföringsprogram. Du kan också ge revisorn en [roll](help:roles) så att hon kan titta själv.
