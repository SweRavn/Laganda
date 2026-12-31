// SPDX-License-Identifier: AGPL-3.0-only
// Public interface of the forum (P3.42 part B, ADR 0104).
export { ForumModule } from "./forum.module.ts";
export { FORUM_PERSON_REFERENCES } from "./forum.references.ts";
export { FORUM_WAITING, type ForumWaiting } from "./forum.repository.ts";
export { ForumService } from "./forum.service.ts";
export { ForumChatService } from "./forum-chat.service.ts";
export { ForumModerationService } from "./forum-moderation.service.ts";
export { SubjectForumService } from "./forum-subjects.service.ts";
