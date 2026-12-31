# Uppdatera småapparnas server

Servern kan hämta nya versioner själv, eller så gör du det för hand. Kommandona
körs på servern, i mappen `Laganda/experiments/tournament/server`.

## För hand

```sh
git pull
docker compose up -d --build
```

## Slå på automatiska uppdateringar

```sh
git pull
sudo apt install -y jq
docker compose up -d --build
sudo ./auto-update.sh on
./auto-update.sh status
```

`on` svarar "On: looks every ten minutes". `status` visar vilken version som körs,
när servern tittar nästa gång och hur de senaste uppdateringarna gick.

- Var tionde minut tittar servern efter ändringar i småapparna på `main`. Den hämtar
  dem först när alla kontroller på GitHub är gröna.
- Svarar den nya versionen inte inom en minut startas den förra igen, och den nya
  prövas inte en gång till.
- Apparna är borta några sekunder vid varje uppdatering.
- Du får ingen notis om hur det gick: se `status`.
- Bara det som redan körs uppdateras. [Säkerhetskopian](../backup/GUIDE.sv.md) startar
  du därför för hand första gången. Sedan följer den med.

## Före och efter en turnering

```sh
./auto-update.sh hold      # pausa
./auto-update.sh release   # slå på igen
```

## Stänga av

```sh
sudo ./auto-update.sh off
```

## Om det inte fungerar

De flesta fel syns först när servern försöker uppdatera:

```sh
journalctl -u laganda-tournament-update
```

| Meddelande                             | Gör så här                                                                                                                                                 |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `may not use Docker`                   | Den som äger mappen saknar rätt till Docker: `sudo usermod -aG docker <användaren>`, logga ut och in och kör `on` igen                                     |
| `jq is not installed`                  | `sudo apt install -y jq`                                                                                                                                   |
| `the checkout has local changes`       | En fil är ändrad för hand: `git status` visar vilken. `.env` räknas inte                                                                                   |
| `the checkout is not on the branch main` | `git switch main`                                                                                                                                        |
| `nothing runs here`                    | Starta först för hand: `docker compose up -d --build`                                                                                                      |
| `it moves the data: update by hand`    | Versionen ändrar var datan ligger. Läs vad som ändrats innan du uppdaterar för hand                                                                        |
