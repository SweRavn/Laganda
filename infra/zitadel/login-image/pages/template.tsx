// SPDX-License-Identifier: AGPL-3.0-only
// Around every page of the login UI: its language, and under it a way on for
// whoever stands at a page that has none. Several of upstream's have only a
// message, such as when the login they belong to has ended.
import { getLocale } from "next-intl/server";
import type { ReactNode } from "react";

import { START_AGAIN, textsFor } from "./start-again";

export default async function Template({ children }: { children: ReactNode }) {
  const locale = await getLocale();
  const t = textsFor(locale);
  return (
    <div lang={locale} data-login-language={locale} style={{ display: "contents" }}>
      {children}
      <p
        data-start-again=""
        style={{ fontSize: "0.875rem", marginTop: "1.5rem", textAlign: "center", width: "100%" }}
      >
        {t.stuck} {/* Not a link of Next.js: it leaves these pages. */}
        <a href={START_AGAIN} style={{ textDecoration: "underline" }}>
          {t.again}
        </a>
      </p>
    </div>
  );
}
