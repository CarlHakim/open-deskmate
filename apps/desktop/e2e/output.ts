import { join } from 'node:path';

// CI uploads these files after Playwright exits. Local runs are disposable by default.
export const temporaryResults =
  process.env.ODM_TEST_DIR && !process.env.CI && process.env.ODM_KEEP_REPORTS !== '1'
    ? join(process.env.ODM_TEST_DIR, 'playwright-results')
    : undefined;
