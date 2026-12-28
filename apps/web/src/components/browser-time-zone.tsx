// SPDX-License-Identifier: AGPL-3.0-only
"use client";
// Tells the server the browser's time zone (a cookie), the last fallback for
// showing times when neither the account nor the club has one.

import { useEffect } from "react";

const COOKIE = "ca-tz";

export function BrowserTimeZone() {
  useEffect(() => {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const cookie = `${COOKIE}=${encodeURIComponent(zone)}`;
    if (zone && !document.cookie.split("; ").includes(cookie))
      document.cookie = `${cookie}; path=/; max-age=31536000; samesite=lax; secure`;
  }, []);
  return null;
}
