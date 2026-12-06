import { test as base, _electron as electron, ElectronApplication, Page } from '@playwright/test';
import { fileURLToPath } from 'url';
import { dirname, join, resolve } from 'path';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { TEST_TIMEOUTS } from '../config';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

/**
 * Custom fixtures for Electron E2E testing.
 */
type ElectronFixtures = {
  /** The Electron application instance */
  electronApp: ElectronApplication;
  /** The main renderer window (not DevTools) */
  window: Page;
};

/**
 * Extended Playwright test with Electron fixtures.
 * Each test gets a fresh app instance to ensure isolation.
 */
export const test = base.extend<ElectronFixtures>({
  electronApp: async ({}, use) => {
    const mainPath = resolve(__dirname, '../../dist-electron/main/index.js');

    const profileDir = await mkdtemp(join(tmpdir(), 'open-deskmate-e2e-'));
    try {
      const app = await electron.launch({
        args: [mainPath, '--e2e-skip-auth', '--e2e-mock-tasks', `--user-data-dir=${profileDir}`],
        env: {
          ...process.env,
          E2E_SKIP_AUTH: '1',
          E2E_MOCK_TASK_EVENTS: '1',
          NODE_ENV: 'test',
        },
      });
      try {
        await use(app);
      } finally {
        await app.close();
      }
    } finally {
      await rm(profileDir, { recursive: true, force: true, maxRetries: 3 });
    }
  },

  window: async ({ electronApp }, use) => {
    // Get the first window - DevTools is disabled in E2E mode
    const window = await electronApp.firstWindow();

    // Wait for page to be fully loaded
    await window.waitForLoadState('load');

    // Wait for React hydration by checking for a core UI element
    await window.waitForSelector('[data-testid="task-input-textarea"]', {
      state: 'visible',
      timeout: TEST_TIMEOUTS.NAVIGATION,
    });

    await use(window);
  },
});

export { expect } from '@playwright/test';
