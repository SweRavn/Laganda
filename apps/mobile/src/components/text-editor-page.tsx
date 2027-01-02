// SPDX-License-Identifier: AGPL-3.0-only
// The web view with the text editor's page (P3.28 part D, ADR 0088): the one
// document that the app carries (packages/editor), which can load nothing, go
// nowhere and keep nothing. Everything it says is checked before it is
// believed, and nothing that it does not need is ever said to it.
import {
  type AppMessage,
  AppMessageSchema,
  type PageMessage,
  PageMessageSchema,
  readMessage,
} from "@laganda/editor/messages";
import page from "@laganda/editor/page";
import { type Ref, useEffect, useImperativeHandle, useRef } from "react";
import { WebView, type WebViewMessageEvent } from "react-native-webview";

import { useTheme } from "../theme.ts";

/** A page that has not begun after so long is not coming: the plain field is there. */
export const PAGE_WAIT_MS = 8000;

const SOURCE = { html: page.html };
/** The document itself, as the web views name one that came with the app. */
const OWN_ADDRESS = /^(about:|data:text\/html)/;
/**
 * Everywhere, so that every address comes to `mayLoad`: the web view opens one
 * that is not in the list in the phone's browser, without asking.
 */
const ASK_ALWAYS = ["*"];
/** Always a list: Android's web view crashes the app on a word by itself, which iOS's makes a list of. */
const NO_DETECTORS: "none"[] = ["none"];

export interface EditorPageHandle {
  say(message: AppMessage): void;
  /** The phone's keyboard writes in the page. */
  takeFocus(): void;
}

export function EditorPage({
  ref,
  onMessage,
  onLost,
  scrolls,
}: {
  ref: Ref<EditorPageHandle>;
  onMessage: (message: PageMessage) => void;
  /** There is no page, or not any more. */
  onLost: () => void;
  /** The text is higher than the field. */
  scrolls: boolean;
}) {
  const theme = useTheme();
  const view = useRef<WebView>(null);
  const started = useRef(false);
  const lost = useRef(onLost);
  useEffect(() => {
    lost.current = onLost;
  });
  useEffect(() => {
    const timer = setTimeout(() => {
      if (!started.current) lost.current();
    }, PAGE_WAIT_MS);
    return () => clearTimeout(timer);
  }, []);
  useImperativeHandle(
    ref,
    () => ({
      say(message) {
        // The page would drop what is not in the list; it is not even sent.
        if (AppMessageSchema.safeParse(message).success)
          view.current?.postMessage(JSON.stringify(message));
      },
      takeFocus: () => view.current?.requestFocus(),
    }),
    [],
  );

  const receive = ({ nativeEvent }: WebViewMessageEvent) => {
    const message = readMessage(PageMessageSchema, nativeEvent.data);
    if (!message) return;
    if (message.type === "started") started.current = true;
    if (message.type === "failed") onLost();
    else onMessage(message);
  };
  /** The document once, and nothing after it. */
  const mayLoad = ({ url }: { url: string }) => !started.current && OWN_ADDRESS.test(url);
  return (
    <WebView
      ref={view}
      source={SOURCE}
      onMessage={receive}
      originWhitelist={ASK_ALWAYS}
      onShouldStartLoadWithRequest={mayLoad}
      // Android goes on by itself when the answer is late: then the page is taken away.
      onLoadStart={({ nativeEvent }) => {
        if (!OWN_ADDRESS.test(nativeEvent.url)) onLost();
      }}
      onOpenWindow={() => undefined}
      setSupportMultipleWindows={false}
      javaScriptCanOpenWindowsAutomatically={false}
      allowsLinkPreview={false}
      dataDetectorTypes={NO_DETECTORS}
      allowFileAccess={false}
      allowFileAccessFromFileURLs={false}
      allowUniversalAccessFromFileURLs={false}
      mixedContentMode="never"
      geolocationEnabled={false}
      incognito
      cacheEnabled={false}
      domStorageEnabled={false}
      sharedCookiesEnabled={false}
      thirdPartyCookiesEnabled={false}
      saveFormDataDisabled
      webviewDebuggingEnabled={__DEV__}
      onError={(event) => {
        // Said by itself it would be written in the phone's log.
        event.preventDefault();
        onLost();
      }}
      onRenderProcessGone={onLost}
      onContentProcessDidTerminate={onLost}
      // The app gives the size of the texts, with the phone's own setting in it.
      textZoom={100}
      scrollEnabled={scrolls}
      // Android's web view then keeps every swipe that begins on it from the screen
      // around it: only when it has something of its own to scroll.
      nestedScrollEnabled={scrolls}
      overScrollMode="never"
      bounces={false}
      automaticallyAdjustContentInsets={false}
      keyboardDisplayRequiresUserAction={false}
      style={{ backgroundColor: theme.colors.bg }}
      testID="editor-page"
    />
  );
}
