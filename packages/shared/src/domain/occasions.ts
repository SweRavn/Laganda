// SPDX-License-Identifier: AGPL-3.0-only
// A group for one occasion (P3.39 part C, ADR 0101 decisions 10-14): groups
// that do something together until a last day. A group is in it when somebody
// who leads that group has said yes. It stands outside the tree of groups, has
// no money of its own and ends by itself.

import { PersonSummarySchema } from "../auth/schemas.ts";
import type { Permission } from "../permissions.ts";
import { z } from "../zod.ts";
import { GROUP_KINDS, type GroupKind } from "./core.ts";

/** Archived this many days after its last day. */
export const OCCASION_ARCHIVE_DAYS = 14;
/** A question nobody has answered is gone after this many days. */
export const OCCASION_REQUEST_DAYS = 30;
/** The last day is at most this many days ahead: something with no end is not an occasion. */
export const OCCASION_MAX_DAYS = 366;
/** At most this many groups in it, those asked included. */
export const OCCASION_MAX_GROUPS = 50;

export const OCCASION_GROUP_STATUSES = ["asked", "in", "declined", "left", "ended"] as const;
export type OccasionGroupStatus = (typeof OCCASION_GROUP_STATUSES)[number];

/** Kinds that cannot be in one: they gather groups themselves. */
export const GROUP_KINDS_NOT_IN_OCCASIONS: readonly GroupKind[] = [
  "section",
  "collection",
  "occasion",
];

/**
 * What a group for one occasion has. Every other permission about a group is
 * refused for it (`not_for_group_kind`), so that a new function is not there
 * until somebody has thought about it: the leaders of an occasion are given
 * other teams' children, and never more than a joint activity shows.
 */
export const OCCASION_PERMISSIONS: ReadonlySet<Permission> = new Set<Permission>([
  "group.read",
  "group.update",
  "group.owners.manage",
  "group.members.read",
  "group.members.manage",
  "group.activities.read",
  "group.activities.manage",
  "group.channels.create",
  "group.leaders.write",
  "group.documents.read",
  "group.documents.manage",
  "group.announcements.send",
  "group.announcements.read",
  "group.history.read",
  "group.occasion.read",
  "group.occasion.manage",
]);

/** What can be changed about it with the group itself (PATCH /groups/{groupId}). */
export const OCCASION_GROUP_FIELDS: readonly string[] = ["name", "guestsInChannel"];

const day = z.iso.date();
const groupIds = z.array(z.uuid()).max(OCCASION_MAX_GROUPS);

export const CreateOccasionSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    lastDay: day,
    /** Those the caller leads are in it at once; the leaders of the others are asked. */
    groupIds: groupIds.default([]),
  })
  .strict()
  .openapi("CreateOccasion");
export type CreateOccasionInput = z.input<typeof CreateOccasionSchema>;

export const UpdateOccasionSchema = z.object({ lastDay: day }).strict().openapi("UpdateOccasion");
export type UpdateOccasionInput = z.input<typeof UpdateOccasionSchema>;

export const AddOccasionGroupsSchema = z
  .object({ groupIds: groupIds.min(1) })
  .strict()
  .openapi("AddOccasionGroups");
export type AddOccasionGroupsInput = z.input<typeof AddOccasionGroupsSchema>;

export const AnswerOccasionSchema = z
  .object({ answer: z.enum(["yes", "no"]) })
  .strict()
  .openapi("AnswerOccasion");
export type AnswerOccasionInput = z.input<typeof AnswerOccasionSchema>;

const LabelSchema = z.object({ id: z.uuid(), name: z.string(), kind: z.enum(GROUP_KINDS) });

export const OccasionSchema = z
  .object({
    groupId: z.uuid(),
    name: z.string(),
    lastDay: day,
    /** The day it is archived, if the last day is not moved. */
    archivesOn: day,
    /** The last day has passed: nothing new is planned. */
    ended: z.boolean(),
    archived: z.boolean(),
    /** Nobody leads it: only the club's administrators can change it. */
    withoutLeader: z.boolean(),
    /** The viewer moves the last day, and adds and takes away groups. */
    canManage: z.boolean(),
    groups: z.array(
      z.object({
        group: LabelSchema,
        /** Those asked, and those that said no or have left, for whoever manages it. */
        status: z.enum(OCCASION_GROUP_STATUSES),
        askedAt: z.iso.datetime({ offset: true }),
        answeredAt: z.iso.datetime({ offset: true }).nullable(),
        /** The viewer leads the group: they can let it leave. */
        canLeave: z.boolean(),
      }),
    ),
  })
  .openapi("Occasion");
export type Occasion = z.infer<typeof OccasionSchema>;

/** The occasions a group is in or asked to be in, for its own leaders. */
export const GroupOccasionsSchema = z
  .object({
    items: z.array(
      z.object({
        occasion: LabelSchema,
        lastDay: day,
        status: z.enum(OCCASION_GROUP_STATUSES),
        askedAt: z.iso.datetime({ offset: true }),
        /** Unanswered questions are gone after this day. */
        answerBefore: day.nullable(),
        /** Who asked; null when the viewer may not see who it is. */
        askedBy: PersonSummarySchema.nullable(),
        /** The names of the groups that are in it already. */
        groups: z.array(z.string()),
      }),
    ),
  })
  .openapi("GroupOccasions");
export type GroupOccasions = z.infer<typeof GroupOccasionsSchema>;

export const OccasionGroupParamsSchema = z.object({
  groupId: z.uuid(),
  memberGroupId: z.uuid(),
});
export const GroupOccasionParamsSchema = z.object({
  groupId: z.uuid(),
  occasionId: z.uuid(),
});
