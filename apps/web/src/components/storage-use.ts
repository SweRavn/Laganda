// SPDX-License-Identifier: AGPL-3.0-only
// How full the room for pictures and films is (P3.38).
import type { StorageUse } from "@laganda/shared";

/** Whole per cent of the total, rounded down: 100 is when it is full, and no sooner. */
export const usedPercent = ({
  usedBytes,
  trainingTotalGb,
}: Pick<StorageUse, "usedBytes" | "trainingTotalGb">): number =>
  Math.floor((usedBytes / (trainingTotalGb * 1024 ** 3)) * 100);
