---
id: keep-it-running
title: How to keep the service running
summary: Failed jobs, backups, automations that misbehave, and a database that gets slow.
guides: operator 30
screens: /ops/jobs, /ops/updates, /ops/applets, /ops/backups, /ops/database, /ops/statistics, /ops/hosting
keywords: jobs, errors, backup, database, automation, slow, statistics, load, disk, memory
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

Under “Updates” you see which version the server and the test server run. The same is in the app under “Settings” and “Updates of the server”.

The test server updates itself. A new version is ready to use here once the test server has run it for a week.

1. Read what is new in the version.
2. Choose the version's button and then “Update now”. You need to have logged in recently with two-step verification.
3. Wait. The server makes a backup and is then away for a short while.

If it does not work, the previous version comes back by itself. You get a notification in the app either way.

> Choose an urgent update only when the version fixes a security problem that cannot wait. Write which problem it is.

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

Under “Statistics” you see how the server is doing and how much {product} is used: processor, memory, disk and data in and out over time, how many clubs and people there are here, how many are active and log in per day, and whether they use the web, iPhone or Android.

Choose 24 hours, 14 days, 90 days or 3 years. Under each picture there is “Show as a table” with the same figures.

- Everything is a sum. No person and no club can be seen in them.
- A number under five is shown as “fewer than 5”.
- At the top it says in words when the disk or the memory is running out. The server then needs more room.

Does it say that the figures come from {product} and not from the server itself? Then data in and out is missing, and the disk is only the one {product} lies on. Whoever runs the server turns on the server's own figures on the server itself. It is the same service that looks after the updates, and how it is done is in the operations documentation, in the section about statistics.

## Who runs the service {#hosting}

At the bottom of every page it can say who runs {product} here: a name, a link, a short text and a logo. Change it under “Who runs the service”. If you leave the fields empty, nothing shows.
