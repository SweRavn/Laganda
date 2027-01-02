// SPDX-License-Identifier: AGPL-3.0-only
// What the text editor can hold (P3.28, ADR 0088): exactly our Markdown
// subset, and the way between it and the text that is stored. No React and
// nothing of the page here, so that the app's web view can have the same
// editor (part D).

import {
  type MarkdownBlock,
  type MarkdownInline,
  markdownParts,
  parseMarkdown,
  safeHref,
} from "@laganda/shared/markdown";
import { sameMarkdown, serialiseBlock } from "@laganda/shared/markdown-write";
import type { Node } from "prosemirror-model";
import { Fragment, type Mark, type NodeSpec, Schema, type TagParseRule } from "prosemirror-model";

export interface TextOptions {
  /** Headings can be made; those that a text already has are kept either way. */
  headings: boolean;
  /** The text can have pictures of its own. */
  pictures: boolean;
  /** Settings markers (governing documents) are markers, not text. */
  settings: boolean;
  /**
   * The placeholders of an automatic letter (`{club_name}`), with what each is
   * called: units like the markers. Any other word in braces is text.
   */
  variables?: Readonly<Record<string, string>> | undefined;
}

// --- Placeholders ---------------------------------------------------------------

const variable = (labels: Readonly<Record<string, string>>): NodeSpec => ({
  group: "inline",
  inline: true,
  atom: true,
  attrs: { name: {} },
  labels,
  toDOM: (node) => [
    "span",
    {
      "data-variable": String(node.attrs.name),
      title: `{${String(node.attrs.name)}}`,
      class: "rounded bg-accent-soft px-1 font-medium",
    },
    labels[String(node.attrs.name)] ?? String(node.attrs.name),
  ],
  parseDOM: [
    {
      tag: "span[data-variable]",
      getAttrs: (dom) => {
        const name = dom.getAttribute("data-variable") ?? "";
        return Object.hasOwn(labels, name) && { name };
      },
    },
  ],
});
const labelsOf = (schema: Schema): Readonly<Record<string, string>> | undefined =>
  schema.nodes.variable?.spec.labels as Readonly<Record<string, string>> | undefined;

/** A link to a placeholder, `[words]({item_link})`, is a link once the letter is sent: kept as one. */
const VARIABLE_HOST = "https://variable.invalid/";
const LINKED = /\]\(\{([a-z][a-z0-9_]*)\}\)/gi;
/** The address as it is written, for the writer. */
export const shownAddress = (href: string): string =>
  href.startsWith(VARIABLE_HOST) ? `{${href.slice(VARIABLE_HOST.length)}}` : href;
/** The link to a placeholder that was written as an address; null: it is not one. */
export function variableAddress(
  written: string,
  labels: Readonly<Record<string, string>> | undefined,
): string | null {
  const name = /^\{(\w+)\}$/.exec(written.trim())?.[1];
  return name && labels && Object.hasOwn(labels, name) ? VARIABLE_HOST + name : null;
}
function readable(schema: Schema, source: string): string {
  const labels = labelsOf(schema);
  return labels
    ? source.replace(LINKED, (all, name: string) =>
        Object.hasOwn(labels, name) ? `](${VARIABLE_HOST}${name})` : all,
      )
    : source;
}
const written = (schema: Schema, text: string): string =>
  labelsOf(schema) ? text.replace(/https:\/\/variable\.invalid\/(\w+)/g, "{$1}") : text;

function textNodes(schema: Schema, text: string, marks: readonly Mark[]): Node[] {
  const labels = labelsOf(schema);
  if (!labels) return [schema.text(text, marks)];
  return text
    .split(/(\{[a-z][a-z0-9_]*\})/i)
    .filter(Boolean)
    .map((part) => {
      const name = part.slice(1, -1);
      return part.startsWith("{") && Object.hasOwn(labels, name)
        ? schema.nodes.variable!.create({ name }, null, marks)
        : schema.text(part, marks);
    });
}

/** The looks are those of the page where the text is read (markdown.tsx). */
const HEADING_CLASS: Record<number, string> = {
  1: "text-xl font-semibold",
  2: "text-lg font-semibold",
  3: "font-semibold",
};
const PICTURE_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

const picture: NodeSpec = {
  group: "block",
  atom: true,
  draggable: true,
  attrs: { id: {}, alt: { default: "" } },
  toDOM: (node) => [
    "figure",
    { "data-picture": String(node.attrs.id), "data-alt": String(node.attrs.alt) },
  ],
  parseDOM: [
    {
      tag: "figure[data-picture]",
      getAttrs: (dom) => {
        const id = dom.getAttribute("data-picture") ?? "";
        return PICTURE_ID.test(id) && { id, alt: dom.getAttribute("data-alt") ?? "" };
      },
    },
  ],
};
const setting: NodeSpec = {
  group: "inline",
  inline: true,
  atom: true,
  attrs: { key: {}, value: {} },
  toDOM: (node) => [
    "span",
    {
      "data-setting": String(node.attrs.key),
      title: String(node.attrs.key),
      class: "rounded bg-accent-soft px-1 font-medium",
    },
    String(node.attrs.value),
  ],
  parseDOM: [
    {
      tag: "span[data-setting]",
      getAttrs: (dom) => ({
        key: dom.getAttribute("data-setting") ?? "",
        value: dom.textContent,
      }),
    },
  ],
};
/** What a pasted element looks like, where it says so with a style (readableHtml). */
const looks = (pattern: RegExp): TagParseRule => ({
  tag: "[data-looks]",
  // The element may be a link or italic too.
  consuming: false,
  getAttrs: (dom) => pattern.test(dom.getAttribute("data-looks") ?? "") && null,
});
/**
 * Pasted HTML without its styles and event handlers: the CSP refuses both
 * wherever HTML is read, and says so. The styles are kept as words, since
 * that is how some programs say what is bold.
 */
export const readableHtml = (html: string): string =>
  html.replace(/<[a-z][^>]*>/gi, (tag) =>
    tag.replace(/\sstyle\s*=/gi, " data-looks=").replace(/\son[a-z]+\s*=/gi, " data-gone="),
  );

const list = (tag: "ul" | "ol", className: string): NodeSpec => ({
  group: "block",
  content: "list_item+",
  toDOM: () => [tag, { class: className }, 0],
  parseDOM: [{ tag }],
});

export function schemaFor({
  pictures,
  settings,
  variables,
}: Pick<TextOptions, "pictures" | "settings" | "variables">) {
  return new Schema<string, string>({
    nodes: {
      doc: { content: "block+" },
      paragraph: {
        group: "block",
        content: "inline*",
        toDOM: () => ["p", 0],
        // A row of a table is the best there is for it.
        parseDOM: [{ tag: "p" }, { tag: "tr" }],
      },
      heading: {
        group: "block",
        content: `(text${settings ? " | setting" : ""}${variables ? " | variable" : ""})*`,
        defining: true,
        attrs: { level: { default: 2 } },
        toDOM: (node) => {
          const level = Number(node.attrs.level);
          return [`h${level}`, { "data-level": String(level), class: HEADING_CLASS[level]! }, 0];
        },
        // The largest heading elsewhere is a page's own title.
        parseDOM: [
          {
            tag: "h1, h2, h3, h4, h5, h6",
            getAttrs: (dom) => {
              const own = Number(dom.getAttribute("data-level"));
              const other = /^H[12]$/i.test(dom.nodeName) ? 2 : 3;
              return { level: own >= 1 && own <= 3 ? own : other };
            },
          },
        ],
      },
      bullet_list: list("ul", "list-disc space-y-1 pl-6"),
      ordered_list: list("ol", "list-decimal space-y-1 pl-6"),
      list_item: {
        content: "paragraph",
        defining: true,
        toDOM: () => ["li", 0],
        parseDOM: [{ tag: "li" }],
      },
      ...((pictures ? { picture } : {}) as Record<string, NodeSpec>),
      ...((settings ? { setting } : {}) as Record<string, NodeSpec>),
      ...((variables ? { variable: variable(variables) } : {}) as Record<string, NodeSpec>),
      hard_break: {
        group: "inline",
        inline: true,
        selectable: false,
        toDOM: () => ["br"],
        parseDOM: [{ tag: "br" }],
      },
      text: { group: "inline" },
    },
    marks: {
      link: {
        attrs: { href: {} },
        inclusive: false,
        toDOM: (mark) => ["a", { href: String(mark.attrs.href), class: "underline" }, 0],
        parseDOM: [
          {
            tag: "a[href]",
            getAttrs: (dom) => {
              const href = safeHref(dom.getAttribute("href") ?? "");
              return href !== null && { href };
            },
          },
        ],
      },
      strong: {
        toDOM: () => ["strong", 0],
        parseDOM: [
          // Google Docs puts everything in a <b> that is not bold.
          { tag: 'b[data-looks*="font-weight:normal"]', skip: true },
          { tag: "strong" },
          { tag: "b" },
          looks(/font-weight:\s*(bold|[6-9]00)/i),
        ],
      },
      em: {
        toDOM: () => ["em", 0],
        parseDOM: [{ tag: "em" }, { tag: "i" }, looks(/font-style:\s*italic/i)],
      },
    },
  });
}

// --- From text ------------------------------------------------------------------

function inlineNodes(schema: Schema, nodes: readonly MarkdownInline[], marks: readonly Mark[]) {
  const out: Node[] = [];
  const add = (type: string, attrs?: { href: string }) => {
    const mark = schema.marks[type]!.create(attrs);
    // A link inside a link: the outer one leads.
    return type === "link" && marks.some((m) => m.type === mark.type)
      ? marks
      : mark.addToSet(marks);
  };
  for (const n of nodes) {
    if (n.type === "text") out.push(...textNodes(schema, n.text, marks));
    else if (n.type === "break") out.push(schema.nodes.hard_break!.create(null, null, marks));
    else if (n.type === "setting") {
      const { key, value } = n;
      out.push(schema.nodes.setting!.create({ key, value }, null, marks));
    } else
      out.push(
        ...inlineNodes(
          schema,
          n.children,
          n.type === "link" ? add("link", { href: n.href }) : add(n.type),
        ),
      );
  }
  return out;
}

function nodeOf(schema: Schema, block: MarkdownBlock): Node {
  const paragraph = (nodes: readonly MarkdownInline[]) =>
    schema.nodes.paragraph!.create(null, inlineNodes(schema, nodes, []));
  switch (block.type) {
    case "paragraph":
      return paragraph(block.children);
    case "heading":
      return schema.nodes.heading!.create(
        { level: block.level },
        inlineNodes(schema, block.children, []),
      );
    case "picture":
      return schema.nodes.picture!.create({ id: block.id, alt: block.alt });
    case "list":
      return schema.nodes[block.ordered ? "ordered_list" : "bullet_list"]!.create(
        null,
        block.items.map((item) => schema.nodes.list_item!.create(null, paragraph(item))),
      );
  }
}

const optionsOf = (schema: Schema) => ({
  pictures: Boolean(schema.nodes.picture),
  settings: Boolean(schema.nodes.setting),
});
/** A picture at an end leaves no place for the cursor: an empty paragraph, which is not stored. */
function withPlace(schema: Schema, nodes: readonly Node[]): Fragment {
  const empty = () => schema.nodes.paragraph!.create();
  const isPicture = (node: Node | undefined) => node?.type.name === "picture";
  return Fragment.from([
    ...(nodes.length === 0 || isPicture(nodes[0]) ? [empty()] : []),
    ...nodes,
    ...(isPicture(nodes.at(-1)) ? [empty()] : []),
  ]);
}

/** Text as nodes, for what is pasted. */
export const nodesOf = (schema: Schema, source: string): Fragment =>
  Fragment.from(
    parseMarkdown(readable(schema, source), optionsOf(schema)).map((block) =>
      nodeOf(schema, block),
    ),
  );

/** What is written as one unit, a marker or a placeholder; null: it is only text. */
export function unitOf(schema: Schema, source: string): Node | null {
  const inside = nodesOf(schema, source).firstChild;
  const unit = inside?.childCount === 1 ? inside.firstChild! : null;
  return unit && ["setting", "variable"].includes(unit.type.name) ? unit : null;
}

/** The text as a document, and how to write that document as text again. */
export function documentOf(
  schema: Schema,
  source: string,
): { doc: Node; write: (doc: Node) => string } {
  const text = readable(schema, source.replace(/\r\n?/g, "\n"));
  const parts = markdownParts(text, optionsOf(schema));
  const nodes = parts.map((part) => nodeOf(schema, part.block));
  const doc = schema.nodes.doc!.create(null, withPlace(schema, nodes));
  const places = new Map(nodes.map((node, i) => [node, i]));
  const end = text.slice(parts.reduce((n, p) => n + p.before.length + p.text.length, 0));
  return {
    doc,
    // What nobody has changed is written as it was, to the byte.
    write(now) {
      if (now.eq(doc)) return source;
      let out = "";
      let before = -1;
      now.forEach((node) => {
        const place = places.get(node) ?? -1;
        const part = parts[place];
        const words = part?.text ?? serialiseBlock(blockOf(node), optionsOf(schema));
        if (!words) return;
        const follows = part && place === before + 1;
        out += (follows ? part.before : out ? "\n\n" : "") + words;
        before = part ? place : -2;
      });
      return written(schema, before === parts.length - 1 ? out + end : out);
    },
  };
}

// --- To text --------------------------------------------------------------------

function inlinesOf(node: Node): MarkdownInline[] {
  const out: MarkdownInline[] = [];
  node.forEach((child) => {
    const { type, attrs } = child;
    let inline: MarkdownInline;
    if (child.isText) inline = { type: "text", text: child.text! };
    else if (type.name === "setting")
      inline = { type: "setting", key: String(attrs.key), value: String(attrs.value) };
    else if (type.name === "variable") inline = { type: "text", text: `{${String(attrs.name)}}` };
    else inline = { type: "break" };
    for (const mark of child.marks) {
      inline =
        mark.type.name === "link"
          ? { type: "link", href: String(mark.attrs.href), children: [inline] }
          : { type: mark.type.name as "strong" | "em", children: [inline] };
    }
    out.push(inline);
  });
  return out;
}

function blockOf(node: Node): MarkdownBlock {
  switch (node.type.name) {
    case "picture":
      return { type: "picture", id: String(node.attrs.id), alt: String(node.attrs.alt) };
    case "heading":
      return {
        type: "heading",
        level: node.attrs.level as 1 | 2 | 3,
        children: inlinesOf(node),
      };
    case "bullet_list":
    case "ordered_list": {
      const items: MarkdownInline[][] = [];
      node.forEach((item) => items.push(inlinesOf(item.firstChild!)));
      return { type: "list", ordered: node.type.name === "ordered_list", items };
    }
    default:
      return { type: "paragraph", children: inlinesOf(node) };
  }
}

/** Whether two documents read the same once they are stored. */
export function readsTheSame(a: Node, b: Node): boolean {
  const blocks = (doc: Node) => {
    const out: MarkdownBlock[] = [];
    doc.forEach((node) => void out.push(blockOf(node)));
    return out;
  };
  return sameMarkdown(blocks(a), blocks(b));
}
