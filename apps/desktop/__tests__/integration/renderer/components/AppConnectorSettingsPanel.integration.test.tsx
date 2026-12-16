/** @vitest-environment jsdom */
import { describe, it, vi, expect, beforeEach } from 'vitest';
import { render, fireEvent, screen, waitFor } from '@testing-library/react';
import type { AppConnectorExtensionState as Entry } from '@accomplish/shared';
import AppConnectorSettingsPanel from '@/components/layout/AppConnectorSettingsPanel';

const api = {
  setAppConnectorExtensionConfig: vi.fn(async (config) => ({ config })),
  setAppConnectorExtensionSecret: vi.fn(),
  getAppConnectorOAuthClientSecretStatus: vi.fn(async () => ({ secretSet: false })),
  setAppConnectorOAuthClientSecret: vi.fn(),
  startAppConnectorOAuthFlow: vi.fn(async () => ({
    flowId: 'flow',
    authorizeUrl: 'https://example.test/authorize',
  })),
  testAppConnectorRuntime: vi.fn(async () => ({ ok: true, detail: 'Connection works' })),
  executeAppConnector: vi.fn(),
  deleteAppConnectorExtensionInstance: vi.fn(),
  selectFolder: vi.fn(async () => 'C:/my-vault'),
};
vi.mock('@/lib/accomplish', () => ({ getAccomplish: () => api }));
const github: Entry = {
  definition: {
    id: 'github',
    name: 'GitHub',
    description: 'Use repositories',
    authMethod: 'pat',
    docsUrl: 'https://example.test',
  },
  config: {
    id: 'github',
    instanceId: 'work',
    name: 'Work',
    accountId: 'work',
    agentId: 'dev',
    enabled: true,
    autoBindTools: true,
    updatedAt: '2026-01-01',
  },
  runtimeKey: 'github::work',
  secretSet: false,
  actions: [
    { action: 'read_file', risk: 'read', description: 'Read a file' },
    { action: 'create_issue', risk: 'write', description: 'Create an issue' },
  ],
  activity: [{ agentId: 'dev', action: 'read_file', at: '2026-01-01', outcome: 'success', durationMs: 37 }],
};
const gmail: Entry = {
  definition: {
    id: 'gmail',
    name: 'Gmail',
    description: 'Work with mail',
    authMethod: 'oauth2',
    docsUrl: 'https://example.test',
  },
  config: { id: 'gmail', instanceId: 'default', enabled: false, autoBindTools: true, updatedAt: '2026-01-01' },
  runtimeKey: 'gmail',
  secretSet: false,
};
const agents = [
  { id: 'dev', name: 'Developer' },
  { id: 'main', name: 'Main' },
];
const refresh = vi.fn(async () => {});
function open(entries = [github, gmail]) {
  return render(
    <AppConnectorSettingsPanel
      entries={entries}
      agents={agents}
      defaultAgentId="main"
      statuses={
        new Map([
          [
            'github::work',
            { connectorId: 'github', configured: true, running: true, mode: 'token', health: 'unverified' },
          ],
        ])
      }
      error={null}
      loading={false}
      icon={() => null}
      refresh={refresh}
      publicCallback=""
    />,
  );
}
describe('App connector settings', () => {
  beforeEach(() => vi.clearAllMocks());
  it('saves instance permissions, custom actions and an explicitly cleared owner/account', async () => {
    open();
    fireEvent.change(screen.getByLabelText('Account ID (optional)'), { target: { value: '' } });
    fireEvent.click(screen.getByText('Agent access'));
    fireEvent.click(screen.getByRole('switch', { name: 'Auto-bind tools' }));
    fireEvent.change(screen.getByLabelText('Account owner'), { target: { value: '' } });
    fireEvent.change(screen.getByLabelText('Access for Developer'), { target: { value: 'custom' } });
    fireEvent.click(screen.getByLabelText('read_file'));
    fireEvent.change(screen.getByLabelText('Access for Main'), { target: { value: 'disabled' } });
    fireEvent.click(screen.getByText('Save connector settings'));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(api.setAppConnectorExtensionConfig).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'github',
        instanceId: 'work',
        agentId: '',
        accountId: '',
        autoBindTools: false,
        accessByAgent: { dev: 'custom', main: 'disabled' },
        allowedActionsByAgent: { dev: ['read_file'] },
      }),
    );
  });
  it('distinguishes configured from tested and provides action search and recent outcomes', async () => {
    open();
    expect(screen.getAllByText('Unverified')).toHaveLength(2);
    fireEvent.click(screen.getByText('Test connection'));
    expect(await screen.findByText('Connection works')).toBeInTheDocument();
    expect(api.testAppConnectorRuntime).toHaveBeenCalledWith('github', 'work');
    fireEvent.click(screen.getByRole('button', { name: /Actions/ }));
    fireEvent.change(screen.getByRole('searchbox', { name: /this app/ }), { target: { value: 'issue' } });
    expect(screen.getByText('Create an issue')).toBeInTheDocument();
    expect(screen.queryByText('Read a file')).toBeNull();
    fireEvent.click(screen.getByText('Activity'));
    expect(screen.getByText('37 ms')).toBeInTheDocument();
    expect(screen.getByText(/Developer ·/)).toBeInTheDocument();
  });
  it('keeps unsaved credentials out of other accounts and uses secure storage for OAuth', async () => {
    open();
    fireEvent.change(screen.getByPlaceholderText('Paste your credential'), { target: { value: 'unused-secret' } });
    fireEvent.click(screen.getByText('Gmail'));
    fireEvent.click(screen.getByText('Discard changes'));
    fireEvent.change(screen.getByLabelText('Client ID'), { target: { value: 'client' } });
    fireEvent.change(screen.getByPlaceholderText('Client secret'), { target: { value: 'private' } });
    fireEvent.change(screen.getByLabelText('Callback method'), { target: { value: 'desktop' } });
    expect(screen.getByText('accomplish://callback')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Save & connect'));
    await screen.findByText('Finish signing in through your browser.');
    expect(api.setAppConnectorOAuthClientSecret).toHaveBeenCalledWith('gmail', 'private', 'default');
    expect(api.setAppConnectorExtensionSecret).not.toHaveBeenCalled();
    expect(JSON.stringify(api.setAppConnectorExtensionConfig.mock.calls)).not.toContain('private');
    expect(api.startAppConnectorOAuthFlow).toHaveBeenCalledWith(
      expect.objectContaining({
        connectorId: 'gmail',
        connectorInstanceId: 'default',
        clientId: 'client',
        redirectMode: 'desktop',
      }),
    );
  });
  it('preserves local folder selection and requires confirmation for destructive changes', async () => {
    open([
      {
        ...gmail,
        definition: { ...gmail.definition, id: 'obsidian', authMethod: 'local', name: 'Obsidian' },
        config: { ...gmail.config, id: 'obsidian' },
        runtimeKey: 'obsidian',
      },
    ]);
    fireEvent.click(screen.getByText('Browse'));
    await screen.findByDisplayValue('C:/my-vault');
    fireEvent.click(screen.getByRole('switch', { name: 'Enable connector' }));
    fireEvent.click(screen.getByText('Save & test'));
    await screen.findByText('Connection works');
    expect(api.setAppConnectorExtensionConfig).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'obsidian', baseUrl: 'C:/my-vault', enabled: true }),
    );
    fireEvent.click(screen.getByText('Advanced settings'));
    fireEvent.click(screen.getByText('Delete instance'));
    expect(api.deleteAppConnectorExtensionInstance).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('Confirm'));
    await waitFor(() =>
      expect(api.deleteAppConnectorExtensionInstance).toHaveBeenCalledWith('obsidian', 'default'),
    );
  });
});
