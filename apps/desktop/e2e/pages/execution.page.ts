import type { Page } from '@playwright/test';
import { expect } from '@playwright/test';
import { TEST_TIMEOUTS } from '../config';

export class ExecutionPage {
  constructor(private page: Page) {}

  get statusBadge() {
    return this.page.getByTestId('execution-status-badge');
  }

  get cancelButton() {
    return this.page.getByTestId('execution-stop-button');
  }

  get thinkingIndicator() {
    return this.page.getByTestId('execution-thinking-indicator');
  }

  get followUpInput() {
    return this.page.getByTestId('execution-follow-up-input');
  }

  get stopButton() {
    return this.page.getByTestId('execution-stop-button');
  }

  get permissionModal() {
    return this.page.getByTestId('global-permission-modal');
  }

  get allowButton() {
    return this.page.getByTestId('permission-allow-button');
  }

  get denyButton() {
    return this.page.getByTestId('permission-deny-button');
  }

  async waitForComplete() {
    // Wait for status badge to show a completed state (not running)
    await expect(this.statusBadge).toHaveText(/completed|failed|stopped|cancelled/i, {
      timeout: TEST_TIMEOUTS.PERMISSION_MODAL,
    });
  }
}
