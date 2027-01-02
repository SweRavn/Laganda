// SPDX-License-Identifier: AGPL-3.0-only
// The field for a formatted text in the app (P3.28 part D): what the web view
// may do (ADR 0088, rules 1 to 6), what the page is told, and the plain field
// when there is no page. The page itself: apps/web/e2e/app-editor.spec.ts.
import { AppMessageSchema, type PageMessage } from "@laganda/editor/messages";
import { withFallback } from "@laganda/i18n";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import type * as ReactModule from "react";
import { type Ref, useState } from "react";
import { AccessibilityInfo, Linking } from "react-native";
import { createOnShouldStartLoadWithRequest } from "react-native-webview/lib/WebViewShared";
import { IntlProvider } from "use-intl";

import { type FieldPictures, TextEditorField } from "./text-editor.tsx";
import { PAGE_WAIT_MS } from "./text-editor-page.tsx";

interface ViewProps {
  source: { html?: string; uri?: string };
  originWhitelist: string[];
  onShouldStartLoadWithRequest: (request: { url: string }) => boolean;
  onLoadStart: (event: { nativeEvent: { url: string } }) => void;
  onMessage: (event: { nativeEvent: { data: string } }) => void;
  onRenderProcessGone: () => void;
  onContentProcessDidTerminate: () => void;
  [prop: string]: unknown;
}
let mockView: ViewProps | null = null;
const mockSaid: unknown[] = [];
const mockFocus = jest.fn();
jest.mock("react-native-webview", () => {
  const React = jest.requireActual<typeof ReactModule>("react");
  return {
    WebView: ({ ref, ...props }: ViewProps & { ref: Ref<unknown> }) => {
      React.useImperativeHandle(ref, () => ({
        postMessage: (data: string) => mockSaid.push(JSON.parse(data)),
        requestFocus: mockFocus,
      }));
      React.useEffect(() => {
        mockView = props;
        return () => {
          mockView = null;
        };
      });
      return null;
    },
  };
});
jest.mock("./text-pictures.ts", () => ({
  pageImage: (uri: string) =>
    Promise.resolve(uri.endsWith("bad") ? null : "data:image/jpeg;base64,AAAA"),
}));

const ID = "0199a000-0000-7000-8000-000000000001";
const NEW = "0199a000-0000-7000-8000-000000000002";
const written = jest.fn();
let setOutside: (text: string) => void;
function Shown({ text = "", pictures = null }: { text?: string; pictures?: FieldPictures | null }) {
  const [value, setValue] = useState(text);
  setOutside = setValue;
  return (
    <IntlProvider locale="sv" timeZone="Europe/Stockholm" messages={withFallback("sv")}>
      <TextEditorField
        label="Text"
        name="body"
        value={value}
        onChange={(to) => {
          written(to);
          setValue(to);
        }}
        maxLength={200}
        plainHint="Två stjärnor gör fetstil."
        headings
        pictures={pictures}
      />
    </IntlProvider>
  );
}
const say = (message: PageMessage | object) =>
  act(async () => {
    mockView!.onMessage({ nativeEvent: { data: JSON.stringify(message) } });
    await Promise.resolve();
  });
const said = (type: string) =>
  mockSaid.filter((m) => (m as { type: string }).type === type).at(-1) as
    Record<string, unknown> | undefined;
async function begin(props: Parameters<typeof Shown>[0] = {}) {
  render(<Shown {...props} />);
  await act(async () => Promise.resolve());
  await say({ type: "ready" });
  await say({ type: "started" });
}
const press = (id: string) => fireEvent.press(screen.getByTestId(id));
const pictures = (over: Partial<FieldPictures> = {}): FieldPictures => ({
  known: [{ id: ID, alt: "", uri: "file:///a" }],
  max: 2,
  rule: "Fråga först.",
  add: () => Promise.resolve(NEW),
  ...over,
});

beforeEach(() => {
  mockSaid.length = 0;
  jest.clearAllMocks();
  jest.spyOn(AccessibilityInfo, "isScreenReaderEnabled").mockResolvedValue(false);
});
afterEach(() => jest.restoreAllMocks());

describe("the web view", () => {
  it("rule 1: shows the document that the app carries, and never an address", async () => {
    await begin();
    expect(Object.keys(mockView!.source)).toEqual(["html"]);
    expect(mockView!.source.html).toMatch(/^<!doctype html>/);
  });

  it("gives the detectors as a list: a word by itself crashes the whole app on Android", async () => {
    await begin();
    expect(mockView!.dataDetectorTypes).toEqual(["none"]);
  });

  it("leaves a swipe to the screen around it, unless the text is higher than the field", async () => {
    await begin();
    await say({ type: "height", height: 200 });
    expect(mockView!.nestedScrollEnabled).toBe(false);
    await say({ type: "height", height: 5000 });
    expect(mockView!.nestedScrollEnabled).toBe(true);
  });

  it("rule 2: goes nowhere, and opens nothing outside the app either", async () => {
    const open = jest.spyOn(Linking, "openURL").mockResolvedValue(undefined);
    jest.spyOn(Linking, "canOpenURL").mockResolvedValue(true);
    render(<Shown />);
    await act(async () => Promise.resolve());
    // As the library itself decides, with what we give it.
    const decided = (url: string) => {
      const answer = jest.fn();
      createOnShouldStartLoadWithRequest(
        answer,
        mockView!.originWhitelist,
        mockView!.onShouldStartLoadWithRequest,
      )({ nativeEvent: { url, lockIdentifier: 1 } } as never);
      return (answer.mock.calls[0] as [boolean])[0];
    };
    expect(decided("about:blank")).toBe(true);
    const elsewhere = [
      "https://example.org/",
      "http://example.org/",
      "file:///data/user/0/app/secret",
      "intent://example.org#Intent;end",
      "javascript:alert(1)",
      "mailto:a@example.org",
    ];
    for (const url of elsewhere) expect([url, decided(url)]).toEqual([url, false]);
    await say({ type: "ready" });
    await say({ type: "started" });
    expect(decided("about:blank")).toBe(false);
    await act(async () => Promise.resolve());
    expect(open).not.toHaveBeenCalled();
  });

  it("rule 2: one that got somewhere anyway is taken away", async () => {
    await begin({ text: "Hej" });
    act(() => mockView!.onLoadStart({ nativeEvent: { url: "about:blank" } }));
    expect(mockView).not.toBeNull();
    act(() => mockView!.onLoadStart({ nativeEvent: { url: "https://example.org/" } }));
    expect(mockView).toBeNull();
    expect(screen.getByTestId("field-body").props.value).toBe("Hej");
  });

  it("rule 3: keeps nothing and opens no windows (its policy: packages/editor)", async () => {
    await begin();
    expect(mockView).toMatchObject({
      incognito: true,
      cacheEnabled: false,
      domStorageEnabled: false,
      sharedCookiesEnabled: false,
      thirdPartyCookiesEnabled: false,
      saveFormDataDisabled: true,
      mixedContentMode: "never",
      geolocationEnabled: false,
      setSupportMultipleWindows: false,
      javaScriptCanOpenWindowsAutomatically: false,
    });
  });

  it("rule 4: reaches no files", async () => {
    await begin();
    expect(mockView).toMatchObject({
      allowFileAccess: false,
      allowFileAccessFromFileURLs: false,
      allowUniversalAccessFromFileURLs: false,
    });
    expect(mockView!.allowingReadAccessToURL).toBeUndefined();
  });

  it("rule 5: believes only what is in the list", async () => {
    await begin({ text: "Hej" });
    for (const wrong of [
      { type: "text", text: 7 },
      { type: "text", text: "Fel", clubId: ID },
      { type: "open", url: "https://example.org" },
    ])
      await say(wrong);
    act(() => mockView!.onMessage({ nativeEvent: { data: "{" } }));
    expect(written).not.toHaveBeenCalled();
    await say({ type: "text", text: "Hej **då**" });
    expect(written).toHaveBeenLastCalledWith("Hej **då**");
  });

  it("rules 3 and 4: is told the text, the look and small pictures, and nothing else", async () => {
    await begin({
      text: `![Karta](picture:${ID})\n\n![Plan](picture:${NEW})`,
      pictures: pictures({
        known: [
          { id: ID, alt: "", uri: "https://files.example/a?signature=secret" },
          { id: NEW, alt: "", uri: "https://files.example/bad" },
        ],
      }),
    });
    await act(async () => Promise.resolve());
    expect(Object.keys(said("start")!).sort()).toEqual(
      [
        ...["focus", "headings", "images", "label", "locale", "look", "maxLength", "noAlt"],
        ...["pictures", "text", "type"],
      ].sort(),
    );
    for (const message of mockSaid) expect(AppMessageSchema.safeParse(message).success).toBe(true);
    expect(JSON.stringify(mockSaid)).not.toMatch(/https?:|signature|file:/);
    expect(said("images")!.images).toEqual([
      { id: ID, alt: "", src: "data:image/jpeg;base64,AAAA" },
      { id: NEW, alt: "", src: null },
    ]);
  });
});

describe("rule 6", () => {
  const dev = (globalThis as { __DEV__?: boolean }).__DEV__;
  afterEach(() => void Object.assign(globalThis, { __DEV__: dev }));
  it("nobody can look into the web view of an app from the stores", async () => {
    Object.assign(globalThis, { __DEV__: false });
    await begin();
    expect(mockView!.webviewDebuggingEnabled).toBe(false);
  });
  it("nothing is written in the phone's log, whatever goes wrong", async () => {
    const logs = (["log", "info", "warn", "error"] as const).map((level) =>
      jest.spyOn(console, level).mockImplementation(() => undefined),
    );
    await begin({ text: "Hemligt" });
    act(() => mockView!.onMessage({ nativeEvent: { data: '{"type":"Hemligt"' } }));
    // The library writes an error that nobody has taken care of.
    const preventDefault = jest.fn();
    act(() => (mockView!.onError as (event: object) => void)({ preventDefault }));
    expect(preventDefault).toHaveBeenCalled();
    for (const log of logs) expect(log).not.toHaveBeenCalled();
  });
});

describe("writing", () => {
  it("is in the plain field until the page is there, and never exchanged under the fingers", async () => {
    render(<Shown text="Hej" />);
    const field = () => screen.getByTestId("field-body");
    expect(field().props.value).toBe("Hej");
    await say({ type: "ready" });
    fireEvent(field(), "focus");
    await say({ type: "started" });
    expect(screen.queryByTestId("editor-body-strong", { includeHiddenElements: false })).toBeNull();
    fireEvent.changeText(field(), "Hej alla");
    fireEvent(field(), "blur");
    expect(screen.getByTestId("editor-body-strong", { includeHiddenElements: false })).toBeTruthy();
    expect(field().props.value).toBeUndefined();
    // What was written meanwhile.
    expect(said("text")).toEqual({ type: "text", text: "Hej alla" });
  });

  it("has the app's buttons, which say what is chosen", async () => {
    await begin();
    await say({ type: "status", pressed: { strong: true }, disabled: { undo: true } });
    expect(screen.getByRole("button", { name: "Fet" })).toBeSelected();
    expect(screen.getByRole("button", { name: "Ångra" })).toBeDisabled();
    for (const tool of ["heading", "subheading", "strong", "em", "bullets", "numbers", "redo"]) {
      press(`editor-body-${tool}`);
      expect(said("run")).toEqual({ type: "run", tool });
    }
    // No room is left out for a finger (44 points).
    for (const button of screen.getAllByRole("button"))
      expect(button).toHaveStyle({ minWidth: 44, minHeight: 44 });
    expect(screen.queryByTestId("editor-body-picture")).toBeNull();
  });

  it("is not told its own text back, but what somebody else wrote", async () => {
    await begin();
    mockSaid.length = 0;
    await say({ type: "text", text: "a" });
    await say({ type: "text", text: "ab" });
    expect(said("text")).toBeUndefined();
    act(() => setOutside("ab @Alva "));
    expect(said("text")).toEqual({ type: "text", text: "ab @Alva " });
  });

  it("asks for a link in the app, and has none but to a page or an address for mail", async () => {
    await begin();
    press("editor-body-link");
    expect(said("ask")).toEqual({ type: "ask", what: "link" });
    await say({ type: "link", link: { href: "", text: "reglerna" } });
    fireEvent.changeText(screen.getByTestId("editor-link-address"), "javascript:alert(1)");
    press("editor-link-done");
    expect(screen.getByText(/Skriv en webbadress, till exempel/)).toBeTruthy();
    expect(said("link")).toBeUndefined();
    fireEvent.changeText(screen.getByTestId("editor-link-address"), "example.org/regler");
    press("editor-link-done");
    expect(said("link")).toEqual({
      type: "link",
      href: "https://example.org/regler",
      text: "reglerna",
    });
    expect(mockFocus).toHaveBeenCalled();
    expect(screen.queryByTestId("editor-link-address")).toBeNull();
    press("editor-body-link");
    await say({ type: "link", link: { href: "https://example.org/", text: "a" } });
    press("editor-link-cancel");
    expect(said("close")).toEqual({ type: "close" });
  });

  it("takes a picture with the phone and says what it shows", async () => {
    const add = jest.fn(() => Promise.resolve(NEW));
    await begin({ pictures: pictures({ add }) });
    press("editor-body-picture");
    await say({ type: "picture", chosen: null });
    expect(screen.getByText("Fråga först.")).toBeTruthy();
    press("editor-picture-done");
    expect(screen.getByText("Välj en bild först.")).toBeTruthy();
    press("editor-picture-camera");
    await screen.findByTestId("field-editor-picture-alt");
    expect(add).toHaveBeenCalledWith("camera");
    fireEvent.changeText(screen.getByTestId("field-editor-picture-alt"), " Kartan  till hallen ");
    press("editor-picture-done");
    expect(said("picture")).toEqual({
      type: "picture",
      picture: { id: NEW, alt: "Kartan till hallen" },
    });
  });

  it("only places pictures that are added elsewhere", async () => {
    await begin({
      pictures: pictures({ add: null, known: [{ id: ID, alt: "Laget", uri: "file:///a" }] }),
    });
    press("editor-body-picture");
    await say({ type: "picture", chosen: null });
    expect(screen.queryByTestId("editor-picture-camera")).toBeNull();
    press("editor-picture-known-1");
    expect(screen.queryByTestId("field-editor-picture-alt")).toBeNull();
    press("editor-picture-done");
    // What it shows is said beside it, where who is in it is too.
    expect(said("picture")).toEqual({ type: "picture", picture: { id: ID, alt: "" } });
  });

  it("has no more pictures than it may", async () => {
    await begin({ text: `![a](picture:${ID})`, pictures: pictures({ max: 1 }) });
    press("editor-body-picture");
    await say({ type: "picture", chosen: null });
    expect(screen.getByText(/Här får högst 1 bilder plats/)).toBeTruthy();
    expect(screen.queryByTestId("editor-picture-done")).toBeNull();
  });

  it("says when the text is too long", async () => {
    await begin();
    await say({ type: "tooLong" });
    expect(screen.getByTestId("body-too-long")).toHaveTextContent(/högst 200 tecken/);
    await say({ type: "text", text: "a" });
    expect(screen.queryByTestId("body-too-long")).toBeNull();
  });
});

describe("the plain field", () => {
  const isPlain = () => {
    expect(mockView).toBeNull();
    expect(screen.queryByTestId("editor-body-toolbar")).toBeNull();
    expect(screen.getByText(/Två stjärnor gör fetstil/)).toBeTruthy();
  };
  it("is there when the page says that it failed, or its process ended", async () => {
    await begin({ text: "Hej" });
    await say({ type: "failed" });
    isPlain();
    screen.unmount();
    await begin({ text: "Hej" });
    act(() => mockView!.onContentProcessDidTerminate());
    isPlain();
    expect(screen.getByTestId("field-body").props.value).toBe("Hej");
  });
  it("is there when nothing has come of the page", () => {
    jest.useFakeTimers();
    try {
      render(<Shown />);
      act(() => jest.advanceTimersByTime(PAGE_WAIT_MS + 1));
      isPlain();
    } finally {
      jest.useRealTimers();
    }
  });
  it("is what a screen reader has", async () => {
    jest.spyOn(AccessibilityInfo, "isScreenReaderEnabled").mockResolvedValue(true);
    render(<Shown text="**Hej**" />);
    await act(async () => Promise.resolve());
    isPlain();
    press("body-toggle");
    expect(screen.getByTestId("body-preview")).toHaveTextContent("Hej");
    press("body-toggle");
    expect(screen.getByTestId("field-body").props.value).toBe("**Hej**");
  });
  it("has pictures too, as lines of their own", async () => {
    jest.spyOn(AccessibilityInfo, "isScreenReaderEnabled").mockResolvedValue(true);
    render(<Shown text="Hej" pictures={pictures()} />);
    await act(async () => Promise.resolve());
    press("body-picture");
    press("editor-picture-library");
    fireEvent.changeText(await screen.findByTestId("field-editor-picture-alt"), "Kartan");
    press("editor-picture-done");
    expect(written).toHaveBeenLastCalledWith(`Hej\n\n![Kartan](picture:${NEW})\n`);
  });
});
