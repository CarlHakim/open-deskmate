import type { Page } from '@playwright/test';
import { TEST_TIMEOUTS } from '../config';

export class SettingsPage {
  constructor(private page: Page) {}

  get title() {
    return this.page.getByTestId('settings-title');
  }

  get debugModeToggle() {
    return this.page.getByTestId('settings-debug-toggle');
  }

  get modelSection() {
    return this.page.getByTestId('settings-model-section');
  }

  get modelSelect() {
    return this.page.getByTestId('settings-model-select');
  }

  get providerSection() {
    return this.page.getByTestId('settings-provider-section');
  }

  get apiKeyInput() {
    return this.page.getByTestId('settings-api-key-input');
  }

  get addApiKeyButton() {
    return this.page.getByTestId('settings-add-api-key-button');
  }

  get removeApiKeyButton() {
    return this.page.getByTestId('settings-remove-api-key-button');
  }

  get backButton() {
    return this.page.getByTestId('settings-back-button');
  }

  get sidebarSettingsButton() {
    return this.page.getByTestId('sidebar-settings-button');
  }

  async navigateToSettings() {
    // Click the settings button in sidebar to navigate
    await this.sidebarSettingsButton.click();
    // Wait for settings dialog to be visible
    await this.page.getByRole('dialog', { name: 'Settings' }).waitFor({ state: 'visible', timeout: TEST_TIMEOUTS.NAVIGATION });
    const sections = this.page.getByRole('navigation', { name: 'Settings sections' });
    await sections.getByRole('button', { name: /^Model & API settings/ }).click();
  }

  async openDeveloperSection() {
    await this.page.getByRole('button', { name: 'Advanced', exact: true }).click();
    const sections = this.page.getByRole('navigation', { name: 'Settings sections' });
    await sections.getByRole('button', { name: /^Developer/ }).click();
    await this.debugModeToggle.waitFor({ state: 'visible', timeout: TEST_TIMEOUTS.NAVIGATION });
  }

  async toggleDebugMode() {
    await this.debugModeToggle.click();
  }

  async selectModel(modelName: string) {
    await this.modelSelect.click();
    await this.page.getByText(modelName).click();
  }

  async openKeyEditor(provider = 'Anthropic') {
    const row = this.page.getByRole('button', { name: provider, exact: true });
    if (await row.getAttribute('aria-expanded') !== 'true') await row.click();
  }

  async addApiKey(provider: string, key: string) {
    await this.openKeyEditor(provider);
    await this.apiKeyInput.fill(key);
    await this.addApiKeyButton.click();
  }
}
