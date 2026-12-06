import { expect, it, vi } from 'vitest';
import { preparePayloadForSend } from '@main/services/context/prepare-payload';

vi.mock('@main/services/agent-context', () => ({
  getAgentContext: () => ({ agent: {} }),
  resolveSelectedModelForAgent: () => ({ provider: 'openai', model: 'test' }),
}));
vi.mock('@main/services/context/model-registry', () => ({
  getModelEntry: () => ({ fullId: 'openai/test', contextLimitTokens: 32_000, defaultMaxOutputTokens: 4096 }),
}));
vi.mock('@main/store/appSettings', () => ({ getOllamaConfig: () => null }));
vi.mock('@main/store/secureStorage', () => ({}));
vi.mock('@main/opencode/custom-mcp-registry', () => ({ getCustomMcpRegistryPath: () => '' }));
vi.mock('@main/opencode/config-generator', () => ({
  getSkillsPath: () => '',
  normalizeOllamaToolMode: () => 'off',
  buildOpenCodeSystemPrompt: ({ systemPromptAppend }: { systemPromptAppend: string }) => systemPromptAppend,
}));
vi.mock('@main/services/memory', () => ({
  buildMemoryPrompt: (_: unknown, build: unknown) => build ? 'Project notes' : 'All notes',
}));
vi.mock('@main/services/user-skills', () => ({
  ensureUserSkillsWatcher: () => {},
  buildUserSkillsPromptBundle: ({ userMessage }: { userMessage: string }) => ({
    prompt: `Skill for ${userMessage}`, selectedSkillIds: [],
  }),
}));
vi.mock('@main/services/toolsets', () => ({
  resolveRuntimeToolsetIds: () => [],
  preEnableDeferredToolsetsForPrompt: () => {},
  resolveToolDiscoveryRuntimeMetadata: () => ({ enabledToolsetIds: [] }),
  resolveToolsets: () => ({ promptSummary: '' }),
}));

it('batches only approved independent edits in Build and keeps project notes before variable skills', async () => {
  const prepare = (buildMode: boolean, userMessage: string) => preparePayloadForSend({
    buildMode, userMessage, baseSystemPromptAppend: 'Custom policy', requireApiKey: false,
  });
  const first = (await prepare(true, 'refactor')).resumeSystemPromptAppend;
  const second = (await prepare(true, 'review')).resumeSystemPromptAppend;
  expect(first).toContain('After all required approvals');
  expect(first).toContain('independent files in one response');
  expect(first).toContain('Never run concurrent writes to the same file');
  expect(first).toContain('Custom policy\n\nProject notes\n\nSkill for refactor');
  expect(second).toBe(first.replace('Skill for refactor', 'Skill for review'));
  const chat = (await prepare(false, 'refactor')).systemPromptAppend;
  expect(chat).not.toContain('independent files in one response');
  expect(chat).toContain('Custom policy\n\nSkill for refactor\n\nAll notes');
});
