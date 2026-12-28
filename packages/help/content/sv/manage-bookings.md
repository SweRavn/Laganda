---
id: manage-bookings
title: Så sköter du föreningens lokalbokningar
summary: Gör en plats bokningsbar, svara på förfrågningar och spärra tider.
guides: administrator 50
permissions: club.bookings.decide, club.facilities.manage
screens: /clubs/[clubId]/facilities/requests, /clubs/[clubId]/facilities/[locationId]/settings, /booking-requests/[requestId]
keywords: hall, plan, vaktmästare, godkänna, avslå, spärra, öppettider, uthyrning, kommun, bokningssystem
related: book-facility
updated: 2026-12-28
---

Föreningen väljer själv vilka platser som ska gå att boka. Alla andra platser fungerar som förut.

## Gör en plats bokningsbar {#setup}

Du behöver behörigheten ”Hantera bokningsbara lokaler”.

1. Öppna ”Administration” och sedan ”Platser”. Välj ”Bokning av platsen” vid platsen.
2. Ska platsen kunna delas? Skriv ”Antal delar” och välj ”Ändra antal”. Räkna de minsta bitarna som någon kan boka.
3. Ge varje yta ett namn och kryssa i vilka delar den består av. Under ”Så krockar ytorna” ser du vad som inte kan bokas samtidigt.
4. Fyll i ”Öppettider” och ”Dagar som avviker”.
5. Gå igenom ”Regler” och välj ”Spara”.

Står det ”Inget är sparat än”? Då påverkar ändringen något som redan är planerat eller bokat. Läs vad det är och välj ”Spara ändå” om det är som du vill. Kommande aktiviteter på platsen bokas då. Krockar två av dem väntar den ena på svar.

Tar du bort krysset vid ”Platsen kan bokas” kommer inga nya förfrågningar. Det som redan är bokat gäller fortfarande.

## Vem får boka direkt? {#direct}

Från början svarar någon på varje förfrågan. Kryssa i ”Föreningens grupper bokar direkt när ytan är ledig” och de dagar det gäller, så slipper ni svara på dem. Utan någon dag bokas inget direkt.

Vill ni hyra ut till medlemmar? Kryssa i ”Vuxna medlemmar får be om att hyra för egen del”. De förfrågningarna väntar alltid på ett svar. Priser och fakturor finns inte här än, så kom överens om betalningen på annat sätt.

## Svara på en förfrågan {#requests}

Du behöver behörigheten ”Besluta om bokningar”. Du får ett meddelande när någon ber om en tid.

1. Öppna ”Kalender”, fliken ”Lokaler” och sedan ”Förfrågningar”.
2. Öppna förfrågan. Vid varje tid står det om något är i vägen.
3. Välj ”Godkänn” eller ”Godkänn alla tider”. Är några tider upptagna kan du godkänna bara de lediga. Då får resten nej.
4. Vill du säga nej? Skriv varför och välj ”Avslå”.

Den som bad om tiden får ditt svar. I appen öppnar du föreningen, ”Lokaler” och ”Förfrågningar”. Där godkänner du det som inte krockar genom att svepa åt höger.

> Samma yta kan aldrig bokas av två samtidigt, inte ens av dig. Avboka den ena tiden, eller be någon välja en annan yta.

Svara innan tiden börjar. Annars går förfrågan ut.

## Spärra en tid {#block}

Ska det städas? Fyll i tiden under ”Boka en tid”, välj ”Ingen: spärra tiden” och sedan ”Spärra tiden”.

## Någon annan äger platsen {#owner}

Kommunen eller någon annan kan ha ett eget bokningssystem för platsen. Finns det ett tillägg för systemet ansluter ni det först under [”Tillägg”](help:club-settings#add-ons). Sedan väljer du systemet på platsens sida, under ”Vem bestämmer över bokningarna?”, och vad varje yta heter där.

Kalendern visar när ägaren säger att platsen är upptagen, men inte vem som har den. Grupperna ber om tider som vanligt och ägaren svarar. Ni kan inte godkänna, spärra eller hyra ut tider där själva.

Tar ägaren tillbaka en tid får den som bad om den en notis. Aktiviteten finns kvar utan plats.

## Aktiviteter utan bokad tid {#unbooked}

En aktivitet bokar sin plats när den sparas. Får gruppen nej, eller avbokar någon tiden, finns aktiviteten kvar utan plats. Då ser du den under ”Aktiviteter utan bokning”, nedanför kalendern. Be gruppen välja en annan tid eller yta.
