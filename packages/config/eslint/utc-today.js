// SPDX-License-Identifier: AGPL-3.0-only

const GETTERS = new Set([
  "getUTCFullYear",
  "getUTCMonth",
  "getUTCDate",
  "getUTCDay",
  "getFullYear",
  "getMonth",
  "getDate",
  "getDay",
]);
const CLOCK_NAMES = new Set(["now", "today"]);

/** `now`, `today`, `now()`, `this.now()`, `Date.now()`. */
function readsClock(node) {
  if (node.type === "Identifier") return CLOCK_NAMES.has(node.name);
  if (node.type !== "CallExpression") return false;
  const { callee } = node;
  if (callee.type === "Identifier") return callee.name === "now";
  return (
    callee.type === "MemberExpression" &&
    !callee.computed &&
    callee.property.type === "Identifier" &&
    (callee.property.name === "now" ||
      (callee.property.name === "getTime" && readsClock(callee.object)))
  );
}

/** The clock, or the clock some days from now (`now + 7 * DAY`). */
function fromClock(node) {
  if (node.type === "BinaryExpression" && (node.operator === "+" || node.operator === "-")) {
    return fromClock(node.left) || fromClock(node.right);
  }
  return readsClock(node);
}

/** An instant read from the clock: `new Date()`, `new Date(Date.now() + …)`, `now`, `this.now()`. */
function isNow(node) {
  if (node.type === "NewExpression") {
    return (
      node.callee.type === "Identifier" &&
      node.callee.name === "Date" &&
      (node.arguments.length === 0 || (node.arguments.length === 1 && fromClock(node.arguments[0])))
    );
  }
  return readsClock(node);
}

const methodOf = (node) =>
  node.type === "CallExpression" &&
  node.callee.type === "MemberExpression" &&
  !node.callee.computed &&
  node.callee.property.type === "Identifier"
    ? { name: node.callee.property.name, object: node.callee.object }
    : null;

/**
 * "Today", this month or this year is a day where the club is (CLAUDE.md
 * rule 8), never the date of the clock in UTC or in the server's own zone:
 * between midnight and 01:00 in Sweden (02:00 in summer) the UTC date is
 * still yesterday, and on New Year's night the year is last year's. Ages,
 * due dates and the fiscal year went wrong that way.
 *
 * Reported: `new Date().toISOString().slice(0, 10)` (or 4, or 7) and
 * `new Date().getUTCFullYear()` and their like, where the date comes from
 * the clock. Arithmetic on a date that is already a day
 * (`new Date(`${day}T00:00:00Z`)`) is not.
 *
 * @type {import("eslint").Rule.RuleModule}
 */
export const noUtcToday = {
  meta: {
    type: "problem",
    docs: { description: "Today is the club's day, not the clock's UTC date (CLAUDE.md rule 8)" },
    schema: [],
    messages: {
      today:
        "The clock's date in UTC (or the server's zone) is not today where the club is: use localDate(now, club.timeZone) from @laganda/shared (the web: clubToday(clubId); the API without a club: defaultToday()).",
    },
  },
  create(context) {
    return {
      CallExpression(node) {
        const call = methodOf(node);
        if (!call) return;
        if (GETTERS.has(call.name) && node.arguments.length === 0 && isNow(call.object)) {
          context.report({ node, messageId: "today" });
          return;
        }
        if (call.name !== "slice" && call.name !== "split" && call.name !== "substring") return;
        const inner = methodOf(call.object);
        if (inner?.name !== "toISOString" || !isNow(inner.object)) return;
        const [first, second] = node.arguments;
        const day =
          call.name === "split"
            ? first?.type === "Literal" && first.value === "T"
            : first?.type === "Literal" &&
              first.value === 0 &&
              second?.type === "Literal" &&
              [4, 7, 8, 10].includes(second.value);
        if (day) context.report({ node, messageId: "today" });
      },
    };
  },
};
