// SPDX-License-Identifier: AGPL-3.0-only
// Known vulnerabilities (S.8, ADR 0111), as the worker's nightly look leaves
// them: one that may matter, and others that do not, each for its own reason
// (judged harmless, less serious, only in the app, only in tools, a judgement
// whose day has come). All made up, with names that say so, so that
// /ops/vulnerabilities shows something in development, where no image says
// which libraries run.

import type { DemoStep } from "../environment.ts";

const FOUND = `
  INSERT INTO ops.vulnerabilities (advisory, aliases, library, version, severity, places, summary,
    fixed_in, judgement, judged_until, sort, notified_at)
  VALUES
    ('DEMO-2027-0001', '{CVE-2027-00001}', 'example-web-server', '4.2.0', 'high', '{server}',
      'Example: a crafted request makes the server stop answering', '4.2.1', NULL, NULL, 1, now()),
    ('DEMO-2027-0002', '{}', 'example-template', '2.0.3', 'critical', '{server,app}',
      'Example: a template from a user can run code', '3.0.0',
      'example-template 2.0.3: renders only the templates that come with the product; no text from a user reaches it.',
      (now() AT TIME ZONE 'UTC')::date + 30, 0, NULL),
    ('DEMO-2027-0003', '{}', 'example-image-tool', '1.8.0', 'moderate', '{server}',
      'Example: a large picture takes a long time to read', NULL, NULL, NULL, 3, NULL),
    ('DEMO-2027-0004', '{}', 'example-app-widget', '0.9.1', 'low', '{app}',
      'Example: a long text is cut off in the wrong place', '0.9.2', NULL, NULL, 14, NULL),
    ('DEMO-2027-0005', '{}', 'example-test-runner', '9.1.0', 'high', '{tools}',
      'Example: a test file from somebody else can read other files', '10.0.0',
      'example-test-runner 9.1.0: runs our own tests only.',
      (now() AT TIME ZONE 'UTC')::date - 3, 21, NULL)
  ON CONFLICT (advisory, library, version) DO NOTHING;
  INSERT INTO ops.vulnerability_look (one, looked_at, succeeded_at, failure, advisories, libraries)
  VALUES (true, now() - interval '5 hours', now() - interval '5 hours', NULL, 235096, 1596)
  ON CONFLICT (one) DO NOTHING;`;

export const vulnerabilitiesDemoStep: DemoStep = {
  name: "vulnerabilities",
  async run(env) {
    await env.admin(FOUND);
  },
};
