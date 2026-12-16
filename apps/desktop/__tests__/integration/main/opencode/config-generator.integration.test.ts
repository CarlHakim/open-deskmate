/**
 * Integration tests for OpenCode config generator
 *
 * Tests the config-generator module which creates OpenCode configuration files
 * with MCP servers, agent definitions, and system prompts.
 *
 * NOTE: This is a TRUE integration test.
 * - Uses REAL filesystem operations with temp directories
 * - Only mocks external dependencies (electron APIs)
 *
 * Mocked external services:
 * - electron.app: Native Electron APIs (getPath, getAppPath, isPackaged)
 *
 * Real implementations used:
 * - fs: Real filesystem operations in temp directories
 * - path: Real path operations
 *
 * @module __tests__/integration/main/opencode/config-generator.integration.test
 */

import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import path from 'path';
import fs from 'fs';
import os from 'os';

// Create temp directories for each test
let tempUserDataDir: string;
let tempAppDir: string;

// Mock only the external electron module
const mockApp = {
  isPackaged: false,
  getAppPath: vi.fn(() => tempAppDir),
  getPath: vi.fn((name: string) => {
    if (name === 'userData') return tempUserDataDir;
    return path.join(tempUserDataDir, name);
  }),
};

vi.mock('electron', () => ({
  app: mockApp,
}));

// Mock permission-api module (internal but exports a constant we need)
vi.mock('@main/permission-api', () => ({
  PERMISSION_API_PORT: 9999,
}));

describe('OpenCode Config Generator Integration', () => {
  let originalEnv: NodeJS.ProcessEnv;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    originalEnv = { ...process.env };
    mockApp.isPackaged = false;

    // Create real temp directories for each test
    tempUserDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'opencode-config-test-userData-'));
    tempAppDir = fs.mkdtempSync(path.join(os.tmpdir(), 'opencode-config-test-app-'));

    // Create skills directory structure in temp app dir
    const skillsDir = path.join(tempAppDir, 'skills');
    fs.mkdirSync(skillsDir, { recursive: true });
    fs.mkdirSync(path.join(skillsDir, 'file-permission', 'src'), { recursive: true });
    fs.writeFileSync(path.join(skillsDir, 'file-permission', 'src', 'index.ts'), '// mock file');

    // Update mock to use temp directories
    mockApp.getAppPath.mockReturnValue(tempAppDir);
    mockApp.getPath.mockImplementation((name: string) => {
      if (name === 'userData') return tempUserDataDir;
      return path.join(tempUserDataDir, name);
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    process.env = originalEnv;

    // Clean up temp directories
    try {
      fs.rmSync(tempUserDataDir, { recursive: true, force: true });
      fs.rmSync(tempAppDir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup errors
    }
  });

  describe('getSkillsPath()', () => {
    describe('Development Mode', () => {
      // The first import transforms the full config generator dependency tree on Windows CI.
      it('should return skills path relative to app path in dev mode', { timeout: 30_000 }, async () => {
        // Arrange
        mockApp.isPackaged = false;

        // Act
        const { getSkillsPath } = await import('@main/opencode/config-generator');
        const result = getSkillsPath();

        // Assert
        expect(result).toBe(path.join(tempAppDir, 'skills'));
      });
    });

    describe('Packaged Mode', () => {
      it('should return skills path in resources folder when packaged', async () => {
        // Arrange
        mockApp.isPackaged = true;
        const resourcesPath = path.join(tempAppDir, 'Resources');
        fs.mkdirSync(resourcesPath, { recursive: true });
        (process as NodeJS.Process & { resourcesPath: string }).resourcesPath = resourcesPath;

        // Act
        const { getSkillsPath } = await import('@main/opencode/config-generator');
        const result = getSkillsPath();

        // Assert
        expect(result).toBe(path.join(resourcesPath, 'skills'));
      });
    });
  });

  describe('generateOpenCodeConfig()', () => {
    it.runIf(process.platform === 'win32')('routes packaged tools to compiled servers and only loads Ollama when selected', async () => {
      mockApp.isPackaged = true;
      const original = process.resourcesPath;
      const resources = path.join(tempAppDir, 'resources');
      const node = path.join(resources, 'nodejs', process.arch, 'node.exe');
      fs.mkdirSync(path.dirname(node), { recursive: true });
      fs.writeFileSync(node, '');
      process.resourcesPath = resources;
      try {
        const { setTaskModelOverride, clearTaskModelOverride } = await import('@main/store/taskModelOverrides');
        const { generateOpenCodeConfig } = await import('@main/opencode/config-generator');
        const taskId = 'packaged-test';
        setTaskModelOverride(taskId, { provider: 'chatgpt-plan', model: 'chatgpt-plan/gpt-5.4' });
        const file = await generateOpenCodeConfig({ taskId, buildMode: true, bindTaskTools: true, allowUserQuestions: true });
        const config = JSON.parse(fs.readFileSync(file, 'utf8'));
        expect(config.disabled_providers).toContain('ollama');
        for (const name of ['node-tools', 'file-permission', 'memory-tools', 'canvas', 'build-runtime-tools', 'ask-user-question']) {
          expect(config.mcp[name].command).toEqual([
            name === 'memory-tools' ? node : process.execPath, path.join(resources, 'skills', name, 'server.mjs'),
          ]);
        }
        setTaskModelOverride(taskId, { provider: 'ollama', model: 'ollama/test' });
        const local = JSON.parse(fs.readFileSync(await generateOpenCodeConfig({ taskId }), 'utf8'));
        expect(local.disabled_providers).toBeUndefined();
        clearTaskModelOverride(taskId);
      } finally { process.resourcesPath = original; }
    });

    it.each([false, true])('offers the authenticated question tool to interactive desktop tasks (Build=%s)', async buildMode => {
      const { generateOpenCodeConfig } = await import('@main/opencode/config-generator');
      const configured = await generateOpenCodeConfig({ taskId: 'interactive', bindTaskTools: true, allowUserQuestions: true, buildMode });
      const config = JSON.parse(fs.readFileSync(configured, 'utf8'));
      expect(config.mcp['ask-user-question'].environment.OPENDESKMATE_TOOL_SCOPE).toBe('{env:OPENDESKMATE_TOOL_SCOPE}');
      expect(Object.values(config.agent)[0]).toMatchObject({ prompt: expect.stringContaining('ask-user-question_ask') });
      const background = await generateOpenCodeConfig({ taskId: 'background', bindTaskTools: true, buildMode });
      expect(JSON.parse(fs.readFileSync(background, 'utf8')).mcp['ask-user-question']).toBeUndefined();
    });

    it('should create config directory if it does not exist', async () => {
      // Arrange - config dir does not exist initially

      // Act
      const { generateOpenCodeConfig } = await import('@main/opencode/config-generator');
      await generateOpenCodeConfig();

      // Assert - verify directory was created using real fs
      const configDir = path.join(tempUserDataDir, 'opencode');
      expect(fs.existsSync(configDir)).toBe(true);
    });

    it('should not recreate directory if it already exists', async () => {
      // Arrange - create config dir beforehand
      const configDir = path.join(tempUserDataDir, 'opencode');
      fs.mkdirSync(configDir, { recursive: true });
      const statBefore = fs.statSync(configDir);

      // Act
      const { generateOpenCodeConfig } = await import('@main/opencode/config-generator');
      await generateOpenCodeConfig();

      // Assert - directory still exists, no error
      expect(fs.existsSync(configDir)).toBe(true);
    });

    it('should write config file with correct structure', async () => {
      // Act
      const { generateOpenCodeConfig } = await import('@main/opencode/config-generator');
      const configPath = await generateOpenCodeConfig();

      // Assert - read the real file
      expect(fs.existsSync(configPath)).toBe(true);
      const configContent = fs.readFileSync(configPath, 'utf-8');
      const config = JSON.parse(configContent);

      expect(config.$schema).toBe('https://opencode.ai/config.json');
      expect(config.default_agent).toBe('accomplish');
      expect(config.permission).toMatchObject({ '*': 'allow' });
      // We intentionally do not set enabled_providers. Some OpenCode builds ship
      // with only a subset of providers; forcing a list can produce "no providers found"
      // and the CLI exits without emitting NDJSON, leaving the UI stuck on "Thinking...".
      expect(config.enabled_providers).toBeUndefined();
    });

    it('should include accomplish agent configuration', async () => {
      // Act
      const { generateOpenCodeConfig } = await import('@main/opencode/config-generator');
      const configPath = await generateOpenCodeConfig();

      // Assert
      const config = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
      const agent = config.agent['accomplish'];

      expect(agent).toBeDefined();
      expect(agent.description).toBe('Browser automation assistant using dev-browser');
      expect(agent.mode).toBe('primary');
      expect(typeof agent.prompt).toBe('string');
      expect(agent.prompt.length).toBeGreaterThan(0);
    });

    it('should include MCP server configuration for file-permission', async () => {
      // Act
      const { generateOpenCodeConfig } = await import('@main/opencode/config-generator');
      const configPath = await generateOpenCodeConfig();

      // Assert
      const config = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
      const filePermission = config.mcp['file-permission'];

      expect(filePermission).toBeDefined();
      expect(filePermission.type).toBe('local');
      expect(filePermission.enabled).toBe(true);
      expect(filePermission.command[0]).toBe('npx');
      expect(filePermission.command[1]).toBe('tsx');
      expect(filePermission.environment.PERMISSION_API_PORT).toBe('9999');
    });

    it('should inject skills path into system prompt', async () => {
      // Act
      const { generateOpenCodeConfig } = await import('@main/opencode/config-generator');
      const configPath = await generateOpenCodeConfig();

      // Assert
      const config = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
      const prompt = config.agent['accomplish'].prompt;
      const skillsPath = path.join(tempAppDir, 'skills');

      // Prompt should contain the actual skills path, not the template placeholder
      expect(prompt).toContain(skillsPath);
      expect(prompt).not.toContain('{{SKILLS_PATH}}');
    });

    it('should set OPENCODE_CONFIG environment variable after generation', async () => {
      // Act
      const { generateOpenCodeConfig } = await import('@main/opencode/config-generator');
      const configPath = await generateOpenCodeConfig();

      // Assert
      expect(process.env.OPENCODE_CONFIG).toBe(configPath);
      expect(configPath).toBe(path.join(tempUserDataDir, 'opencode', 'agents', 'main', 'opencode.json'));
    });

    it('isolates Build limits from Chat and installs the bundled request guard', async () => {
      const { generateOpenCodeConfig, ACCOMPLISH_AGENT_NAME } = await import('@main/opencode/config-generator');
      const build = await generateOpenCodeConfig({
        buildMode: true,
        includeBrowserSkill: false,
        systemPromptAppend: 'Current workspace instructions',
      });
      const chat = await generateOpenCodeConfig();
      const config = JSON.parse(fs.readFileSync(build, 'utf8'));
      // A fixed step limit disables tools even when work is progressing.
      expect(config.agent[ACCOMPLISH_AGENT_NAME].steps).toBeUndefined();
      const prompt = config.agent[ACCOMPLISH_AGENT_NAME].prompt;
      expect(prompt).toContain('<skill name="build-runtime-tools">');
      expect(prompt).toContain('run_quality_checks');
      expect(prompt).toContain('run_ui_interaction_test');
      expect(prompt).not.toContain('<skill name="dev-browser">');
      expect(prompt.trimEnd().endsWith('Current workspace instructions')).toBe(true);
      expect(config.tool_output.max_bytes).toBe(8192);
      const guard = new URL(config.plugin[0] + '/index.ts');
      expect(guard.pathname.endsWith('/odm-build-v2/index.ts')).toBe(true);
      // These run under the bundled CLI; its relative imports resolve from the generated config directory.
      for (const name of ['tool-outcome.ts', 'edit-boundary.ts', 'request-guards.ts', 'build-action-recovery.ts', 'build-repeat-guard.ts', 'approved-source-files.ts', 'evidence-placement.ts', 'build-budget-transport.ts']) {
        expect(fs.readFileSync(new URL(name, guard), 'utf8')).toBe(fs.readFileSync(new URL('../../../../src/main/opencode/' + name, import.meta.url), 'utf8'));
      }
      const regular = JSON.parse(fs.readFileSync(chat, 'utf8'));
      expect(regular.tool_output).toBeUndefined();
      expect(regular.plugin.some((file: string) => file.endsWith('/odm-build-v2'))).toBe(false);
      expect(config.plugin.some((file: string) => file.endsWith('/odm-build-v2'))).toBe(true);
    });

    it('binds messaging to a task without exposing other node tools in a messaging-only session', async () => {
      const { generateOpenCodeConfig } = await import('@main/opencode/config-generator');
      const file = await generateOpenCodeConfig({
        bindTaskTools: true, deferredToolDiscoveryOverride: true, taskId: 'test-messaging',
        toolsetOverrideIds: ['messaging_safe'],
      });
      const { mcp } = JSON.parse(fs.readFileSync(file, 'utf8'));
      expect(mcp['node-tools'].environment).toMatchObject({
        OPENDESKMATE_MESSAGING_ONLY: '1', OPENDESKMATE_TOOL_SCOPE: '{env:OPENDESKMATE_TOOL_SCOPE}',
      });
      expect(mcp['memory-tools']).toBeUndefined();
      expect(mcp['file-permission']).toBeUndefined();
    });

    it.each([false, true])('includes the current discovery manual once and preserves the prepared context (build=%s)', async (buildMode) => {
      const { generateOpenCodeConfig, ACCOMPLISH_AGENT_NAME } = await import('@main/opencode/config-generator');
      const options = { buildMode, deferredToolDiscoveryOverride: true, taskId: 'test-discovery' };
      const getPrompt = async (systemPromptAppend?: string): Promise<string> => {
        const file = await generateOpenCodeConfig({ ...options, systemPromptAppend });
        return JSON.parse(fs.readFileSync(file, 'utf8')).agent[ACCOMPLISH_AGENT_NAME].prompt;
      };
      const manual = (await getPrompt()).match(/<deferred_tool_discovery>[\s\S]*?<\/deferred_tool_discovery>/)?.[0];
      expect(manual).toBeTruthy();
      const context = 'Recent conversation:\nuser: Use the green theme.\nassistant: I saved your choice.';
      const result = await getPrompt(`${manual}\n\n${context}`);
      expect(result.match(/<deferred_tool_discovery>/g)).toHaveLength(1);
      expect(result.trimEnd().endsWith(`${manual}\n\n${context}`)).toBe(true);

      const partial = '<deferred_tool_discovery>Custom workflow</deferred_tool_discovery>';
      const withPartial = await getPrompt(partial);
      expect(withPartial).toContain(manual);
      expect(withPartial.trimEnd().endsWith(partial)).toBe(true);
    });

    it('keeps private model data, transcript, config and memory tools separate from regular Chat', async () => {
      const { generateOpenCodeConfig } = await import('@main/opencode/config-generator');
      const { privateSessionDirectory, privateSessionLog, privateSessionEnvironment, closePrivateSessions } =
        await import('@main/runtime/private-session');
      const normalPath = await generateOpenCodeConfig({ systemPromptAppend: 'regular-marker' });
      const folder = privateSessionDirectory('private-id');
      const privatePath = await generateOpenCodeConfig({ taskId: 'private-id', privateDirectory: folder, systemPromptAppend: 'private-marker' });
      expect(privateSessionDirectory('private-id')).toBe(folder);
      expect(privateSessionDirectory('second-private-id')).not.toBe(folder);
      const config = JSON.parse(fs.readFileSync(privatePath, 'utf8'));
      expect(config.mcp['memory-tools']).toBeUndefined();
      expect(JSON.stringify(config)).not.toContain('regular-marker');
      expect(process.env.OPENCODE_CONFIG).toBe(normalPath);
      expect(fs.readFileSync(normalPath, 'utf8')).not.toContain('private-marker');
      expect(path.dirname(privateSessionEnvironment('private-id').OPENCODE_DB!)).toBe(folder);
      fs.writeFileSync(privateSessionLog('private-id'), 'private-follow-up');
      closePrivateSessions();
      expect(fs.existsSync(folder)).toBe(false);
      expect(fs.existsSync(normalPath)).toBe(true);
    });

    it('should return the config file path', async () => {
      // Act
      const { generateOpenCodeConfig } = await import('@main/opencode/config-generator');
      const result = await generateOpenCodeConfig();

      // Assert
      expect(result).toBe(path.join(tempUserDataDir, 'opencode', 'agents', 'main', 'opencode.json'));
      expect(fs.existsSync(result)).toBe(true);
    });

    it('should normalize MiniMax custom provider base URL from /v to /v1', async () => {
      // Arrange
      const { upsertCustomModelProvider } = await import('@main/store/modelProviders');
      upsertCustomModelProvider({
        id: 'minimax',
        name: 'MiniMax',
        requiresApiKey: true,
        baseUrl: 'https://api.minimax.io/v',
        models: [
          {
            id: 'MiniMax-M2.5',
            displayName: 'MiniMax M2.5',
            provider: 'minimax',
            fullId: 'minimax/MiniMax-M2.5',
          },
        ],
      });

      // Act
      const { generateOpenCodeConfig } = await import('@main/opencode/config-generator');
      const configPath = await generateOpenCodeConfig();

      // Assert
      const config = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
      expect(config.provider?.minimax?.options?.baseURL).toBe('https://api.minimax.io/v1');
    });
  });

  describe('getOpenCodeConfigPath()', () => {
    it('should return config path in userData directory', async () => {
      // Act
      const { getOpenCodeConfigPath } = await import('@main/opencode/config-generator');
      const result = getOpenCodeConfigPath();

      // Assert
      expect(result).toBe(path.join(tempUserDataDir, 'opencode', 'agents', 'main', 'opencode.json'));
    });
  });

  describe('System Prompt Content', () => {
    it('should include browser automation guidance', async () => {
      // Act
      const { generateOpenCodeConfig } = await import('@main/opencode/config-generator');
      const configPath = await generateOpenCodeConfig();

      // Assert
      const config = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
      const prompt = config.agent['accomplish'].prompt;

      expect(prompt).toContain('browser');
      expect(prompt.toLowerCase()).toContain('playwright');
    });

    it('should include file permission rules', async () => {
      // Act
      const { generateOpenCodeConfig } = await import('@main/opencode/config-generator');
      const configPath = await generateOpenCodeConfig();

      // Assert
      const config = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
      const prompt = config.agent['accomplish'].prompt;

      expect(prompt).toContain('FILE PERMISSION WORKFLOW');
      expect(prompt).toContain('request_file_permission');
      expect(prompt).toContain('Workspace-local file operations are allowed directly.');
      expect(prompt).toContain('Do NOT call file-permission_request_file_permission first.');
    });

    it.each([true, false])('keeps strict workspace policy in the prompt (build=%s)', async (buildMode) => {
      // Act
      const { buildOpenCodeSystemPrompt } = await import('@main/opencode/config-generator');
      const prompt = buildOpenCodeSystemPrompt({
        buildMode,
        skillsPath: path.join(tempAppDir, 'skills'),
        customMcpRegistryPath: path.join(tempUserDataDir, 'opencode', 'custom-mcp-servers.json'),
        permissionSettings: {
          file: {
            allowWorkspaceWritesWithoutPrompt: false,
            allowTaskScopedAllowAll: true,
            defaultDecision: 'prompt',
          },
          runtime: {
            defaultToolDecision: 'prompt',
            defaultQuestionDecision: 'prompt',
            allowedToolNames: [],
            blockedToolNames: [],
          },
          audit: {
            maxEntries: 200,
          },
        },
      });

      // Assert
      expect(prompt).toContain('Workspace-local file operations are NOT auto-allowed');
      expect(prompt).toContain('Before creating, modifying, renaming, moving, overwriting, or deleting a file in the workspace');
      expect(prompt).not.toContain('Workspace-local file operations are allowed directly.');
      expect(prompt).toContain('DO NOT perform the file operation');
      if (buildMode) expect(prompt).not.toContain('Do not use it for ordinary create/edit/write operations');
    });

    it('keeps the Build prefix stable and substantially shorter with and without browser tools', async () => {
      const { buildOpenCodeSystemPrompt } = await import('@main/opencode/config-generator');
      const params = { skillsPath: 'skills', customMcpRegistryPath: 'registry.json' };
      const base = buildOpenCodeSystemPrompt({ ...params, buildMode: true, includeBrowserSkill: false });
      const withBrowser = buildOpenCodeSystemPrompt({ ...params, buildMode: true, includeBrowserSkill: true });
      expect(withBrowser.startsWith(base)).toBe(true);
      expect(base.length).toBeLessThan(0.6 * buildOpenCodeSystemPrompt({ ...params, includeBrowserSkill: false }).length);
      expect(withBrowser.length).toBeLessThan(0.5 * buildOpenCodeSystemPrompt(params).length);
      for (const required of [
        'NODE_BIN_PATH', 'registry.json', 'file-permission_request_file_permission',
        'DO NOT perform the outside-workspace file operation', 'AI access', 'allowlists',
        'get explicit user approval', 'attached-file-safety',
      ]) expect(base).toContain(required);
      for (const required of ['wsEndpoint', 'skills/dev-browser', 'ACCOMPLISH_TASK_ID', 'getAISnapshot', 'login-pages']) {
        expect(withBrowser).toContain(required);
      }
      if (process.platform === 'win32') {
        expect(base).toContain('Follow the shell named by the command tool');
        expect(base).toContain('avoid && in PowerShell 5.1');
        const powershell = withBrowser.split('\n').find(line => line.startsWith('PowerShell:'));
        expect(powershell).toContain('$env:NODE_BIN_PATH');
        expect(powershell).toContain('${env:ACCOMPLISH_TASK_ID}');
        expect(powershell).not.toContain('&&');
        expect(withBrowser).toContain('cmd.exe only:');
      }
    });

    it('should include user confirmation guidance', async () => {
      // Act
      const { generateOpenCodeConfig } = await import('@main/opencode/config-generator');
      const configPath = await generateOpenCodeConfig();

      // Assert
      const config = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
      const prompt = config.agent['accomplish'].prompt;

      expect(prompt).toContain('user-confirmations');
      expect(prompt).toContain('get explicit user approval');
    });
  });

  describe('ACCOMPLISH_AGENT_NAME Export', () => {
    it('should export the agent name constant', async () => {
      // Act
      const { ACCOMPLISH_AGENT_NAME } = await import('@main/opencode/config-generator');

      // Assert
      expect(ACCOMPLISH_AGENT_NAME).toBe('accomplish');
    });
  });

  describe('Config File Persistence', () => {
    it('should overwrite existing config file on regeneration', async () => {
      // Arrange - generate config first time
      const { generateOpenCodeConfig } = await import('@main/opencode/config-generator');
      const firstPath = await generateOpenCodeConfig();
      const firstContent = fs.readFileSync(firstPath, 'utf-8');

      // Reset modules to re-run generator
      vi.resetModules();

      // Act - generate again
      const { generateOpenCodeConfig: regenerate } = await import('@main/opencode/config-generator');
      const secondPath = await regenerate();
      const secondContent = fs.readFileSync(secondPath, 'utf-8');

      // Assert - same path, same content structure
      expect(firstPath).toBe(secondPath);
      expect(JSON.parse(firstContent).$schema).toBe(JSON.parse(secondContent).$schema);
    });

    it('should create valid JSON that can be parsed', async () => {
      // Act
      const { generateOpenCodeConfig } = await import('@main/opencode/config-generator');
      const configPath = await generateOpenCodeConfig();

      // Assert - should not throw when parsing
      const content = fs.readFileSync(configPath, 'utf-8');
      expect(() => JSON.parse(content)).not.toThrow();

      // Should be pretty-printed (contains newlines)
      expect(content).toContain('\n');
    });
  });
});
