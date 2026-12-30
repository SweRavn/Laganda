// SPDX-License-Identifier: AGPL-3.0-only
// As whom somebody is in a forum (P3.42): themselves, or an operator who
// moderates; and which forum the request is about, which the policy has checked.
import { DomainError } from "../../platform/domain/domain-error.ts";
import { operatorActor, type RequestAuthorization } from "../authorization/index.ts";
import type { ForumContext } from "./forum.service.ts";

const forumOf = ({ resource }: RequestAuthorization) => {
  if (resource?.kind !== "forum") throw new DomainError("not_found");
  return resource;
};
/** With the capability and a second factor. */
const operates = ({ actor }: RequestAuthorization) => actor.hasCapability("forum") && actor.mfa;

/** The caller as themselves, in the forum on another subject when it is one. */
export const aboutForum = (authz: RequestAuthorization): ForumContext => {
  const { forumId, subject } = forumOf(authz);
  return subject ? { ...authz.context, subjectForumId: forumId } : authz.context;
};
/** For reading: as an operator when the caller is one. */
export const reader = (authz: RequestAuthorization): ForumContext => {
  const { subjectForumId, ...context } = aboutForum(authz);
  return { ...(operates(authz) ? operatorActor(context) : context), subjectForumId };
};
/** Reads what is hidden there: its own moderators, and operators where they read as such. */
export const moderatesHere = (authz: RequestAuthorization): boolean => {
  const { moderates, open } = forumOf(authz);
  return moderates || (open && operates(authz));
};
