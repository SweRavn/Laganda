// SPDX-License-Identifier: AGPL-3.0-only
"use client";
// The field above a long list of check boxes (check-list.tsx): hides the rows
// that do not match. The rows are the server's; nothing of them is sent twice.
import { type FormEvent, useState } from "react";

export function CheckListSearch({ label, none }: { label: string; none: string }) {
  const [empty, setEmpty] = useState(false);
  const filter = (event: FormEvent<HTMLInputElement>) => {
    const words = event.currentTarget.value.trim().toLocaleLowerCase();
    let found = false;
    for (const row of event.currentTarget.closest("fieldset")?.querySelectorAll("li") ?? []) {
      const fits = (row.textContent ?? "").toLocaleLowerCase().includes(words);
      found ||= fits;
      row.hidden = !fits && !row.querySelector("input")?.checked;
    }
    setEmpty(!found);
  };
  return (
    <div className="needs-script">
      <input
        type="search"
        aria-label={label}
        placeholder={label}
        autoComplete="off"
        className="w-full rounded-md border border-border bg-bg px-3 py-2"
        data-testid="check-list-search"
        onInput={filter}
        // It searches the list; it does not send the form.
        onKeyDown={(event) => {
          if (event.key === "Enter") event.preventDefault();
        }}
      />
      <p role="status" className="text-sm text-muted">
        {empty ? none : ""}
      </p>
    </div>
  );
}
