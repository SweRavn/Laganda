// SPDX-License-Identifier: AGPL-3.0-only
// The web app's addresses, beside the API's (also on the test server).

import { appConfig } from "./config.ts";

export const webUrl = (path: string) => `${appConfig.apiUrl.replace("://api.", "://")}${path}`;
