// SPDX-License-Identifier: AGPL-3.0-only
// A field for a text with formatting (P3.28 part D, ADR 0088). It is a plain
// text field until the page with the editor is there (text-editor-page.tsx),
// and it stays one when the page cannot start and for those who use a screen
// reader: writing never waits for anything. The text is the app's, in
// Markdown; the page only writes in it.
import { linkAddress } from "@laganda/editor/links";
import type { AppMessage, PageMessage, Tool } from "@laganda/editor/messages";
import { pictureReferences } from "@laganda/shared";
import { pictureLine } from "@laganda/shared/markdown-write";
import { Image } from "expo-image";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Pressable, useWindowDimensions, View } from "react-native";
import Svg, { Path } from "react-native-svg";
import { useLocale, useTranslations } from "use-intl";

import { useTheme } from "../theme.ts";
import { Field, TextField, useTyped } from "./form.tsx";
import { Markdown } from "./markdown.tsx";
import { Text, TextInput } from "./text.tsx";
import { EditorPage, type EditorPageHandle } from "./text-editor-page.tsx";
import { pageImage } from "./text-pictures.ts";
import { Body, Button, LinkButton, Muted, useReveal } from "./ui.tsx";

export interface KnownPicture {
  id: string;
  /** What it shows, when that is said beside the picture and not in the text. */
  alt: string;
  /** Where the phone has it, or can fetch it; null: not to be shown yet. */
  uri: string | null;
}
export interface FieldPictures {
  /** Those that this text may have. */
  known: readonly KnownPicture[];
  max: number;
  /** What to think of before a picture is chosen. */
  rule: string;
  /** Takes or chooses one and keeps it: its ID. Null: they are added elsewhere, with what they show. */
  add: ((from: "camera" | "library") => Promise<string | null>) | null;
}

const MIN_HEIGHT = 160;
const ICONS = {
  bullets: "M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01",
  numbers: "M10 6h10M10 12h10M10 18h10M4 4l1.5-.5V8M3.5 15a1.5 1.5 0 1 1 2.6 1L3.5 20h3",
  link: "M10 14a4 4 0 0 0 5.7 0l3.6-3.6a4 4 0 0 0-5.7-5.7L12 6.3M14 10a4 4 0 0 0-5.7 0l-3.6 3.6a4 4 0 0 0 5.7 5.7L12 17.7",
  picture: "M4 5h16v14H4zM4 16l4.5-4.5 4 4L16 12l4 4M15.5 8.5h.01",
  undo: "M8 5 4 9l4 4M4 9h10a5 5 0 0 1 0 10h-3",
  redo: "m16 5 4 4-4 4M20 9H10a5 5 0 0 0 0 10h3",
} as const;

/** Whether a screen reader is on, also when that changes. */
function useScreenReader(): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    let here = true;
    void AccessibilityInfo.isScreenReaderEnabled().then((is) => {
      if (here) setOn(is);
    });
    const listening = AccessibilityInfo.addEventListener("screenReaderChanged", setOn);
    return () => {
      here = false;
      listening.remove();
    };
  }, []);
  return on;
}

type Status = Extract<PageMessage, { type: "status" }>;
type Asked =
  | { what: "link"; link: { href: string; text: string } }
  | { what: "picture"; chosen: { id: string; alt: string } | null };

export function TextEditorField({
  label,
  name,
  value,
  onChange,
  maxLength,
  hint,
  plainHint,
  error,
  headings = false,
  pictures = null,
}: {
  label: string;
  name: string;
  value: string;
  onChange: (value: string) => void;
  maxLength: number;
  hint?: string | undefined;
  /** How the signs are written: only where they are seen. */
  plainHint: string;
  error?: string | undefined;
  headings?: boolean;
  pictures?: FieldPictures | null;
}) {
  const t = useTranslations();
  const theme = useTheme();
  const locale = useLocale();
  const window = useWindowDimensions();
  const reveal = useReveal();
  const reader = useScreenReader();
  const page = useRef<EditorPageHandle>(null);
  const [typed, type] = useTyped(value, onChange, (text) =>
    page.current?.say({ type: "text", text }),
  );
  const [lost, setLost] = useState(false);
  const [started, setStarted] = useState(false);
  // While somebody writes in the plain field, it is not exchanged under the fingers.
  const [writing, setWriting] = useState(false);
  const [rich, setRich] = useState(false);
  const [status, setStatus] = useState<Pick<Status, "pressed" | "disabled">>({
    pressed: {},
    disabled: {},
  });
  const [height, setHeight] = useState(MIN_HEIGHT);
  const [tooLong, setTooLong] = useState(false);
  const [asked, setAsked] = useState<Asked | null>(null);
  const [preview, setPreview] = useState(false);
  const frame = useRef<View>(null);

  const plain = lost || reader;
  useEffect(() => {
    if (plain) {
      setRich(false);
      setStarted(false);
      setAsked(null);
    } else if (started && !writing) setRich(true);
  }, [plain, started, writing]);

  // --- What the page is told --------------------------------------------------------
  const size = Math.min(80, Math.max(8, theme.type.body * window.fontScale));
  const { fg, bg, muted, border, accent, accentSoft } = theme.colors;
  const look = { dark: theme.dark, size, fg, bg, muted, border, accent, accentSoft };
  const lookKey = JSON.stringify(look);
  useEffect(() => {
    if (started) page.current?.say({ type: "look", look });
  }, [started, lookKey]);

  useEffect(() => {
    // What was written in the plain field while the page began.
    if (rich) page.current?.say({ type: "text", text: typed });
  }, [rich]);

  const known = pictures?.known ?? [];
  // Only those in the text are made small, when they come into it.
  const small = useRef(new Map<string, string>());
  const [, setMade] = useState(0);
  const inText = pictures ? pictureReferences(typed).map((p) => p.id) : [];
  const wanted = known.filter((p) => p.uri && inText.includes(p.id) && !small.current.has(p.id));
  const wantedKey = wanted.map((p) => p.id).join();
  useEffect(() => {
    if (!started || wanted.length === 0) return;
    let here = true;
    void (async () => {
      for (const { id, uri } of wanted) {
        const image = await pageImage(uri!);
        if (!here) return;
        if (image) small.current.set(id, image);
      }
      setMade((n) => n + 1);
    })();
    return () => {
      here = false;
    };
  }, [started, wantedKey]);
  const images = known.map(({ id, alt }) => ({ id, alt, src: small.current.get(id) ?? null }));
  const imagesKey = images.map((p) => `${p.id} ${p.src ? 1 : 0} ${p.alt}`).join("\n");
  useEffect(() => {
    if (started && pictures) page.current?.say({ type: "images", images });
  }, [started, imagesKey]);

  const start = () =>
    page.current?.say({
      type: "start",
      text: typed,
      maxLength,
      headings,
      pictures: pictures !== null,
      locale: locale.split("-")[0]!,
      label,
      noAlt: t("editor.altMissing"),
      focus: false,
      look,
      images,
    });

  // --- What the page says ------------------------------------------------------------
  const hear = (message: PageMessage) => {
    switch (message.type) {
      case "ready":
        return start();
      case "started":
        return setStarted(true);
      case "text":
        // In the page before it is the one that is seen: nobody can have written there.
        if (!rich) return;
        setTooLong(false);
        return type(message.text);
      case "tooLong":
        return setTooLong(true);
      case "focus":
        if (rich && frame.current) reveal(frame.current);
        return;
      case "status":
        return setStatus(message);
      case "height":
        return setHeight(message.height);
      case "link":
        return setAsked(message.link ? { what: "link", link: message.link } : null);
      case "picture":
        return setAsked({ what: "picture", chosen: message.chosen });
      case "failed":
    }
  };
  const answer = (message: AppMessage) => {
    setAsked(null);
    page.current?.takeFocus();
    page.current?.say(message);
  };

  // --- The pictures, also in the plain field --------------------------------------------
  const putIn = (picture: { id: string; alt: string }) => {
    const line = pictureLine(picture.id, picture.alt);
    const text = `${typed.trimEnd()}${typed.trim() ? "\n\n" : ""}${line}\n`;
    setAsked(null);
    if (text.length > maxLength) setTooLong(true);
    else type(text);
  };
  const panel =
    asked?.what === "link" ? (
      <LinkPanel
        link={asked.link}
        name={name}
        onClose={() => answer({ type: "close" })}
        onDone={(href, text) => answer({ type: "link", href, text })}
      />
    ) : asked && pictures ? (
      <PicturePanel
        pictures={pictures}
        full={new Set(inText).size >= pictures.max}
        name={name}
        chosen={asked.chosen}
        onClose={() => (rich ? answer({ type: "close" }) : setAsked(null))}
        onDone={(picture) =>
          rich ? answer({ type: "picture", picture }) : picture && putIn(picture)
        }
      />
    ) : null;

  const highest = Math.max(MIN_HEIGHT, Math.round(window.height * 0.4));
  const shown = Math.min(highest, Math.max(MIN_HEIGHT, Math.ceil(height)));
  const reads = plain && preview && typed.trim() !== "";
  const signs = pictures && inText.length > 0 ? ` ${t("editor.pictureLines")}` : "";
  const code = error ?? undefined;
  return (
    <View ref={frame} collapsable={false}>
      {rich ? null : reads ? (
        <Field label={label} name={name} error={code}>
          <Markdown
            source={typed}
            testID={`${name}-preview`}
            {...(pictures
              ? { picture: (_, alt: string) => <Muted>{alt || t("editor.altMissing")}</Muted> }
              : {})}
          />
        </Field>
      ) : (
        <TextField
          label={label}
          name={name}
          value={typed}
          onChange={(text) => {
            setTooLong(false);
            type(text);
          }}
          multiline
          maxLength={maxLength}
          hint={[hint, plain ? `${plainHint}${signs}` : null].filter(Boolean).join(" ")}
          error={code}
          onFocus={() => setWriting(true)}
          onBlur={() => setWriting(false)}
        />
      )}
      {plain ? null : (
        <Shown when={rich}>
          <Field
            label={label}
            name={name}
            hint={rich ? hint : undefined}
            error={rich ? code : undefined}
          >
            <View
              style={{
                borderWidth: 1,
                borderColor: code ? theme.colors.danger : theme.colors.border,
                borderRadius: 8,
                overflow: "hidden",
              }}
            >
              <Toolbar
                name={name}
                label={label}
                headings={headings}
                pictures={pictures !== null}
                status={status}
                onRun={(tool) => page.current?.say({ type: "run", tool })}
                onAsk={(what) => page.current?.say({ type: "ask", what })}
              />
              {rich ? panel : null}
              <View style={{ height: shown }} testID={rich ? `field-${name}` : undefined}>
                <EditorPage
                  ref={page}
                  onMessage={hear}
                  onLost={() => setLost(true)}
                  scrolls={height > highest}
                />
              </View>
            </View>
          </Field>
        </Shown>
      )}
      {plain ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: theme.space(3) }}>
          {typed.trim() === "" ? null : (
            <LinkButton
              label={t(reads ? "mobile.write" : "mobile.preview")}
              accessibilityLabel={`${t(reads ? "mobile.write" : "mobile.preview")}: ${label}`}
              onPress={() => setPreview(!reads)}
              testID={`${name}-toggle`}
            />
          )}
          {pictures && !reads && !asked ? (
            <LinkButton
              label={t("appEditor.addPicture")}
              onPress={() => setAsked({ what: "picture", chosen: null })}
              testID={`${name}-picture`}
            />
          ) : null}
        </View>
      ) : null}
      {plain ? panel : null}
      {tooLong ? (
        <Text
          accessibilityRole="alert"
          style={{ color: theme.colors.danger }}
          testID={`${name}-too-long`}
        >
          {t("editor.tooLong", { max: maxLength })}
        </Text>
      ) : null}
    </View>
  );
}

/** There from the start, so that the page can begin; seen and heard when it is the field. */
function Shown({ when, children }: { when: boolean; children: ReactNode }) {
  return (
    <View
      style={when ? null : { position: "absolute", left: 0, right: 0, top: 0, opacity: 0 }}
      pointerEvents={when ? "auto" : "none"}
      accessibilityElementsHidden={!when}
      importantForAccessibility={when ? "auto" : "no-hide-descendants"}
    >
      {children}
    </View>
  );
}

function Icon({ path, color }: { path: string; color: string }) {
  return (
    <Svg width={20} height={20} viewBox="0 0 24 24" fill="none">
      <Path d={path} stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

function Toolbar({
  name,
  label,
  headings,
  pictures,
  status,
  onRun,
  onAsk,
}: {
  name: string;
  label: string;
  headings: boolean;
  pictures: boolean;
  status: Pick<Status, "pressed" | "disabled">;
  onRun: (tool: Tool) => void;
  onAsk: (what: "link" | "picture") => void;
}) {
  const t = useTranslations("editor");
  const theme = useTheme();
  const text = (words: string, style: object) => (
    <Text style={{ color: theme.colors.fg, fontSize: theme.type.body, ...style }}>{words}</Text>
  );
  const buttons: { key: Tool | "link" | "picture"; face: ReactNode }[] = [
    ...(headings
      ? (["heading", "subheading"] as const).map((key) => ({
          key,
          face: text(t(key), { fontSize: theme.type.small, fontWeight: "600" }),
        }))
      : []),
    { key: "strong", face: text(t("strongSign"), { fontWeight: "700" }) },
    { key: "em", face: text(t("emSign"), { fontStyle: "italic" }) },
    ...(["bullets", "numbers", "link", "picture", "undo", "redo"] as const)
      .filter((key) => key !== "picture" || pictures)
      .map((key) => ({ key, face: <Icon path={ICONS[key]} color={theme.colors.fg} /> })),
  ];
  return (
    <View
      accessibilityRole="toolbar"
      accessibilityLabel={t("toolbar", { field: label })}
      style={{
        flexDirection: "row",
        flexWrap: "wrap",
        borderBottomWidth: 1,
        borderColor: theme.colors.border,
      }}
      testID={`editor-${name}-toolbar`}
    >
      {buttons.map(({ key, face }) => {
        const selected = Boolean(status.pressed[key]);
        const disabled = key !== "picture" && Boolean(status.disabled[key]);
        return (
          <Pressable
            key={key}
            onPress={() => (key === "link" || key === "picture" ? onAsk(key) : onRun(key))}
            disabled={disabled}
            accessibilityRole="button"
            accessibilityLabel={t(key)}
            accessibilityState={{ selected, disabled }}
            testID={`editor-${name}-${key}`}
            style={{
              minWidth: theme.touch,
              minHeight: theme.touch,
              paddingHorizontal: theme.space(2),
              alignItems: "center",
              justifyContent: "center",
              borderRadius: 8,
              opacity: disabled ? 0.4 : 1,
              backgroundColor: selected ? theme.colors.accentSoft : "transparent",
            }}
          >
            {face}
          </Pressable>
        );
      })}
    </View>
  );
}

/** A question, between the toolbar and the text. */
function Panel({ children, testID }: { children: ReactNode; testID: string }) {
  const theme = useTheme();
  return (
    <View
      style={{
        padding: theme.space(3),
        gap: theme.space(2),
        borderBottomWidth: 1,
        borderColor: theme.colors.border,
      }}
      testID={testID}
    >
      {children}
    </View>
  );
}

function Problem({ children }: { children: string | null }) {
  const theme = useTheme();
  return children ? (
    <Text accessibilityRole="alert" style={{ color: theme.colors.danger }}>
      {children}
    </Text>
  ) : null;
}

function Buttons({ children }: { children: ReactNode }) {
  const theme = useTheme();
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: theme.space(2) }}>{children}</View>
  );
}

function LinkPanel({
  link,
  name,
  onClose,
  onDone,
}: {
  link: { href: string; text: string };
  name: string;
  onClose: () => void;
  onDone: (href: string | null, text: string) => void;
}) {
  const t = useTranslations("editor");
  const theme = useTheme();
  const [address, setAddress] = useState(link.href.replace(/^mailto:/, ""));
  const [words, setWords] = useState(link.text);
  const [wrong, setWrong] = useState(false);
  const done = () => {
    const href = linkAddress(address);
    if (href) onDone(href, words.trim() || address.trim());
    else setWrong(true);
  };
  return (
    <Panel testID={`editor-${name}-link-panel`}>
      <Body style={{ fontWeight: "600" }}>{t("linkAddress")}</Body>
      <TextInput
        value={address}
        onChangeText={setAddress}
        accessibilityLabel={t("linkAddress")}
        keyboardType="url"
        autoCapitalize="none"
        autoCorrect={false}
        autoFocus
        maxLength={500}
        returnKeyType="done"
        onSubmitEditing={done}
        testID="editor-link-address"
        style={{
          borderWidth: 1,
          borderColor: wrong ? theme.colors.danger : theme.colors.border,
          borderRadius: 8,
          padding: theme.space(3),
          minHeight: theme.touch,
          color: theme.colors.fg,
        }}
      />
      <Problem>{wrong ? t("linkWrong") : null}</Problem>
      <TextField
        label={t("linkText")}
        name="editor-link-text"
        value={words}
        onChange={setWords}
        maxLength={300}
      />
      <Buttons>
        <Button label={t("done")} onPress={done} testID="editor-link-done" />
        {link.href ? (
          <Button
            kind="secondary"
            label={t("linkRemove")}
            onPress={() => onDone(null, "")}
            testID="editor-link-remove"
          />
        ) : null}
        <Button
          kind="secondary"
          label={t("cancel")}
          onPress={onClose}
          testID="editor-link-cancel"
        />
      </Buttons>
    </Panel>
  );
}

function PicturePanel({
  pictures: { known, add, max, rule },
  full,
  name,
  chosen,
  onClose,
  onDone,
}: {
  pictures: FieldPictures;
  /** The text has as many as it may. */
  full: boolean;
  name: string;
  /** The one in the text that is changed; null: a new one. */
  chosen: { id: string; alt: string } | null;
  onClose: () => void;
  onDone: (picture: { id: string; alt: string } | null) => void;
}) {
  const t = useTranslations("editor");
  const tPictures = useTranslations("pictures");
  const theme = useTheme();
  const [id, setId] = useState(chosen?.id ?? null);
  const [alt, setAlt] = useState(chosen?.alt ?? "");
  const [busy, setBusy] = useState(false);
  const [none, setNone] = useState(false);
  const take = async (from: "camera" | "library") => {
    setBusy(true);
    try {
      const added = await add!(from);
      if (!added) return;
      setNone(false);
      setId(added);
    } finally {
      setBusy(false);
    }
  };
  const uri = known.find((p) => p.id === id)?.uri;
  const others = chosen ? [] : known.filter((p) => p.uri);
  return (
    <Panel testID={`editor-${name}-picture-panel`}>
      {chosen ? null : full ? (
        <Body>{t("picturesFull", { max })}</Body>
      ) : (
        <>
          <Muted>{rule}</Muted>
          {add ? (
            <Buttons>
              <Button
                kind="secondary"
                label={tPictures("takePhoto")}
                onPress={() => void take("camera")}
                busy={busy}
                testID="editor-picture-camera"
              />
              <Button
                kind="secondary"
                label={tPictures("fromLibrary")}
                onPress={() => void take("library")}
                disabled={busy}
                testID="editor-picture-library"
              />
            </Buttons>
          ) : null}
          {others.length > 0 ? (
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: theme.space(2) }}>
              {others.map((p, index) => (
                <Pressable
                  key={p.id}
                  onPress={() => {
                    setNone(false);
                    setId(p.id);
                    setAlt(p.alt);
                  }}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: id === p.id }}
                  accessibilityLabel={p.alt || t("pictureNumber", { number: index + 1 })}
                  testID={`editor-picture-known-${index + 1}`}
                  style={{
                    borderWidth: 2,
                    borderRadius: 8,
                    borderColor: id === p.id ? theme.colors.accent : theme.colors.border,
                  }}
                >
                  <Image
                    source={{ uri: p.uri! }}
                    contentFit="contain"
                    cachePolicy="memory"
                    accessible={false}
                    style={{ width: 80, height: 64 }}
                  />
                </Pressable>
              ))}
            </View>
          ) : null}
        </>
      )}
      {uri && (add || chosen) ? (
        <Image
          source={{ uri }}
          contentFit="contain"
          cachePolicy="memory"
          accessible={false}
          style={{ width: "100%", height: 140 }}
          testID="editor-picture-shown"
        />
      ) : null}
      {add && id ? (
        <TextField
          label={t("alt")}
          name="editor-picture-alt"
          value={alt}
          onChange={setAlt}
          maxLength={300}
        />
      ) : null}
      <Problem>{none ? t("pictureNone") : null}</Problem>
      <Buttons>
        {(full && !chosen) || (!add && (chosen || others.length === 0)) ? null : (
          <Button
            label={t(chosen ? "done" : "insert")}
            onPress={() => {
              if (!id) return setNone(true);
              onDone({ id, alt: add ? alt.replace(/\s+/g, " ").trim() : "" });
            }}
            disabled={busy}
            testID="editor-picture-done"
          />
        )}
        {chosen ? (
          <Button
            kind="secondary"
            label={t("pictureRemove")}
            onPress={() => onDone(null)}
            testID="editor-picture-remove"
          />
        ) : null}
        <Button
          kind="secondary"
          label={t("cancel")}
          onPress={onClose}
          testID="editor-picture-cancel"
        />
      </Buttons>
    </Panel>
  );
}
