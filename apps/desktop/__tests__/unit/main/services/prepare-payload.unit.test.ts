import { expect, it, vi } from 'vitest';
import { preparePayloadForSend } from '@main/services/context/prepare-payload';
import { setTaskModelOverride, clearTaskModelOverride } from '@main/store/taskModelOverrides';
import { listEnabledTaskTools, resetTaskScopedToolDiscovery } from '@main/services/toolsets';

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

it.each(['chatgpt-plan', 'google-ai-plan'])('does not open API key storage for a %s task override', async provider => {
  const taskId = 'subscription-override';
  setTaskModelOverride(taskId, { provider, model: provider + '/test' });
  try {
    // The secureStorage mock deliberately has no getApiKey implementation.
    const result = await preparePayloadForSend({ taskId, userMessage: 'test', requireApiKey: true });
    expect(result.provider).toBe(provider);
    expect(result.resumeSystemPromptAppend).toContain('All notes');
  } finally { clearTaskModelOverride(taskId); }
});

it('previews the same prompt and tool costs as sending, without enabling tools while typing', async () => {
  const taskId = 'preview-tool-costs';
  const scope = { taskId, deferredToolDiscoveryEnabled: true };
  const turn = {
    taskId, userMessage: 'List files in this repository', deferredToolDiscoveryOverride: true, requireApiKey: false,
  };
  try {
    const preview = await preparePayloadForSend({ ...turn, previewOnly: true });
    expect(listEnabledTaskTools(scope).runtime.enabledToolsetIds).toEqual(['chat_safe']);
    const sent = await preparePayloadForSend(turn);
    expect(listEnabledTaskTools(scope).runtime.enabledToolsetIds).toEqual(['chat_safe', 'coding']);
    expect(preview.systemPromptAppend).toEqual(sent.systemPromptAppend);
    expect(preview.estimate).toEqual(sent.estimate);
  } finally {
    resetTaskScopedToolDiscovery(scope);
  }
});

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
  expect((await prepare(false, 'refactor')).systemPromptAppend).not.toContain('independent files in one response');
});

it('keeps the full Chat memory in the common prefix across different skills', async () => {
  const prepare = (userMessage: string) => preparePayloadForSend({
    userMessage, baseSystemPromptAppend: 'Custom policy', requireApiKey: false,
  });
  const first = await prepare('refactor');
  const followUp = await prepare('review');
  for (const key of ['systemPromptAppend', 'resumeSystemPromptAppend'] as const) {
    expect(first[key]).toContain('Custom policy\n\nAll notes\n\nSkill for refactor');
    expect(followUp[key]).toBe(first[key].replace('Skill for refactor', 'Skill for review'));
  }
});

it('omits saved memories and automatic skills on private previews, sends and follow-ups', async () => {
  for (const previewOnly of [true, false]) {
    const prepared = await preparePayloadForSend({
      privacyMode: 'incognito', userMessage: 'private marker', requireApiKey: false, previewOnly,
    });
    for (const prompt of [prepared.systemPromptAppend, prepared.resumeSystemPromptAppend]) {
      expect(prompt).not.toContain('All notes');
      expect(prompt).not.toContain('Skill for private marker');
    }
    expect(prepared.selectedSkillIds).toEqual([]);
  }
});

it('keeps desktop-wide memories out of gateway prompts and resumes while preserving agent skills', async () => {
  const turn = { userMessage: 'reply', baseSystemPromptAppend: 'Custom policy', requireApiKey: false };
  const result = await preparePayloadForSend({ ...turn, gatewayConversation: true });
  for (const key of ['systemPromptAppend','resumeSystemPromptAppend'] as const) {
    expect(result[key]).not.toContain('All notes');
    expect(result[key]).toContain('Custom policy');
    expect(result[key]).toContain('Skill for reply');
  }
  expect((await preparePayloadForSend(turn)).systemPromptAppend).toContain('All notes');
});
