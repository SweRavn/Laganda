# Säkerhetskopia för småapparnas server, steg för steg

Varje natt efter klockan 02 (UTC) skickar servern en krypterad kopia av
turneringarna och övningsbankerna, med bilder, till en lagringsyta hos en annan
leverantör. Servern kan bara lägga dit kopior: inte läsa, ändra eller radera dem.
Feedback följer inte med, eftersom allt där ska vara borta efter tio dagar.

Du behöver en egen dator med Docker och git. Räkna med att göra allt i följd.

## 1. Lagringsytan

Hos en **annan** leverantör än serverns, i en region inom EU:

1. Skapa en privat lagringsyta (S3) med **versioner** och **objektlås** påslagna.
   Objektlåset kan ofta bara slås på när ytan skapas.
2. Ställ in låsets standardtid till **28 dagar**, i läget "compliance" om det finns.
3. Lägg in två regler för automatisk radering:

   | Börjar med  | Radera efter | Radera äldre versioner efter |
   | ----------- | ------------ | ---------------------------- |
   | `runs/`     | 28 dagar     | 1 dag                        |
   | `pictures/` | 58 dagar     | 1 dag                        |

   Bilderna måste ligga längre: de skickas i sin helhet en gång i månaden, och
   månadens sista kopia behöver dem i fyra veckor till. Sidorna lovar att allt är
   borta efter högst 60 dagar, så höj inte siffrorna.

4. Skapa **två** åtkomstnycklar som bara gäller den här ytan:
   - **serverns**: får bara lägga till (`s3:PutObject`), inget annat
   - **din egen**: får bara läsa och lista (`s3:GetObject`, `s3:GetObjectVersion`,
     `s3:ListBucket`, `s3:ListBucketVersions`)

## 2. Krypteringsnycklarna, på din egen dator

```sh
git clone https://github.com/SweRavn/Laganda.git
cd Laganda/experiments/tournament/backup
./read.sh keys ~/laganda-kopia-1.txt
./read.sh keys ~/laganda-kopia-2.txt
```

Varje kommando visar en **publik** nyckel som börjar med `age1`. Spara de två raderna.
Filerna är de **privata** nycklarna. Lägg den ena i lösenordshanteraren och den andra
på ett annat ställe, till exempel ett USB-minne som ligger inlåst. De ska aldrig till
servern. Tappar du båda kan ingen läsa kopiorna.

## 3. Servern

Lägg till i `.env` i `experiments/tournament/server` (med en texteditor, så att
nyckeln inte hamnar i kommandohistoriken):

```
COMPOSE_PROFILES=backup
BACKUP_S3_ENDPOINT=<lagringsytans adress>
BACKUP_S3_REGION=<regionen>
BACKUP_S3_BUCKET=<ytans namn>
BACKUP_S3_ACCESS_KEY_ID=<serverns nyckel>
BACKUP_S3_SECRET_ACCESS_KEY=<serverns hemliga nyckel>
BACKUP_RECIPIENTS=<första publika nyckeln>,<andra publika nyckeln>
```

Starta och gör den första kopian:

```sh
chmod 600 .env
docker compose up -d --build
docker compose exec backup apps-backup write
```

Den sista raden ska sluta med antal filer, bilder och byte. Säger den att något
nekas: kontrollera adress, region och nyckel. Kräver leverantören att ytans namn
står i sökvägen, lägg till `BACKUP_S3_PATH_STYLE=true`.

Kontrollera att servern **inte** får läsa. Det här ska sluta med att den nekas:

```sh
docker compose exec backup apps-backup list
```

## 4. Prova att läsa tillbaka, på din egen dator

Gör filen `reader.env` i `Laganda/experiments/tournament/backup`, med **din egen**
nyckel från steg 1 (git tar inte med filen):

```
BACKUP_S3_ENDPOINT=<samma som ovan>
BACKUP_S3_REGION=<samma som ovan>
BACKUP_S3_BUCKET=<samma som ovan>
BACKUP_S3_ACCESS_KEY_ID=<din egen nyckel>
BACKUP_S3_SECRET_ACCESS_KEY=<din egen hemliga nyckel>
```

```sh
BACKUP_KEY=~/laganda-kopia-1.txt ./read.sh check
BACKUP_KEY=~/laganda-kopia-2.txt ./read.sh check
```

Båda ska svara `OK` med hur gammal kopian är och hur många turneringar,
övningsbanker och bilder den har. Gör om det några gånger om året.

## 5. Få ett larm om kopiorna slutar

`https://<serverns namn>/healthz/backup` visar när den senaste kopian gjordes. Den
svarar 200 när allt är bra och 503 när kopian är äldre än 26 timmar. Låt en tjänst
som bevakar webbplatser titta där varje timme och meddela dig när svaret inte är 200.

## Om servern går förlorad

1. På din egen dator:

   ```sh
   BACKUP_KEY=~/laganda-kopia-1.txt ./read.sh fetch ~/aterstallt
   ```

   Misstänker du intrång: välj en kopia från tiden före det. `./read.sh list` visar
   dem, och `./read.sh fetch ~/aterstallt <kopian>` hämtar den. Kan någon ha skrivit
   över den, sätt också `BACKUP_AS_OF=2026-12-31T04:00:00Z` (en tid strax efter kopian).

2. Sätt upp den nya servern enligt [README](../README.md#on-a-server), stoppa apparna
   och lägg in datan. Från din egen dator:

   ```sh
   ssh <servern> 'cd Laganda/experiments/tournament/server && docker compose stop tournament'
   tar -c -f - -C ~/aterstallt/data . | ssh <servern> 'cd Laganda/experiments/tournament/server && docker compose run --rm -T --no-deps tournament tar -x -f - -C /data'
   ssh <servern> 'cd Laganda/experiments/tournament/server && docker compose up -d'
   ```

3. Alla länkar fungerar som förut om servern har samma namn. Det som skrevs efter
   kopian saknas. En övningsbank som raderades efter kopian är tillbaka och måste
   raderas igen.
4. Radera `~/aterstallt`.
