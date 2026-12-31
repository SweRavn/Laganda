# Säkerhetskopia för småapparnas server

Varje natt efter klockan 02 (UTC) kopieras turneringarna och övningsbankerna, med
bilder, till mappen `/var/backups/laganda-apps` på samma server. Kopiorna är
skrivskyddade: de ägs av root, filerna går bara att läsa och apparna kommer inte åt
mappen, så ett fel i en app kan inte ändra eller radera dem. Ingen nyckel behövs. De raderas efter 28 dagar. Feedback följer inte med, eftersom allt där ska
vara borta efter tio dagar.

**Det här skyddar inte mot** att servern eller dess disk går förlorad, eller mot
någon som tagit över hela servern. Då försvinner kopiorna också.

Kommandona körs på servern, i mappen `Laganda/experiments/tournament/server`.

## Slå på

Behövs bara en gång. Sedan följer den med i
[uppdateringarna](../server/UPPDATERA.sv.md).

```sh
git pull
docker compose up -d --build
docker compose logs backup
```

Loggen visar den första kopian och hur många filer den har.
`https://<serverns namn>/healthz/backup` visar när den senaste gjordes och svarar 503 om
den är äldre än 26 timmar.

## Lägga tillbaka

```sh
docker compose run --rm backup list
docker compose stop tournament
docker compose run --rm backup restore <kopian>
docker compose start tournament
```

Skriv `restore <kopian> <id>` för att bara lägga tillbaka en turnering eller en
övningsbank. Id:t är den långa koden i länkens adress, före `#`. Det som finns nu
kopieras först, så det går att ångra. Turneringar och övningsbanker som inte finns i
kopian lämnas orörda.
