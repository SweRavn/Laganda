---
id: change-keys-and-mail-server
title: Change keys and mail server on the server
summary: Change a key to another service, or the server that sends email, without logging in to the server.
guides: operator 36
screens: /ops/secrets
keywords: key, password, api, smtp, email, mail server, sender, secret, env
related: turn-functions-on, operator-console, keep-it-running
updated: 2027-01-01
---

You need “Keys and mail server” for this. Whoever appoints operators can give it to you. Open “Keys and email” in the operators' console.

The page shows whether something is set, where it comes from, when it was changed and by whom. What is saved is never shown, not even a part of it.

Every operator gets a notification and an email about each change. If you get one and none of you made the change, somebody may have taken over a login. Tell whoever runs the server at once.

## Change a key {#key}

Get the new key from the service. Press “Change the key”, paste it and press “Save the key”. It counts within a minute, without a restart.

The key is not tried when you save. Check afterwards that the service works. Do not remove the old one at the service before you have done that.

“Back to .env” deletes what was typed in here. Then the file on the server decides again.

## Change the mail server {#mail}

1. Press “Change the mail server” and fill in the settings you have from whoever runs the mail server.
2. Press “Send a test email”. It goes through the new server to your own email address.
3. Type in the code from the email. It can be used for 15 minutes, and you have five attempts.

Only then is the mail server changed, both for ordinary email and for those about logging in. The server makes the change, which usually takes a minute. The page tells you when it is done. If it does not go through, the old one is used for both, and the page says why.

If no test email comes, nothing is changed.

The server must have a name on the internet. A mail server on your own network is set in .env.

## Undo the change {#back}

The settings before the last change are kept for seven days. Press “Take them back”. After that they are deleted.

## When the mail server cannot be changed {#blocked}

The page says why. Most often the update service on the server is turned off or does not answer. It is needed because the login has its own copy of the mail server, which only that service may change. Whoever runs the server turns it on with **sudo scripts/server-updates.sh on**.

## What cannot be changed here {#server}

The server's own passwords cannot be changed on the page yet. Some keys are always changed on the server, for example those that encrypt data and backups. If they are lost, the data cannot be read again. The page lists them and says where the instructions are.
