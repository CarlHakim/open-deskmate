import { expect, it, vi } from 'vitest';

vi.mock('@main/store/secureStorage', () => ({ getApiKey: vi.fn() }));
vi.mock('@main/services/agent-context', () => ({ resolveSelectedModelForAgent: vi.fn() }));
vi.mock('@main/services/model-providers', () => ({}));
import { getApiKey } from '@main/store/secureStorage';
import { generateTaskSummary } from '@main/services/summarizer';

it('derives regular Chat titles locally when a provider key is available', async () => {
  const request = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected title request'));
  vi.mocked(getApiKey).mockResolvedValue('synthetic-test-key');
  try {
    expect(await generateTaskSummary('Review my\nworkspace notes', 'main')).toBe('Review my workspace notes');
    expect(getApiKey).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
  } finally {
    request.mockRestore();
    vi.mocked(getApiKey).mockReset();
  }
});

it('uses only the Build goal as a local title, without a provider request', async () => {
  const title = await generateTaskSummary('Build Mode goal:\nCheck sign-in\n\nWorkspace: /private\nProject type: react', undefined, true);
  expect(title).toBe('Check sign-in');
  expect(getApiKey).not.toHaveBeenCalled();
});
