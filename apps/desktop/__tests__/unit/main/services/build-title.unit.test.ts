import { expect, it, vi } from 'vitest';

vi.mock('@main/store/secureStorage', () => ({ getApiKey: vi.fn() }));
vi.mock('@main/services/agent-context', () => ({ resolveSelectedModelForAgent: vi.fn() }));
vi.mock('@main/services/model-providers', () => ({}));
import { getApiKey } from '@main/store/secureStorage';
import { generateTaskSummary } from '@main/services/summarizer';

it('uses only the Build goal as a local title, without a provider request', async () => {
  const title = await generateTaskSummary('Build Mode goal:\nCheck sign-in\n\nWorkspace: /private\nProject type: react', undefined, true);
  expect(title).toBe('Check sign-in');
  expect(getApiKey).not.toHaveBeenCalled();
});
