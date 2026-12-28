// SPDX-License-Identifier: AGPL-3.0-only
import "../globals.css";

import type { ReactNode } from "react";

import { AppFrame } from "../../components/app-frame.tsx";
import { StyledBy } from "../../components/styled-by.tsx";

export default function SignedInLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <StyledBy sheet="globals" />
      <AppFrame>{children}</AppFrame>
    </>
  );
}
