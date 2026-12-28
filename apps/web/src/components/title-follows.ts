// SPDX-License-Identifier: AGPL-3.0-only
// The title follows the kind (title-from-kind.tsx), fetched once the page can be used.

/** Returns how to stop. */
export function titleFollows(
  form: HTMLFormElement,
  titles: Record<string, string>,
): (() => void) | undefined {
  const kind = form.elements.namedItem("kind") as HTMLSelectElement | null;
  const label = form.elements.namedItem("kindLabel") as HTMLInputElement | null;
  const title = form.elements.namedItem("title") as HTMLInputElement | null;
  if (!kind || !title) return undefined;
  const nameOf = () =>
    kind.value === "other" && label?.value.trim() ? label.value.trim() : (titles[kind.value] ?? "");
  // The title is the kind's own until the person changes it.
  let auto = title.value === "" || Object.values(titles).includes(title.value);
  if (auto && title.value === "") title.value = nameOf();
  const follow = () => {
    if (auto) title.value = nameOf();
  };
  const typed = () => {
    auto = title.value === "" || title.value === nameOf();
  };
  kind.addEventListener("change", follow);
  label?.addEventListener("input", follow);
  title.addEventListener("input", typed);
  return () => {
    kind.removeEventListener("change", follow);
    label?.removeEventListener("input", follow);
    title.removeEventListener("input", typed);
  };
}
