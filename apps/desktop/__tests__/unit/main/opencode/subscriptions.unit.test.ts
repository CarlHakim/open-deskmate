import { describe, expect, it, vi } from 'vitest';
vi.mock('electron', () => ({ app: {}, shell: {} }));
import { authorizationLink, subscriptionModels, subscriptionRun, manageSubscription } from '@main/opencode/subscriptions';

describe('subscription routing', () => {
  it('only exposes complete authorization URLs for the requested account', () => {
    const link = 'https://auth.openai.com/oauth/authorize?state=a&client_id=b';
    expect(authorizationLink('chatgpt-plan', link)).toBeUndefined();
    expect(authorizationLink('chatgpt-plan', link + '\n')).toBe(link);
    expect(authorizationLink('google-ai-plan', link + '\n')).toBeUndefined();
    expect(authorizationLink('chatgpt-plan', link.replace('.com', '.com.example') + '\n')).toBeUndefined();
    expect(authorizationLink('google-ai-plan', 'https://accounts.google.com/o/oauth2/v2/auth?state=s&client_id=a\r\n')).toBeTruthy();
  });
  it('separates plan IDs from API models and ignores unrelated providers', () => {
    const output = 'openai/gpt-5.4\nopenai/gpt-5.4\ngoogle/gemini-pro\ngoogle-ai-plan/gemini-4-hydrogen\nopenai/gpt-../foo';
    expect(subscriptionModels('chatgpt-plan', output).models.map(m => m.fullId)).toEqual(['chatgpt-plan/gpt-5.4']);
    expect(subscriptionModels('google-ai-plan', output).models.map(m => m.fullId)).toEqual(['google-ai-plan/gemini-4-hydrogen']);
    expect(subscriptionModels('chatgpt-plan', output).requiresApiKey).toBe(false);
  });
  it('keeps API-key tasks on the existing runtime and refuses unsafe modes before launching', async () => {
    const args = ['run', '--model', 'openai/gpt-5'];
    await expect(subscriptionRun(args, {}, true, false)).resolves.toBeUndefined();
    expect(args[2]).toBe('openai/gpt-5');
    args[2] = 'chatgpt-plan/gpt-5';
    await expect(subscriptionRun(args, {}, true, false)).rejects.toThrow('Reconnect');
    await expect(subscriptionRun(args, {}, false, true)).rejects.toThrow('isolated session');
    await expect(manageSubscription('../test', 'connect')).rejects.toThrow('Unsupported');
  });
});
