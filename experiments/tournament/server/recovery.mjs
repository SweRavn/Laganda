// SPDX-License-Identifier: AGPL-3.0-only
// Links by e-mail, for all the small apps. Whoever made something writes an
// address there, and gets the links sent to it at once. Later the same address,
// written on any start page, gets the links to everything it belongs to.
import { scryptSync } from "node:crypto";
import { readFileSync } from "node:fs";

import { allow, log, parseObject, problem, readBytes, send } from "./http.mjs";
import { cleanAddress } from "./mail.mjs";

const HOUR = 3600_000;
export const MAIL_LIMITS = {
  /** Asked for from one address on the net, sent to one mailbox, and sent all together. */
  askedPerHour: 10,
  perBoxAndHour: 6,
  perHour: 200,
};
/** What is kept: enough to know the address again, and a hint ("a…@example.se"). Never the address. */
const markOf = (address) => scryptSync(address, "laganda-traning", 32).toString("base64");
const hintOf = (address) => address[0] + "…" + address.slice(address.indexOf("@"));
/**
 * Names are somebody's own words, and go to an address they chose: they must
 * not become a link in the e-mail.
 */
const inMail = (name) =>
  String(name ?? "")
    .replace(/[\s./:@\\]+/g, " ")
    .trim()
    .slice(0, 80) || "Utan namn";

const form = readFileSync(new URL("recover.html", import.meta.url), "utf8");

/**
 * `mail` is from mail.mjs, or null: then nothing about e-mail is shown.
 * What an app sends is a list of { name, links: [[who it is for, path]] }.
 */
export function createRecovery({ mail = null, site = "", limits = {} } = {}) {
  const max = { ...MAIL_LIMITS, ...limits };
  /** { name, path, find(mark) -> what belongs to the address } */
  const apps = [];

  const mayMail = (mark) =>
    allow("mail", mark, max.perBoxAndHour, HOUR) && allow("mail", "all", max.perHour, HOUR);
  const mailLinks = (to, why, all) =>
    mail.send({
      to,
      subject: "Dina länkar i Lagandas småappar",
      text: [
        why,
        ...all.map(({ app, name, links }) =>
          [
            `${app.name}: ${inMail(name)}`,
            ...links.map(([about, path]) => `${about}:\n${site}${path}`),
          ].join("\n\n"),
        ),
        "Den som har en länk kommer in utan lösenord. Skicka därför inte det här mejlet vidare.",
        "Har du inte bett om det här? Då kan du ta bort mejlet.",
      ].join("\n\n"),
    });
  async function addressIn(req, ip) {
    if (!mail) throw Object.assign(new Error("No e-mail here"), { status: 404 });
    if (!allow("mail-asked", ip, max.askedPerHour, HOUR))
      throw Object.assign(new Error("Too many e-mails"), { status: 429 });
    const address = cleanAddress(parseObject(await readBytes(req, 4096)).email);
    if (!address) throw Object.assign(new Error("Not an e-mail address"), { status: 400 });
    return address;
  }

  return {
    on: mail !== null,
    add: (app) => apps.push(app),

    /**
     * Sends the links to the address in the request, and gives what the app keeps:
     * { mark, hint }. Null when it did not leave (and has been answered), so that
     * a mistyped address shows.
     */
    async set(req, res, ip, app, item) {
      const address = await addressIn(req, ip);
      const mark = markOf(address);
      if (!mayMail(mark)) return (problem(res, 429, "Too many e-mails"), null);
      const why = `Den här adressen är nu återställningsadress för ${inMail(item.name)} i Laganda ${app.name}. Tappar du bort länkarna kan du be om dem igen längst ner på ${site}${app.path}`;
      try {
        await mailLinks(address, why, [{ app, ...item }]);
      } catch (e) {
        log("could not send e-mail", { app: app.path, error: e?.message });
        return (problem(res, 502, "The e-mail could not be sent"), null);
      }
      return { mark, hint: hintOf(address) };
    },

    /** The answer is the same whether the address is known here or not. */
    async recover(req, res, ip) {
      const address = await addressIn(req, ip);
      const mark = markOf(address);
      const all = apps.flatMap((app) => app.find(mark).map((item) => ({ app, ...item })));
      send(res, 202, {});
      if (!all.length || !mayMail(mark)) return;
      await mailLinks(address, "Här är länkarna som du bad om.", all.slice(0, 50)).catch((e) =>
        log("could not send e-mail", { error: e?.message }),
      );
    },

    /** A page with the parts about e-mail, or without them. */
    page: (html) =>
      String(html)
        .replace("<!-- recover -->", () => (mail ? form : ""))
        .replace(/<!-- mail -->([\s\S]*?)<!-- \/mail -->/g, (_, part) => (mail ? part : "")),
  };
}
