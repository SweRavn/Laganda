// SPDX-License-Identifier: AGPL-3.0-only
"use client";
// The same when the layout itself fails, and nothing is left around it.
import LoginError from "./(login)/error";

export default function GlobalError({ error }: { error: Error & { digest?: string } }) {
  return (
    <html>
      <body
        style={{
          colorScheme: "light dark",
          font: "1rem/1.5 system-ui, sans-serif",
          margin: "4rem auto",
          maxWidth: "30rem",
          padding: "0 1rem",
        }}
      >
        <LoginError error={error} />
      </body>
    </html>
  );
}
