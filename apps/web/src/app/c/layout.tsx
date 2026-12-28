// SPDX-License-Identifier: AGPL-3.0-only
// The style sheet of the clubs' public pages, also for the 404 of an address
// that is no club's (not-found.tsx beside this file).
import "./public.css";

import type { ReactNode } from "react";

import { StyledBy } from "../../components/styled-by.tsx";

export default function PublicStyles({ children }: { children: ReactNode }) {
  return (
    <>
      <StyledBy sheet="public" />
      {children}
    </>
  );
}
