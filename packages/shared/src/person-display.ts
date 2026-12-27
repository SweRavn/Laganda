// SPDX-License-Identifier: AGPL-3.0-only
// How a person is shown: the label and the avatar. An entry of its own
// (`@laganda/shared/person-display`) for code that runs in the browser: the
// package's root brings Zod and every schema, about 170 KB (docs/performance.md).
export { AVATAR_COLORS, avatarFor } from "./domain/avatar.ts";
export { personLabel } from "./domain/person-label.ts";
