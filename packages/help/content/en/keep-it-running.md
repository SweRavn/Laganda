---
id: keep-it-running
title: How to keep the service running
summary: Failed jobs, backups, automations that misbehave, and a database that gets slow.
guides: operator 30
screens: /ops/jobs, /ops/updates, /ops/vulnerabilities, /ops/applets, /ops/backups, /ops/database, /ops/statistics, /ops/hosting
keywords: jobs, errors, backup, database, automation, slow, statistics, load, disk, memory, update, restart, vulnerability, library
related: operator-console
updated: 2027-01-01
---

You need “Maintenance” for this.

## Jobs that have failed {#jobs}

Emails, reminders and cleaning are done by jobs in the background. Each job tries several times. Under “Failed” are those that have given up, grouped by cause.

1. Fix the cause first. If it says “a service could not be reached”, for example, that service must be started.
2. Choose “Run again”.
3. Is the job no longer needed? Choose “Drop”. It is then never done.

Emails and push notifications that were not sent in the last week are on the same page. “Send again” sends them once more.

Under “Scheduled jobs” you see when each job ran. If many lines say “Has not run on time”, the background jobs have probably stopped.

## Update the server {#updates}

At the top of “Updates” it says whether the server is up to date, and what there is to do otherwise. Then come the version of {product}, the services, the machine and the pause. You update the version in the app too, under “Settings” and “Updates of the server”. There you also see what is waiting on the machine.

The test server updates itself. A new version is ready to use here once the test server has run it for a week.

1. Read what is new in the version.
2. Choose the version's button and then “Update now”. You need to have logged in recently with two-step verification.
3. Wait. The server makes a backup and is then away for a short while.

If it does not work, the previous version comes back by itself. You get a notification in the app either way.

> Choose an urgent update only when the version fixes a security problem that cannot wait. Write which problem it is.

### Approval with a passkey {#approval}

A server can be set to take only a version that somebody has approved with their passkey. The button is then “Approve and update”, and you confirm with your fingerprint, face or PIN. The approval is for that version only, for one hour.

Under “Approval with a passkey” you see which keys count. That is also where you make a new one. It counts only once somebody with root has added it on the server itself. Have at least two, on different devices.

## The services, the machine and a restart {#machine}

The services are the database, the web server and the rest that {product} runs with. They get security updates once a week. The machine is the server itself with its system.

- “Get security updates now” does the week's run at once. Each service is away for a few seconds.
- “Install the machine's updates” installs the packages that are waiting. The services may be slow for a while.
- “Restart the server” means that {product} cannot be reached for some minutes, by anybody. Choose a time when few use it. You may restart also when it is not needed.
- “Pause updates” stops everything until somebody ends the pause.

Each button says what it means before you confirm. Write why, and have logged in recently with two-step verification. The page then shows each step. During a restart the server does not answer. Leave the page open, it comes back by itself.

If a button is missing, the page says why, and what to do instead. If it says that this is not turned on on the server, somebody with root needs to run the command that is shown. A pause set on the server itself is only ended there. Docker's packages are always installed by hand on the server.

The latest runs are at the bottom. “Details” shows a line from the server's log, in English.

## Known vulnerabilities {#vulnerabilities}

Every night the server compares the libraries it runs with the open list of known vulnerabilities. A library is ready-made code that {product} is built with. The comparison is made on the server, and nothing about the server is sent.

Under “Known vulnerabilities” you see when the server last looked and what it found.

- Under “May matter” are serious and critical vulnerabilities in libraries that run on the server and that we have not judged harmless. You get a notification about each of them, once.
- Under “The others” is the rest: what is less serious, is only in the app or in the tools we build with, or that we have judged harmless. Choose “Show the others”. The reason is written at each judgement.

At each vulnerability it says whether there is a fixed version of the library. You do nothing on this page. A fix comes with a new version of {product}, which you install under “Updates”.

Did the check not work? Then it says why, and from when what you see is. The server tries again the next night. If it says the same several days in a row, the server probably cannot reach the internet.

Do you not want the server to fetch the list? Turn off “Check for known vulnerabilities” under “Functions”. The page then goes away.

The page is only about the libraries in {product}. The database, the other services and the machine get their security updates separately.

## Automations that misbehave {#automations}

Under “The clubs’ automations” you see how often each automation fails. Choose “Pause for everyone” if one causes trouble. The clubs see that it is paused.

When the fault is fixed, choose “Allow again”. Each club then turns its own on.

## Backups {#backups}

Under “Backups” you see when each part was last copied and when a copy was last restored as a trial. Making a copy or restoring one is done on the server.

> A copy nobody has tried to restore is a copy nobody knows anything about. Do a trial restore if the page says it was long ago.

## The database {#database}

Under “Database” you see what takes the most time. The statements are shown without values, so there are no personal details here. Most of it is for those who develop {product}. Pass it on when a statement has become much slower.

If the disk is filling up, the server needs more space.

## Statistics {#statistics}

Under “Statistics” you see how the server is doing and how much {product} is used: processor, memory, disk and data in and out over time, how many clubs and people there are here, how many are active and log in per day, whether they use the web, iPhone or Android, and which functions they use.

Choose 24 hours, 14 days, 90 days or 3 years. Under each picture there is “Show as a table” with the same figures.

Under “What is used” you see the most and least used functions. “Show all functions” shows the rest. Under “Where somebody presses again and again” there are buttons that have been pressed at least three times in a row without anything happening. Something is often broken or hard to understand there.

- Those numbers are rounded down to whole fives.
- Only pages behind the login are counted, never the operator console. Whoever has asked their browser not to be followed is not counted.
- This is counted only while “Statistics of what is used” is on under “Functions”. What must be done first is said there too. [How to turn a function on](help:turn-functions-on#change)

- Everything is a sum. No person and no club can be seen in them.
- A number under five is shown as “fewer than 5”.
- At the top it says in words when the disk or the memory is running out. The server then needs more room.

Does it say that the figures come from {product} and not from the server itself? Then data in and out is missing, and the disk is only the one {product} lies on. Whoever runs the server turns on the server's own figures on the server itself. It is the same service that looks after the updates, and how it is done is in the operations documentation, in the section about statistics.

## Who runs the service {#hosting}

At the bottom of every page it can say who runs {product} here: a name, a link, a short text and a logo. Change it under “Who runs the service”. If you leave the fields empty, nothing shows.
