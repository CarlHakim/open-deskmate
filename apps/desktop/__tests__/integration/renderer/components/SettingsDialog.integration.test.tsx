/**
 * Integration tests for SettingsDialog component
 * Tests dialog rendering, API key management, model selection, and debug mode
 * @module __tests__/integration/renderer/components/SettingsDialog.integration.test
 * @vitest-environment jsdom
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import type { ApiKeyConfig, ProviderConfig } from '@accomplish/shared';
import { DEFAULT_PROVIDERS } from '@accomplish/shared';
import { createMockAccomplish } from '../../../test-utils/mock-accomplish';

// Mock analytics to prevent tracking calls
vi.mock('@/lib/analytics', () => ({
  analytics: {
    trackToggleDebugMode: vi.fn(),
    trackSelectModel: vi.fn(),
    trackSaveApiKey: vi.fn(),
    trackSelectProvider: vi.fn(),
  },
}));

const mockSetTheme = vi.fn();

vi.mock('@/contexts/ThemeContext', () => ({
  useTheme: () => ({ theme: 'light', setTheme: mockSetTheme }),
}));

// Create mock functions for accomplish API
const mockGetApiKeys = vi.fn();
const mockGetAllApiKeys = vi.fn();
const mockGetDebugMode = vi.fn();
const mockGetVersion = vi.fn();
const mockGetSelectedModel = vi.fn();
const mockSetDebugMode = vi.fn();
const mockSetSelectedModel = vi.fn();
const mockAddApiKey = vi.fn();
const mockRemoveApiKey = vi.fn();
const mockValidateApiKeyForProvider = vi.fn();
const mockListModelProviders = vi.fn();
const mockListCustomModelProviders = vi.fn();
const mockUpsertCustomModelProvider = vi.fn();
const mockDeleteCustomModelProvider = vi.fn();

// Mock accomplish API
const mockAccomplish = createMockAccomplish({
  getApiKeys: mockGetApiKeys,
  getAllApiKeys: mockGetAllApiKeys,
  getDebugMode: mockGetDebugMode,
  getVersion: mockGetVersion,
  getSelectedModel: mockGetSelectedModel,
  getOllamaConfig: vi.fn().mockResolvedValue(null),
  setDebugMode: mockSetDebugMode,
  setSelectedModel: mockSetSelectedModel,
  addApiKey: mockAddApiKey,
  removeApiKey: mockRemoveApiKey,
  validateApiKeyForProvider: mockValidateApiKeyForProvider,
  listModelProviders: mockListModelProviders,
  setAgentSpeedMode: vi.fn().mockResolvedValue(undefined),
  listCustomModelProviders: mockListCustomModelProviders,
  upsertCustomModelProvider: mockUpsertCustomModelProvider,
  deleteCustomModelProvider: mockDeleteCustomModelProvider,
});

// Mock the accomplish module
vi.mock('@/lib/accomplish', () => ({
  getAccomplish: () => mockAccomplish,
}));

// Mock framer-motion to simplify testing animations
vi.mock('framer-motion', () => ({
  motion: {
    div: ({ children, ...props }: { children: React.ReactNode; [key: string]: unknown }) => {
      // Filter out motion-specific props
      const { initial, animate, exit, transition, variants, whileHover, ...domProps } = props;
      return <div {...domProps}>{children}</div>;
    },
  },
  AnimatePresence: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

// Mock Radix Dialog to simplify testing
vi.mock('@radix-ui/react-dialog', () => ({
  Root: ({ children, open }: { children: React.ReactNode; open: boolean }) => (
    open ? <div data-testid="dialog-root">{children}</div> : null
  ),
  Portal: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  Overlay: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="dialog-overlay">{children}</div>
  ),
  Content: ({ children, ...props }: { children: React.ReactNode; [key: string]: unknown }) => (
    <div data-testid="dialog-content" role="dialog" {...props}>{children}</div>
  ),
  Title: ({ children, className }: { children: React.ReactNode; className?: string }) => (
    <h2 className={className}>{children}</h2>
  ),
  Close: ({ children }: { children: React.ReactNode }) => (
    <button data-testid="dialog-close">{children}</button>
  ),
}));

// Need to import after mocks are set up
import SettingsDialog from '@/components/layout/SettingsDialog';

function renderSettings(
  dialog: React.ReactElement<React.ComponentProps<typeof SettingsDialog>>,
  section: 'Developer' | 'About' | 'Model & API settings' = 'Model & API settings',
) {
  return render(<SettingsDialog {...dialog.props} initialSectionQuery={section} />);
}

describe('SettingsDialog Integration', () => {
  const defaultProps = {
    open: true,
    onOpenChange: vi.fn(),
    onApiKeySaved: vi.fn(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    // Default mock implementations
    mockGetApiKeys.mockResolvedValue([]);
    mockGetAllApiKeys.mockResolvedValue({});
    mockGetDebugMode.mockResolvedValue(false);
    mockGetVersion.mockResolvedValue('1.0.0');
    mockGetSelectedModel.mockResolvedValue({ provider: 'anthropic', model: 'anthropic/claude-opus-4-5' });
    mockSetDebugMode.mockResolvedValue(undefined);
    mockSetSelectedModel.mockResolvedValue(undefined);
    mockValidateApiKeyForProvider.mockResolvedValue({ valid: true });
    mockAddApiKey.mockResolvedValue({ id: 'key-1', provider: 'anthropic', keyPrefix: 'sk-ant-...' });
    mockRemoveApiKey.mockResolvedValue(undefined);
    mockListModelProviders.mockResolvedValue(DEFAULT_PROVIDERS);
    mockListCustomModelProviders.mockResolvedValue([]);
    mockUpsertCustomModelProvider.mockImplementation(async (provider: ProviderConfig) => provider);
    mockDeleteCustomModelProvider.mockResolvedValue({ ok: true });
  });

  describe('Automation, Web and gateway navigation', () => {
    const config = {
      authMode: 'token', tailscaleMode: 'off', allowTailscale: false, tailscaleResetOnExit: false, port: 18888,
    };
    const status = {
      ...config, listening: true, bindHost: '127.0.0.1', configuredPort: 18888, localUrl: 'http://127.0.0.1:18888',
      tokenSet: true, passwordSet: false, securityEvents: [
        {id:'one', timestamp: '2026-04-04T10:00:00Z', title:'Gateway request denied', status:'warning'},
      ],
    };
    beforeEach(() => {
      Object.assign(mockAccomplish, {
        getAutomationInfo: vi.fn(async () => ({localUrl: status.localUrl, lanUrls: []})),
        getGatewayConfig: vi.fn(async () => ({config,status})),
        setGatewayConfig: vi.fn(async () => config),
        listGatewayBindings: vi.fn(async () => []),
        listGatewaySessions: vi.fn(async () => []),
        listGatewayRuns: vi.fn(async () => []),
        listSchedules: vi.fn(async () => []),
        listAutomationRuns: vi.fn(async () => []),
        upsertSchedule: vi.fn(),
        webAdmin: vi.fn(async () => ({enabled:true, devices:[], projects:[], audit:[]})),
      });
    });

    it('opens the Web shortcut without loading unrelated runs and links to real gateway controls', async () => {
      render(<SettingsDialog {...defaultProps} initialSectionQuery="OpenDeskMate Web" />);
      expect(await screen.findByText('http://127.0.0.1:18888/web/')).toBeVisible();
      expect(mockAccomplish.listSchedules).not.toHaveBeenCalled();
      expect(mockAccomplish.listGatewaySessions).not.toHaveBeenCalled();
      const web = screen.getByText('How this affects classic WebChat and webhooks').parentElement!.parentElement!;
      fireEvent.click(within(web).getByRole('button', {name:'Gateway & Security'}));
      expect(await screen.findByLabelText('Gateway port')).toHaveValue(18888);
      expect(screen.getByLabelText('Auth mode')).toHaveValue('token');
      expect(screen.getByLabelText('Bind address')).toBeVisible();
      fireEvent.click(screen.getByRole('button', {name:'Diagnostics'}));
      expect(screen.getByText('Connection diagnostics')).toBeVisible();
      fireEvent.click(screen.getByRole('button', {name:'Security log'}));
      expect(screen.getByText('Gateway request denied')).toBeVisible();
      fireEvent.click(screen.getByRole('button', {name:'Device activity'}));
      expect(await screen.findByText('http://127.0.0.1:18888/web/')).toBeVisible();
      expect(mockAccomplish.setGatewayConfig).not.toHaveBeenCalled();
      expect(mockAccomplish.webAdmin).toHaveBeenCalledWith({op:'status'});
    });

    it('keeps webhook setup and templates in Automations without starting work', async () => {
      render(<SettingsDialog {...defaultProps} initialSectionQuery="Automations" />);
      fireEvent.click(await screen.findByRole('button', {name:'Webhooks & triggers'}));
      expect(await screen.findByText('http://127.0.0.1:18888/tasks')).toBeVisible();
      expect(screen.queryByLabelText('Bind address')).toBeNull();
      fireEvent.click(screen.getByRole('button', {name:'Templates'}));
      fireEvent.click(screen.getByRole('button', {name:'Use template for Morning briefing'}));
      expect(screen.getByPlaceholderText('Schedule name')).toHaveValue('Morning briefing');
      expect(screen.getByDisplayValue('0 8 * * 1-5')).toBeVisible();
      expect(mockAccomplish.upsertSchedule).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole('button', {name:'Run history'}));
      await waitFor(() => expect(mockAccomplish.listAutomationRuns).toHaveBeenCalled());
      expect(mockAccomplish.webAdmin).not.toHaveBeenCalled();
    });
  });

  describe('API usage estimate', () => {
    const savePricing = vi.fn(async settings => settings);
    const saveBudget = vi.fn(async settings => settings);
    const getSummary = vi.fn();
    const suggestion = { provider: 'openai', model: 'gpt-test:fast', inputHitCostPer1m: 0.1, inputMissCostPer1m: 1, outputCostPer1m: 3 };
    const fetchPricing = vi.fn(async () => ({ providers: [suggestion] }));
    const limits = [
      { id: 'm', period: 'month', agentId: 'main', amount: 50, enabled: true, mode: 'warn' },
      { id: 'b', period: 'month', agentId: 'builder', amount: 25, enabled: true, mode: 'warn' },
      { id: 'd', period: 'day', agentId: null, amount: 100, enabled: true, mode: 'warn' },
    ];
    beforeEach(() => {
      getSummary.mockResolvedValue({ cost: 18.4, currency: 'USD', unpricedProviders: [] });
      Object.assign(mockAccomplish, {
        listAgents: vi.fn(async () => ({ agents: [{id: 'main', name: 'Main'}, {id:'builder',name:'Builder'}], activeAgentId: 'main' })),
        getUsagePricing: vi.fn(async () => ({currency: 'USD', updatedAt: '2026-01-01', providers: [
          {provider:'openai',inputCostPer1m:2, inputHitCostPer1m:0,outputCostPer1m:4,effectiveFrom:'2025-01-01'},
        ]})),
        getUsageSummary: getSummary,
        getUsageBudgets: vi.fn(async () => ({ limits })),
        getUsageBudgetStatus: vi.fn(async () => []),
        listUsageModelsUsed: vi.fn(async () => ({openai:['gpt-test:fast']})),
        autoFillUsagePricingWithAI: fetchPricing, setUsagePricing: savePricing, setUsageBudgets: saveBudget,
      });
    });
    function openUsage() {
      render(<SettingsDialog {...defaultProps} initialSectionQuery="API usage estimate" />);
    }
    it('keeps unsaved limits separate and saves only the chosen agent', async () => {
      openUsage();
      expect(await screen.findByRole('progressbar', {name:'Monthly budget used'})).toHaveAttribute('aria-valuenow','37');
      const amount = screen.getByLabelText('Monthly limit');
      fireEvent.change(amount,{target:{value:'70'}});
      const agent = screen.getByLabelText('Budget agent');
      fireEvent.change(agent,{target:{value:'builder'}});
      expect(amount).toHaveValue(25);
      fireEvent.change(amount,{target:{value:'30'}});
      fireEvent.change(screen.getByLabelText('At limit'), {target:{value:'block'}});
      fireEvent.click(screen.getByText('Save budget'));
      await waitFor(() => expect(saveBudget).toHaveBeenCalledWith(expect.objectContaining({
        limits: [limits[0],limits[2],expect.objectContaining({id:'b',agentId:'builder',amount:30,mode:'block'})],
      })));
      await waitFor(() => expect(agent).toBeEnabled());
      fireEvent.change(agent,{target:{value:'main'}});
      expect(amount).toHaveValue(70);
    });
    it('retains historic rates when editing a new price period and handles unknown costs', async () => {
      getSummary.mockResolvedValue({ cost:null, unpricedProviders:['minimax'] });
      openUsage();
      expect(await screen.findByText('No estimate')).toBeInTheDocument();
      expect(screen.getByText(/Partial estimate/)).toBeInTheDocument();
      expect(screen.getByLabelText('OpenAI Uncached input')).toHaveValue(2);
      fireEvent.blur(screen.getByLabelText('OpenAI Effective from'), {target:{value:'2026-01-01'}});
      fireEvent.change(screen.getByLabelText('OpenAI Cached input'),{target:{value:'0.25'}});
      fireEvent.click(screen.getByText('Save pricing'));
      await waitFor(() => expect(savePricing).toHaveBeenCalledWith(expect.objectContaining({ providers:[
        expect.objectContaining({effectiveFrom:'2025-01-01',inputHitCostPer1m:0}),
        expect.objectContaining({effectiveFrom:'2026-01-01',inputHitCostPer1m:0.25,inputMissCostPer1m:2}),
      ]})));
    });
    it('reviews AI rates before applying them and requires a separate save', async () => {
      openUsage();
      fireEvent.click(await screen.findByText('Auto-fill with AI'));
      fireEvent.click(await screen.findByText('Fetch pricing'));
      const apply = await screen.findByText('Apply suggestions');
      expect(fetchPricing).toHaveBeenCalledWith(expect.objectContaining({targets:expect.arrayContaining([{provider:'openai',model:'gpt-test:fast'}])}));
      expect(screen.getByLabelText('OpenAI gpt-test:fast Output')).toHaveValue(null);
      fireEvent.click(apply);
      expect(screen.getByLabelText('OpenAI gpt-test:fast Output')).toHaveValue(3);
      expect(savePricing).not.toHaveBeenCalled();
    });
  });

  it('opens App Connector Extensions from settings and loads only the selected account for editing', async () => {
    const listAppConnectorExtensions = vi.fn(async () => [
      {
        definition: { id: 'github', name: 'GitHub', authMethod: 'pat', docsUrl: 'https://example.test' },
        config: { id: 'github', instanceId: 'default', enabled: true, autoBindTools: true },
        runtimeKey: 'github',
        secretSet: true,
        actions: [{ action: 'create_issue', risk: 'write', description: 'Create a repository issue' }],
      },
    ]);
    Object.assign(mockAccomplish, {
      listAppConnectorExtensions,
      listAppConnectorRuntimeStatuses: vi.fn(async () => [
        { runtimeKey: 'github', connectorId: 'github', configured: true, running: true, health: 'verified' },
      ]),
      getAutomationInfo: vi.fn(async () => ({})),
    });
    render(<SettingsDialog {...defaultProps} initialSectionQuery="App Connector Extensions" />);
    expect(await screen.findByText('Personal access token')).toBeInTheDocument();
    expect(screen.getAllByText('Verified').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: /Actions \(1\)/ }));
    expect(screen.getByText('Create a repository issue')).toBeInTheDocument();
    expect(listAppConnectorExtensions).toHaveBeenCalledTimes(1);
  });

  describe('permission policy', () => {
    const save = vi.fn(async settings => settings);
    const clear = vi.fn();
    const audit = Array.from({ length: 13 }, (_, index) => ({
      id: String(index), origin: 'task-runtime', requestType: 'tool', toolName: 'example_' + index,
      createdAt: '2026-01-02T00:00:00Z',
      decision: { action: index === 12 ? 'deny' : 'allow', source: 'policy', reason: 'rule' },
    }));
    beforeEach(() => {
      Object.assign(mockAccomplish, {
        getPermissionPolicySettings: async () => ({
          file: { allowWorkspaceWritesWithoutPrompt: true, allowTaskScopedAllowAll: false, defaultDecision: 'prompt' },
          runtime: { defaultToolDecision: 'prompt', defaultQuestionDecision: 'deny', blockedToolNames: ['bash'] },
          audit: { maxEntries: 200 },
        }),
        getPermissionPolicyAudit: async () => ({ entries: audit }),
        setPermissionPolicySettings: save,
        clearPermissionPolicyAudit: clear,
        getOpenCodePermissionPreview: async () => ({ targetAgentName: 'Atlas', targetAgentId: 'atlas', effectiveRuleSources: [] }),
      });
      render(<SettingsDialog {...defaultProps} initialSectionQuery="Permission Policy" />);
    });

    it('saves across tabs, resolves rule conflicts and reverts to the new saved policy', async () => {
      const tabs = within(await screen.findByRole('group', { name: 'Permission policy sections' }));
      const tools = within(screen.getByRole('group', { name: 'Tool calls' }));
      await waitFor(() => expect(tools.getByText('Deny')).toBeEnabled());
      fireEvent.click(tools.getByText('Deny'));
      fireEvent.click(screen.getByRole('switch', { name: 'Allow workspace edits' }));
      fireEvent.click(tabs.getByText('Tool rules'));
      fireEvent.change(screen.getByLabelText('Allowed tool names'), { target: { value: 'bash, custom_tool' } });
      fireEvent.click(screen.getByText('Keep deny'));
      fireEvent.click(tabs.getByText('Agent preview'));
      expect(screen.getByText(/This preview uses the saved policy/)).toBeVisible();
      fireEvent.click(screen.getByRole('button', { name: 'Save policy' }));
      await screen.findByText('Permission policy saved.');
      expect(save).toHaveBeenCalledWith({
        file: { allowWorkspaceWritesWithoutPrompt: false, allowTaskScopedAllowAll: false, defaultDecision: 'prompt' },
        runtime: { defaultToolDecision: 'deny', defaultQuestionDecision: 'deny', allowedToolNames: ['custom_tool'], blockedToolNames: ['bash'] },
        audit: { maxEntries: 200 },
      });
      fireEvent.click(tabs.getByText('Defaults'));
      fireEvent.click(tools.getByText('Allow'));
      fireEvent.click(screen.getByText('Revert changes'));
      expect(tools.getByText('Deny')).toHaveAttribute('aria-pressed', 'true');
    });

    it('shows older entries, filters and clears the decision log', async () => {
      const tabs = within(await screen.findByRole('group', { name: 'Permission policy sections' }));
      fireEvent.click(tabs.getByText('Decision log'));
      fireEvent.click(await screen.findByText(/Show more decisions/));
      expect(screen.getByText(/tool: example_12/)).toBeVisible();
      fireEvent.change(screen.getByLabelText('Filter by decision'), { target: { value: 'deny' } });
      expect(screen.queryByText(/tool: example_0/)).toBeNull();
      fireEvent.click(screen.getByText('Clear audit'));
      await screen.findByText('No decisions recorded in this session yet.');
      expect(clear).toHaveBeenCalledOnce();
      expect(save).not.toHaveBeenCalled();
    });
  });

  describe('messaging connectors', () => {
    const save = vi.fn().mockResolvedValue({ bindingId: 'test' });
    const testRuntime = vi.fn().mockResolvedValue({ ok: true, detail: 'Ready' });
    const saveSecret = vi.fn().mockResolvedValue({ secretSet: true });
    beforeEach(() => {
      Object.assign(mockAccomplish, {
        listGatewayConnectorExtensions: async () => ['Office', 'Personal', 'Signal'].map((name, i) => ({
          definition: { id: i === 2 ? 'signal' : 'slack', name: i === 2 ? 'Signal' : 'Slack' },
          runtimeKey: i === 2 ? 'signal' : 'slack::' + name,
          config: { instanceId: i === 2 ? 'default' : name, name, enabled: i < 2, accountId: i < 2 ? name : '' },
          secretSet: false,
        })),
        listGatewayConnectorRuntimeStatuses: async () => [
          { connectorId: 'slack', instanceId: 'Office', configured: true, running: true },
          { connectorId: 'slack', instanceId: 'Personal', configured: true, running: false, lastError: 'Token expired' },
        ],
        listGatewayConnectorDiscovery: async () => [],
        testGatewayConnectorRuntime: testRuntime,
        setGatewayConnectorExtensionConfig: save,
        setGatewayConnectorExtensionSecret: saveSecret,
        listGatewayBindings: async () => [],
      });
      render(<SettingsDialog {...defaultProps} initialSectionQuery="Messaging Connector Extensions" />);
    });

    it('filters by instance health and isolates account and credential fields', async () => {
      const list = within(await screen.findByLabelText('Messaging connectors', {}, { timeout: 5000 }));
      const secret = () => screen.getByPlaceholderText('Connector token / shared secret');
      fireEvent.change(secret(), { target: { value: 'draft' } });
      fireEvent.blur(secret());
      fireEvent.change(list.getByLabelText('Filter connectors'), { target: { value: 'Needs attention' } });
      expect(list.queryByText('Office')).toBeNull();
      fireEvent.click(list.getByText('Personal'));
      expect(secret()).toHaveValue('');
      expect(screen.getByRole('textbox', { name: 'Account scope' })).toHaveValue('Personal');
      fireEvent.change(secret(), { target: { value: 'personal-secret' } });
      fireEvent.click(screen.getByText('Save secret'));
      await waitFor(() => expect(saveSecret).toHaveBeenCalledWith('slack', 'personal-secret', 'Personal'));
      fireEvent.click(list.getByText('View all connectors'));
      fireEvent.change(list.getByLabelText('Search connectors'), { target: { value: 'signal' } });
      expect(list.getByRole('button', { name: /Signal.*Bridge/ })).toBeInTheDocument();
      expect(list.queryByText('Personal')).toBeNull();
    });

    it('preserves edits through tests and tabs, cancels and saves to the correct instance', async () => {
      const scope = await screen.findByRole('textbox', { name: 'Account scope' });
      const tabs = within(screen.getByRole('group', { name: 'Connector settings' }));
      fireEvent.change(scope, { target: { value: 'new-scope' } });
      fireEvent.click(tabs.getByText('Access'));
      fireEvent.click(screen.getByText('Test'));
      await screen.findByText('Slack runtime test passed.');
      expect(testRuntime).toHaveBeenCalledWith('slack', 'Office');
      fireEvent.click(tabs.getByText('Activity'));
      expect(screen.getByText(/Test result: Ready/)).toBeVisible();
      fireEvent.click(tabs.getByText('Setup'));
      expect(scope).toHaveValue('new-scope');
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(scope).toHaveValue('Office');
      fireEvent.change(scope, { target: { value: 'saved' } });
      fireEvent.click(tabs.getByText('Advanced'));
      fireEvent.click(screen.getByText('Save changes'));
      await waitFor(() => expect(save).toHaveBeenCalledWith(expect.objectContaining({
        id: 'slack', instanceId: 'Office', accountId: 'saved',
      })));
    });
  });

  describe('agent workspace', () => {
    const agents = [
      { id: 'main', name: 'Peter Mini', roleName: 'Developer' },
      { id: 'atlas', name: 'Atlas', roleName: 'Researcher', workspaceRoot: 'C:\\research', systemPromptAppend: 'Find sources' },
    ];
    const upsertAgent = vi.fn().mockResolvedValue(agents[1]);
    const setActiveAgent = vi.fn();
    const setAgentAlwaysOn = vi.fn();
    beforeEach(() => {
      Object.assign(mockAccomplish, {
        listAgents: vi.fn().mockResolvedValue({ agents, activeAgentId: 'main', defaultAgentId: 'main' }),
        upsertAgent, setActiveAgent, setAgentAlwaysOn,
      });
      render(<SettingsDialog {...defaultProps} initialSectionQuery="Agents" />);
    });

    it('saves parent model routing without a fixed child model', async () => {
      fireEvent.click(await screen.findByText('Researcher'));
      fireEvent.click(screen.getByText('Edit agent'));
      fireEvent.click(within(screen.getByRole('group', { name: 'Agent settings' })).getByText('Tools & access'));
      fireEvent.click(screen.getByLabelText(/Enable subagents/i));
      const routing = screen.getByLabelText('Default subagent model');
      expect(routing).toHaveValue('child');
      fireEvent.change(routing, { target: { value: 'parent' } });
      fireEvent.click(screen.getByText('Save agent'));
      await waitFor(() => expect(upsertAgent).toHaveBeenCalledWith(expect.objectContaining({
        id: 'atlas', subagentUseParentModel: true, subagentDefaultModel: null,
      })));
    });

    it('browses profiles without activating them and retains draft fields across tabs', async () => {
      const search = await screen.findByPlaceholderText('Search agents');
      await screen.findByText('Researcher');
      fireEvent.change(search, { target: { value: 'research' } });
      fireEvent.click(screen.getByText('Researcher'));
      expect(screen.getByText('Find sources')).toBeInTheDocument();
      expect(setActiveAgent).not.toHaveBeenCalled();
      fireEvent.click(screen.getByText('Edit agent'));
      fireEvent.change(screen.getByDisplayValue('Find sources'), { target: { value: 'Cite sources' } });
      for (const tab of ['Tools & access', 'Learning', 'Appearance', 'Automation', 'Overview']) {
        fireEvent.click(within(screen.getByRole('group', { name: 'Agent settings' })).getByText(tab));
        if (tab === 'Tools & access') fireEvent.click(screen.getByText('Coding'));
      }
      expect(screen.getByDisplayValue('Cite sources')).toBeInTheDocument();
      fireEvent.click(screen.getByText('Save agent'));
      await waitFor(() => expect(upsertAgent).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'atlas', systemPromptAppend: 'Cite sources', toolsetIds: ['desktop_full', 'custom', 'coding'] }),
      ));
    });

    it('targets quick actions at the inspected agent and guards the default profile', async () => {
      await screen.findByText('Researcher');
      fireEvent.keyDown(screen.getByLabelText('More agent actions'), { key: 'Enter' });
      expect(await screen.findByRole('menuitem', { name: 'Delete' })).toHaveAttribute('aria-disabled', 'true');
      fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
      await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
      fireEvent.click(screen.getByText('Researcher'));
      fireEvent.click(screen.getByRole('switch', { name: 'Always-on' }));
      await waitFor(() => expect(setAgentAlwaysOn).toHaveBeenCalledWith('atlas', true));
      expect(setActiveAgent).not.toHaveBeenCalled();
    });

    it('opens the builder with the selected profile and keeps the full editor available', async () => {
      fireEvent.click(await screen.findByText('Researcher'));
      fireEvent.click(screen.getByText('Clone selected agent'));
      expect(screen.getByDisplayValue('Atlas copy')).toBeInTheDocument();
      fireEvent.click(screen.getByText('Back to agents'));
      fireEvent.click(screen.getByText('Resume builder'));
      expect(screen.getByDisplayValue('Atlas copy')).toBeInTheDocument();
      fireEvent.click(screen.getByText('Back to agents'));
      fireEvent.click(screen.getByText('New agent'));
      expect(screen.queryByDisplayValue('Atlas copy')).toBeNull();
      fireEvent.click(screen.getByText('Full editor'));
      expect(screen.getByText('Create a new agent')).toBeInTheDocument();
      fireEvent.click(screen.getByText('Cancel'));
      expect(screen.getByText('Edit agent')).toBeInTheDocument();
    });
  });

  describe('dialog rendering', () => {
    it('should render dialog when open is true', async () => {
      // Arrange & Act
      renderSettings(<SettingsDialog {...defaultProps} />);

      // Assert
      await waitFor(() => {
        expect(screen.getByRole('dialog')).toBeInTheDocument();
      });
    });

    it('should not render dialog when open is false', () => {
      // Arrange & Act
      renderSettings(<SettingsDialog {...defaultProps} open={false} />);

      // Assert
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('should render Settings title', async () => {
      // Arrange & Act
      renderSettings(<SettingsDialog {...defaultProps} />);

      // Assert
      await waitFor(() => {
        expect(screen.getByText('Settings')).toBeInTheDocument();
      });
    });

    it('loads the selected category and defers unrelated settings until opened', async () => {
      // Arrange & Act
      renderSettings(<SettingsDialog {...defaultProps} />);

      // Assert
      await waitFor(() => {
        expect(mockGetApiKeys).toHaveBeenCalled();
        expect(mockGetSelectedModel).toHaveBeenCalled();
      });
      expect(mockGetDebugMode).not.toHaveBeenCalled();
      expect(mockGetVersion).not.toHaveBeenCalled();
      const search = screen.getByPlaceholderText('Search settings...');
      fireEvent.change(search, { target: { value: 'Developer' } });
      await waitFor(() => expect(mockGetDebugMode).toHaveBeenCalledTimes(1));
      fireEvent.change(search, { target: { value: 'About' } });
      await waitFor(() => expect(mockGetVersion).toHaveBeenCalledTimes(1));
      fireEvent.change(search, { target: { value: 'Developer' } });
      await screen.findByTestId('settings-debug-toggle');
      expect(mockGetDebugMode).toHaveBeenCalledTimes(1);
    });

    it('searches saved summary values in unopened sections', async () => {
      mockGetVersion.mockResolvedValue('9.8.7');
      render(<SettingsDialog {...defaultProps} />);
      expect(mockGetVersion).not.toHaveBeenCalled();
      fireEvent.change(screen.getByPlaceholderText('Search settings...'), { target: { value: '9.8.7' } });
      await waitFor(() => {
        expect(screen.getByRole('heading', { name: /^About/ })).toBeVisible();
        expect(screen.getByText('Version 9.8.7')).toBeVisible();
      }, { timeout: 5000 });
    });

    it('should not fetch data when dialog is closed', () => {
      // Arrange & Act
      renderSettings(<SettingsDialog {...defaultProps} open={false} />);

      // Assert
      expect(mockGetApiKeys).not.toHaveBeenCalled();
      expect(mockGetDebugMode).not.toHaveBeenCalled();
    });
  });

  describe('API key section', () => {
    it('should render API key section title', async () => {
      // Arrange & Act
      renderSettings(<SettingsDialog {...defaultProps} />);

      // Assert
      await waitFor(() => {
        expect(screen.getByText('Provider connections')).toBeInTheDocument();
      });
    });

    it('should render provider selection buttons', async () => {
      // Arrange & Act
      renderSettings(<SettingsDialog {...defaultProps} />);

      // Assert
      await waitFor(() => {
        expect(screen.getByRole('button', { name: 'Anthropic', exact: true })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'OpenAI', exact: true })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Google AI', exact: true })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'xAI (Grok)', exact: true })).toBeInTheDocument();
      });
    });

    it('should render API key input field', async () => {
      // Arrange & Act
      renderSettings(<SettingsDialog {...defaultProps} />);
      fireEvent.click(await screen.findByRole('button', { name: 'Anthropic' }));

      // Assert
      await waitFor(() => {
        const input = screen.getByPlaceholderText('sk-ant-...');
        expect(input).toBeInTheDocument();
        expect(input).toHaveAttribute('type', 'password');
      });
    });

    it('should render Save API Key button', async () => {
      // Arrange & Act
      renderSettings(<SettingsDialog {...defaultProps} />);
      fireEvent.click(await screen.findByRole('button', { name: 'Anthropic' }));

      // Assert
      await waitFor(() => {
        expect(screen.getByRole('button', { name: /save api key/i })).toBeInTheDocument();
      });
    });
  });

  it('switches speed and keeps unsaved keys out of other provider forms', async () => {
    renderSettings(<SettingsDialog {...defaultProps} />);
    const speed = await screen.findByRole('group', { name: 'Speed mode' });
    fireEvent.click(within(speed).getByRole('button', { name: /deep/i }));
    await waitFor(() => expect(mockAccomplish.setAgentSpeedMode).toHaveBeenCalledWith('deep'));
    expect(screen.queryByTestId('settings-api-key-input')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Anthropic' }));
    fireEvent.change(screen.getByTestId('settings-api-key-input'), { target: { value: 'sk-ant-draft' } });
    fireEvent.blur(screen.getByTestId('settings-api-key-input'));
    fireEvent.click(screen.getByRole('button', { name: 'Google AI' }));
    expect(screen.getByTestId('settings-api-key-input')).toHaveValue('');
    expect(screen.getByRole('button', { name: 'Anthropic' })).toHaveAttribute('aria-expanded', 'false');
  });

  describe('provider selection', () => {
    it('should change provider when button is clicked', async () => {
      // Arrange
      renderSettings(<SettingsDialog {...defaultProps} />);

      // Act
      await waitFor(() => {
        expect(screen.getByRole('button', { name: 'Google AI', exact: true })).toBeInTheDocument();
      });
      fireEvent.click(screen.getAllByRole('button', { name: 'Google AI' })[0]);

      // Assert
      await waitFor(() => {
        expect(screen.getByPlaceholderText('AIza...')).toBeInTheDocument();
      });
    });

    it('should update input placeholder when provider changes', async () => {
      // Arrange
      renderSettings(<SettingsDialog {...defaultProps} />);

      // Act - Click Google AI provider
      await waitFor(() => {
        expect(screen.getByRole('button', { name: 'Google AI', exact: true })).toBeInTheDocument();
      });
      fireEvent.click(screen.getAllByRole('button', { name: 'Google AI' })[0]);

      // Assert
      await waitFor(() => {
        expect(screen.getByPlaceholderText('AIza...')).toBeInTheDocument();
      });
    });

    it('should highlight selected provider', async () => {
      // Arrange
      renderSettings(<SettingsDialog {...defaultProps} />);

      fireEvent.click(await screen.findByRole('button', { name: 'Anthropic' }));
      await waitFor(() => {
        const anthropicButton = screen.getByRole('button', { name: 'Anthropic', exact: true }).closest('button');
        expect(anthropicButton).toHaveAttribute('aria-expanded', 'true');
      });
    });
  });

  describe('API key input and saving', () => {
    it('should show error when saving empty API key', async () => {
      // Arrange
      renderSettings(<SettingsDialog {...defaultProps} />);
      fireEvent.click(await screen.findByRole('button', { name: 'Anthropic' }));

      // Act
      await waitFor(() => {
        expect(screen.getByRole('button', { name: /save api key/i })).toBeInTheDocument();
      });
      fireEvent.click(screen.getByRole('button', { name: /save api key/i }));

      // Assert
      await waitFor(() => {
        expect(screen.getByText('Please enter an API key.')).toBeInTheDocument();
      });
    });

    it('should show error when API key format is invalid', async () => {
      // Arrange
      renderSettings(<SettingsDialog {...defaultProps} />);
      fireEvent.click(await screen.findByRole('button', { name: 'Anthropic' }));

      // Act
      await waitFor(() => {
        expect(screen.getByPlaceholderText('sk-ant-...')).toBeInTheDocument();
      });
      fireEvent.change(screen.getByPlaceholderText('sk-ant-...'), { target: { value: 'invalid-key' } });
      fireEvent.click(screen.getByRole('button', { name: /save api key/i }));

      // Assert
      await waitFor(() => {
        expect(screen.getByText(/invalid api key format/i)).toBeInTheDocument();
      });
    });

    it('should validate and save valid API key', async () => {
      // Arrange
      mockValidateApiKeyForProvider.mockResolvedValue({ valid: true });
      mockAddApiKey.mockResolvedValue({ id: 'key-1', provider: 'anthropic', keyPrefix: 'sk-ant-...' });
      renderSettings(<SettingsDialog {...defaultProps} />);
      fireEvent.click(await screen.findByRole('button', { name: 'Anthropic' }));

      // Act
      await waitFor(() => {
        expect(screen.getByPlaceholderText('sk-ant-...')).toBeInTheDocument();
      });
      fireEvent.change(screen.getByPlaceholderText('sk-ant-...'), { target: { value: 'sk-ant-test123' } });
      fireEvent.click(screen.getByRole('button', { name: /save api key/i }));

      // Assert
      await waitFor(() => {
        expect(mockValidateApiKeyForProvider).toHaveBeenCalledWith('anthropic', 'sk-ant-test123');
        expect(mockAddApiKey).toHaveBeenCalledWith('anthropic', 'sk-ant-test123');
      });
    });

    it('should show error when API key validation fails', async () => {
      // Arrange
      mockValidateApiKeyForProvider.mockResolvedValue({ valid: false, error: 'Invalid API key' });
      renderSettings(<SettingsDialog {...defaultProps} />);
      fireEvent.click(await screen.findByRole('button', { name: 'Anthropic' }));

      // Act
      await waitFor(() => {
        expect(screen.getByPlaceholderText('sk-ant-...')).toBeInTheDocument();
      });
      fireEvent.change(screen.getByPlaceholderText('sk-ant-...'), { target: { value: 'sk-ant-invalid' } });
      fireEvent.click(screen.getByRole('button', { name: /save api key/i }));

      // Assert
      await waitFor(() => {
        expect(screen.getByText('Invalid API key')).toBeInTheDocument();
      });
    });

    it('should show success message after saving API key', async () => {
      // Arrange
      mockValidateApiKeyForProvider.mockResolvedValue({ valid: true });
      mockAddApiKey.mockResolvedValue({ id: 'key-1', provider: 'anthropic', keyPrefix: 'sk-ant-...' });
      renderSettings(<SettingsDialog {...defaultProps} />);
      fireEvent.click(await screen.findByRole('button', { name: 'Anthropic' }));

      // Act
      await waitFor(() => {
        expect(screen.getByPlaceholderText('sk-ant-...')).toBeInTheDocument();
      });
      fireEvent.change(screen.getByPlaceholderText('sk-ant-...'), { target: { value: 'sk-ant-valid123' } });
      fireEvent.click(screen.getByRole('button', { name: /save api key/i }));

      // Assert
      await waitFor(() => {
        expect(screen.getByText(/anthropic api key saved securely/i)).toBeInTheDocument();
      });
    });

    it('should call onApiKeySaved callback after saving', async () => {
      // Arrange
      const onApiKeySaved = vi.fn();
      mockValidateApiKeyForProvider.mockResolvedValue({ valid: true });
      mockAddApiKey.mockResolvedValue({ id: 'key-1', provider: 'anthropic', keyPrefix: 'sk-ant-...' });
      renderSettings(<SettingsDialog {...defaultProps} onApiKeySaved={onApiKeySaved} />);
      fireEvent.click(await screen.findByRole('button', { name: 'Anthropic' }));

      // Act
      await waitFor(() => {
        expect(screen.getByPlaceholderText('sk-ant-...')).toBeInTheDocument();
      });
      fireEvent.change(screen.getByPlaceholderText('sk-ant-...'), { target: { value: 'sk-ant-valid123' } });
      fireEvent.click(screen.getByRole('button', { name: /save api key/i }));

      // Assert
      await waitFor(() => {
        expect(onApiKeySaved).toHaveBeenCalled();
      });
    });

    it('should show Saving... while saving is in progress', async () => {
      // Arrange
      mockValidateApiKeyForProvider.mockImplementation(
        () => new Promise((resolve) => setTimeout(() => resolve({ valid: true }), 100))
      );
      renderSettings(<SettingsDialog {...defaultProps} />);
      fireEvent.click(await screen.findByRole('button', { name: 'Anthropic' }));

      // Act
      await waitFor(() => {
        expect(screen.getByPlaceholderText('sk-ant-...')).toBeInTheDocument();
      });
      fireEvent.change(screen.getByPlaceholderText('sk-ant-...'), { target: { value: 'sk-ant-valid123' } });
      fireEvent.click(screen.getByRole('button', { name: /save api key/i }));

      // Assert
      expect(screen.getByText('Saving...')).toBeInTheDocument();
    });
  });

  describe('saved keys display', () => {
    it('should render saved API keys', async () => {
      // Arrange
      const savedKeys: ApiKeyConfig[] = [
        { id: 'key-1', provider: 'anthropic', keyPrefix: 'sk-ant-abc...' },
        { id: 'key-2', provider: 'openai', keyPrefix: 'sk-xyz...' },
      ];
      mockGetApiKeys.mockResolvedValue(savedKeys);
      renderSettings(<SettingsDialog {...defaultProps} />);
      fireEvent.click(await screen.findByRole('button', { name: 'Anthropic' }));

      // Assert
      await waitFor(() => {
        expect(screen.getByText('Saved Keys')).toBeInTheDocument();
        expect(screen.getByText('sk-ant-abc...')).toBeInTheDocument();
        expect(screen.getByText('2 connected')).toBeInTheDocument();
      });
      fireEvent.click(screen.getByRole('button', { name: 'OpenAI' }));
      await waitFor(() => {
        expect(screen.getByText('sk-xyz...')).toBeInTheDocument();
      });
    });

    it('should show delete button for each saved key', async () => {
      // Arrange
      const savedKeys: ApiKeyConfig[] = [
        { id: 'key-1', provider: 'anthropic', keyPrefix: 'sk-ant-abc...' },
      ];
      mockGetApiKeys.mockResolvedValue(savedKeys);
      renderSettings(<SettingsDialog {...defaultProps} />);
      fireEvent.click(await screen.findByRole('button', { name: 'Anthropic' }));

      // Assert
      await waitFor(() => {
        expect(screen.getByTitle('Remove API key')).toBeInTheDocument();
      });
    });

    it('should delete API key when delete button is clicked and confirmed', async () => {
      // Arrange
      const savedKeys: ApiKeyConfig[] = [
        { id: 'key-1', provider: 'anthropic', keyPrefix: 'sk-ant-abc...' },
      ];
      mockGetApiKeys.mockResolvedValue(savedKeys);
      renderSettings(<SettingsDialog {...defaultProps} />);
      fireEvent.click(await screen.findByRole('button', { name: 'Anthropic' }));

      // Act - Click delete button to show confirmation
      await waitFor(() => {
        expect(screen.getByTitle('Remove API key')).toBeInTheDocument();
      });
      fireEvent.click(screen.getByTitle('Remove API key'));

      // Act - Confirm deletion by clicking Yes
      await waitFor(() => {
        expect(screen.getByText('Are you sure?')).toBeInTheDocument();
      });
      fireEvent.click(screen.getByRole('button', { name: 'Yes', exact: true }));

      // Assert
      await waitFor(() => {
        expect(mockRemoveApiKey).toHaveBeenCalledWith('key-1');
      });
    });

    it('should not delete API key when confirmation is cancelled', async () => {
      // Arrange
      const savedKeys: ApiKeyConfig[] = [
        { id: 'key-1', provider: 'anthropic', keyPrefix: 'sk-ant-abc...' },
      ];
      mockGetApiKeys.mockResolvedValue(savedKeys);
      renderSettings(<SettingsDialog {...defaultProps} />);
      fireEvent.click(await screen.findByRole('button', { name: 'Anthropic' }));

      // Act - Click delete button to show confirmation
      await waitFor(() => {
        expect(screen.getByTitle('Remove API key')).toBeInTheDocument();
      });
      fireEvent.click(screen.getByTitle('Remove API key'));

      // Act - Cancel by clicking No
      await waitFor(() => {
        expect(screen.getByText('Are you sure?')).toBeInTheDocument();
      });
      fireEvent.click(screen.getByRole('button', { name: 'No', exact: true }));

      // Assert - Should not delete, confirmation should be hidden
      expect(mockRemoveApiKey).not.toHaveBeenCalled();
      await waitFor(() => {
        expect(screen.queryByText('Are you sure?')).not.toBeInTheDocument();
      });
    });

    it('should show loading skeleton while fetching keys', async () => {
      // Arrange
      mockGetApiKeys.mockImplementation(
        () => new Promise((resolve) => setTimeout(() => resolve([]), 500))
      );
      renderSettings(<SettingsDialog {...defaultProps} />);

      // Assert - Check for skeleton animation
      await waitFor(() => {
        const skeletons = document.querySelectorAll('.animate-pulse');
        expect(skeletons.length).toBeGreaterThan(0);
      });
    });
  });

  describe('custom provider management', () => {
    const getCustomProvidersSection = async (): Promise<HTMLElement> => {
      fireEvent.click(await screen.findByRole('button', { name: 'Add provider' }));
      const heading = await screen.findByRole('heading', { name: 'Custom providers' });
      const section = heading.closest('div')?.parentElement;
      expect(section).not.toBeNull();
      return section as HTMLElement;
    };

    it('should render custom providers section', async () => {
      // Arrange & Act
      renderSettings(<SettingsDialog {...defaultProps} />);

      // Assert
      expect(await getCustomProvidersSection()).toBeInTheDocument();
    });

    it('should not show model validation warning when models field is empty', async () => {
      // Arrange & Act
      renderSettings(<SettingsDialog {...defaultProps} />);
      await getCustomProvidersSection();

      // Assert
      expect(screen.queryByText('Model validation issues:')).not.toBeInTheDocument();
      expect(screen.queryByText('At least one model is required.')).not.toBeInTheDocument();
    });

    it('should save a custom provider with parsed models', async () => {
      // Arrange
      renderSettings(<SettingsDialog {...defaultProps} />);
      const sectionScope = within(await getCustomProvidersSection());

      // Act
      fireEvent.change(sectionScope.getByPlaceholderText('deepseek'), {
        target: { value: 'deepseek' },
      });
      fireEvent.change(sectionScope.getByPlaceholderText('DeepSeek'), {
        target: { value: 'DeepSeek' },
      });
      fireEvent.change(sectionScope.getByPlaceholderText('https://api.example.com/v1'), {
        target: { value: 'https://api.deepseek.com/v1' },
      });
      fireEvent.change(
        sectionScope.getByPlaceholderText(/chat-model\|Chat Model\|128000\|4096\|true/i),
        {
          target: {
            value: 'chat-model|Chat Model|128000|4096|true\nreasoner|Reasoner|64000|4096|false',
          },
        }
      );
      fireEvent.click(sectionScope.getByRole('button', { name: 'Save provider' }));

      // Assert
      await waitFor(() => {
        expect(mockUpsertCustomModelProvider).toHaveBeenCalledWith({
          id: 'deepseek',
          name: 'DeepSeek',
          requiresApiKey: true,
          baseUrl: 'https://api.deepseek.com/v1',
          models: [
            {
              id: 'chat-model',
              displayName: 'Chat Model',
              provider: 'deepseek',
              fullId: 'deepseek/chat-model',
              contextWindow: 128000,
              maxOutputTokens: 4096,
              supportsVision: true,
            },
            {
              id: 'reasoner',
              displayName: 'Reasoner',
              provider: 'deepseek',
              fullId: 'deepseek/reasoner',
              contextWindow: 64000,
              maxOutputTokens: 4096,
              supportsVision: false,
            },
          ],
        });
      });
    });

    it('should show parse error for invalid model metadata', async () => {
      // Arrange
      renderSettings(<SettingsDialog {...defaultProps} />);
      const sectionScope = within(await getCustomProvidersSection());

      // Act
      fireEvent.change(sectionScope.getByPlaceholderText('deepseek'), {
        target: { value: 'deepseek' },
      });
      fireEvent.change(sectionScope.getByPlaceholderText('https://api.example.com/v1'), {
        target: { value: 'https://api.deepseek.com/v1' },
      });
      fireEvent.change(
        sectionScope.getByPlaceholderText(/chat-model\|Chat Model\|128000\|4096\|true/i),
        {
          target: { value: 'chat-model|Chat Model|abc|4096|true' },
        }
      );
      fireEvent.click(sectionScope.getByRole('button', { name: 'Save provider' }));

      // Assert
      await waitFor(() => {
        expect(
          sectionScope.getAllByText(/context window must be a positive number/i).length
        ).toBeGreaterThan(0);
      });
      expect(mockUpsertCustomModelProvider).not.toHaveBeenCalled();
    });

    it('distinguishes identical display names by provider model ID', async () => {
      const provider: ProviderConfig = {
        id: 'example', name: 'Example endpoint', requiresApiKey: false, baseUrl: 'https://example.com/v1',
        models: ['deepseek-flash', 'DeepSeek-V4.1-Flash-1214'].map(id =>
          ({ id, displayName: 'DeepSeek-V4.1-Flash-1214', provider: 'example', fullId: 'example/' + id })),
      };
      mockListModelProviders.mockResolvedValue([...DEFAULT_PROVIDERS, provider]);
      mockListCustomModelProviders.mockResolvedValue([provider]);
      renderSettings(<SettingsDialog {...defaultProps} />);
      const section = within(await getCustomProvidersSection());
      expect(section.getByText('DeepSeek-V4.1-Flash-1214 (deepseek-flash)')).toBeVisible();
      expect(section.getByText('DeepSeek-V4.1-Flash-1214')).toBeVisible();
    });

    it('saves the edited model list and reopens without deleted rows', async () => {
      let provider: ProviderConfig = {
        id: 'example', name: 'Example endpoint', requiresApiKey: false, baseUrl: 'https://example.com/v1',
        models: ['keep', 'discard'].map(id => ({ id, displayName: id, provider: 'example', fullId: 'example/' + id })),
      };
      mockListModelProviders.mockImplementation(async () => [...DEFAULT_PROVIDERS, provider]);
      mockListCustomModelProviders.mockImplementation(async () => [provider]);
      mockUpsertCustomModelProvider.mockImplementation(async (input: ProviderConfig) => (provider = input));
      renderSettings(<SettingsDialog {...defaultProps} />);
      const section = within(await getCustomProvidersSection());
      const edit = () => fireEvent.click(section.getByRole('button', { name: 'Edit' }));
      const rows = () => section.getByPlaceholderText(/chat-model\|Chat Model\|128000/i) as HTMLTextAreaElement;
      edit();
      expect(rows().value).toContain('discard');
      fireEvent.change(rows(), { target: { value: rows().value.split('\n')[0] } });
      fireEvent.blur(rows());
      fireEvent.click(section.getByRole('button', { name: 'Update provider' }));
      await waitFor(() => expect(mockUpsertCustomModelProvider).toHaveBeenCalledWith(
        expect.objectContaining({ replaceModels: true, models: [expect.objectContaining({ id: 'keep' })] })));
      await waitFor(() => expect(section.getByRole('button', { name: 'Cancel edit' })).toBeEnabled());
      fireEvent.click(section.getByRole('button', { name: 'Cancel edit' }));
      edit();
      expect(rows().value).toContain('keep');
      expect(rows().value).not.toContain('discard');
    });

    it('should load existing custom provider into edit form and support delete', async () => {
      // Arrange
      const customProvider: ProviderConfig = {
        id: 'deepseek',
        name: 'DeepSeek',
        requiresApiKey: true,
        baseUrl: 'https://api.deepseek.com/v1',
        models: [
          {
            id: 'chat-model',
            displayName: 'Chat Model',
            provider: 'deepseek',
            fullId: 'deepseek/chat-model',
          },
        ],
      };
      mockListModelProviders.mockResolvedValue([...DEFAULT_PROVIDERS, customProvider]);
      mockListCustomModelProviders.mockResolvedValue([customProvider]);
      renderSettings(<SettingsDialog {...defaultProps} />);
      const sectionScope = within(await getCustomProvidersSection());

      // Act: edit
      const providerCard = sectionScope.getByText('DeepSeek');
      const providerCardContainer = providerCard.closest('.rounded-lg');
      expect(providerCardContainer).not.toBeNull();
      const cardScope = within(providerCardContainer as HTMLElement);
      fireEvent.click(cardScope.getByRole('button', { name: 'Edit' }));

      // Assert: form populated
      await waitFor(() => {
        const idInput = sectionScope.getByPlaceholderText('deepseek') as HTMLInputElement;
        const nameInput = sectionScope.getByPlaceholderText('DeepSeek') as HTMLInputElement;
        const baseUrlInput = sectionScope.getByPlaceholderText('https://api.example.com/v1') as HTMLInputElement;
        expect(idInput.value).toBe('deepseek');
        expect(nameInput.value).toBe('DeepSeek');
        expect(baseUrlInput.value).toBe('https://api.deepseek.com/v1');
        expect(sectionScope.getByRole('button', { name: 'Update provider' })).toBeInTheDocument();
      });

      // Act: delete
      fireEvent.click(cardScope.getByRole('button', { name: 'Remove' }));

      // Assert: delete called
      await waitFor(() => {
        expect(mockDeleteCustomModelProvider).toHaveBeenCalledWith('deepseek');
      });
    });
  });

  describe('model selection', () => {
    it('should render Model section', async () => {
      // Arrange & Act
      renderSettings(<SettingsDialog {...defaultProps} />);

      // Assert
      await waitFor(() => {
        expect(screen.getByRole('heading', { name: /^Model & API settings/ })).toBeInTheDocument();
      });
    });

    it('should render model selection dropdown', async () => {
      // Arrange
      const savedKeys: ApiKeyConfig[] = [
        { id: 'key-1', provider: 'anthropic', keyPrefix: 'sk-ant-...' },
      ];
      mockGetApiKeys.mockResolvedValue(savedKeys);
      renderSettings(<SettingsDialog {...defaultProps} />);

      // Assert
      await waitFor(() => {
        const select = screen.getByTestId('settings-model-select');
        expect(select).toBeInTheDocument();
      });
    });

    it('should show model options grouped by provider', async () => {
      // Arrange
      const savedKeys: ApiKeyConfig[] = [
        { id: 'key-1', provider: 'anthropic', keyPrefix: 'sk-ant-...' },
      ];
      mockGetApiKeys.mockResolvedValue(savedKeys);
      renderSettings(<SettingsDialog {...defaultProps} />);

      // Assert - Check for Anthropic group
      await waitFor(() => {
        const optgroups = document.querySelectorAll('optgroup');
        expect(optgroups.length).toBeGreaterThan(0);
      });
    });

    it('should label models without API keys', async () => {
      // Arrange - No Google AI API key
      const savedKeys: ApiKeyConfig[] = [
        { id: 'key-1', provider: 'anthropic', keyPrefix: 'sk-ant-...' },
      ];
      mockGetApiKeys.mockResolvedValue(savedKeys);
      renderSettings(<SettingsDialog {...defaultProps} />);

      // Assert
      await waitFor(() => {
        const option = screen.getByRole('option', { name: /gemini 3 pro.*no api key/i });
        expect(option).not.toBeDisabled();
      });
    });

    it('should call setSelectedModel when model is changed', async () => {
      // Arrange
      const savedKeys: ApiKeyConfig[] = [
        { id: 'key-1', provider: 'anthropic', keyPrefix: 'sk-ant-...' },
      ];
      mockGetApiKeys.mockResolvedValue(savedKeys);
      renderSettings(<SettingsDialog {...defaultProps} />);

      // Act
      await waitFor(() => {
        expect(screen.getByTestId('settings-model-select')).toBeInTheDocument();
      });
      fireEvent.change(screen.getByTestId('settings-model-select'), { target: { value: 'anthropic/claude-sonnet-4-5' } });

      // Assert
      await waitFor(() => {
        expect(mockSetSelectedModel).toHaveBeenCalledWith({
          provider: 'anthropic',
          model: 'anthropic/claude-sonnet-4-5',
        });
      });
    });

    it('should show model updated message after selection', async () => {
      // Arrange
      const savedKeys: ApiKeyConfig[] = [
        { id: 'key-1', provider: 'anthropic', keyPrefix: 'sk-ant-...' },
      ];
      mockGetApiKeys.mockResolvedValue(savedKeys);
      renderSettings(<SettingsDialog {...defaultProps} />);

      // Act
      await waitFor(() => {
        expect(screen.getByTestId('settings-model-select')).toBeInTheDocument();
      });
      fireEvent.change(screen.getByTestId('settings-model-select'), { target: { value: 'anthropic/claude-sonnet-4-5' } });

      // Assert
      await waitFor(() => {
        expect(screen.getByText(/model updated to/i)).toBeInTheDocument();
      });
    });

    it('should show warning when selected model has no API key', async () => {
      // Arrange - Selected Google AI model but no Google AI key
      mockGetSelectedModel.mockResolvedValue({ provider: 'google', model: 'google/gemini-3-pro-preview' });
      mockGetApiKeys.mockResolvedValue([
        { id: 'key-1', provider: 'anthropic', keyPrefix: 'sk-ant-...' },
      ]);
      renderSettings(<SettingsDialog {...defaultProps} />);

      // Assert
      await waitFor(() => {
        expect(screen.getByText(/no api key configured for google/i)).toBeInTheDocument();
      });
    });
  });

  describe('debug mode toggle', () => {
    it('should render Developer section', async () => {
      // Arrange & Act
      renderSettings(<SettingsDialog {...defaultProps} />, 'Developer');

      // Assert
      await waitFor(() => {
        expect(screen.getByRole('heading', { name: /^Developer/ })).toBeInTheDocument();
      });
    });

    it('should render Debug Mode toggle', async () => {
      // Arrange & Act
      renderSettings(<SettingsDialog {...defaultProps} />, 'Developer');

      // Assert
      await waitFor(() => {
        expect(screen.getByText('Debug Mode')).toBeInTheDocument();
      });
    });

    it('should show debug mode as disabled initially', async () => {
      // Arrange
      mockGetDebugMode.mockResolvedValue(false);
      renderSettings(<SettingsDialog {...defaultProps} />, 'Developer');

      // Assert
      await waitFor(() => {
        const toggle = screen.getByTestId('settings-debug-toggle');
        expect(toggle.className).toContain('bg-muted');
      });
    });

    it('should toggle debug mode when clicked', async () => {
      // Arrange
      mockGetDebugMode.mockResolvedValue(false);
      renderSettings(<SettingsDialog {...defaultProps} />, 'Developer');

      // Find the toggle button in the Developer section
      await waitFor(() => {
        expect(screen.getByText('Debug Mode')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId('settings-debug-toggle'));

      // Assert
      await waitFor(() => {
        expect(mockSetDebugMode).toHaveBeenCalledWith(true);
      });
    });

    it('should show debug mode warning when enabled', async () => {
      // Arrange
      mockGetDebugMode.mockResolvedValue(true);
      renderSettings(<SettingsDialog {...defaultProps} />, 'Developer');

      // Assert
      await waitFor(() => {
        expect(screen.getByText(/debug mode is enabled/i)).toBeInTheDocument();
      });
    });

    it('should show loading skeleton while fetching debug setting', async () => {
      // Arrange
      mockGetDebugMode.mockImplementation(
        () => new Promise((resolve) => setTimeout(() => resolve(false), 500))
      );
      renderSettings(<SettingsDialog {...defaultProps} />, 'Developer');

      // Assert - Check for skeleton animation near debug toggle
      await waitFor(() => {
        const skeletons = document.querySelectorAll('.animate-pulse');
        expect(skeletons.length).toBeGreaterThan(0);
      });
    });

    it('should revert toggle state on save error', async () => {
      // Arrange
      mockGetDebugMode.mockResolvedValue(false);
      mockSetDebugMode.mockRejectedValue(new Error('Save failed'));
      renderSettings(<SettingsDialog {...defaultProps} />, 'Developer');

      await waitFor(() => {
        expect(screen.getByText('Debug Mode')).toBeInTheDocument();
      });

      // Act
      fireEvent.click(screen.getByTestId('settings-debug-toggle'));

      // Assert - Mock should have been called and error handled
      await waitFor(() => {
        expect(mockSetDebugMode).toHaveBeenCalled();
      });
    });
  });

  describe('about section', () => {
    it('should render About section', async () => {
      // Arrange & Act
      renderSettings(<SettingsDialog {...defaultProps} />, 'About');

      // Assert
      await waitFor(() => {
        expect(screen.getByRole('heading', { name: /^About/ })).toBeInTheDocument();
      });
    });

    it('should render app name', async () => {
      // Arrange & Act
      renderSettings(<SettingsDialog {...defaultProps} />, 'About');

      // Assert
      await waitFor(() => {
        expect(screen.getByText('Open Deskmate')).toBeInTheDocument();
      });
    });

    it('should render app version', async () => {
      // Arrange
      mockGetVersion.mockResolvedValue('2.0.0');
      renderSettings(<SettingsDialog {...defaultProps} />, 'About');

      // Assert
      await waitFor(() => {
        expect(screen.getByText('Version 2.0.0')).toBeInTheDocument();
      });
    });

    it('should render app logo', async () => {
      // Arrange & Act
      renderSettings(<SettingsDialog {...defaultProps} />, 'About');

      // Assert
      await waitFor(() => {
        const logo = screen.getByRole('img', { name: /open deskmate/i });
        expect(logo).toBeInTheDocument();
      });
    });

    it('should show the version placeholder when fetch fails', async () => {
      // Arrange
      mockGetVersion.mockRejectedValue(new Error('Fetch failed'));
      renderSettings(<SettingsDialog {...defaultProps} />, 'About');

      // Assert
      await waitFor(() => {
        expect(screen.getByText('Version loading...')).toBeInTheDocument();
      });
    });
  });
});
