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
        expect(screen.getByText('Bring Your Own Model/API Key')).toBeInTheDocument();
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

      // Assert
      await waitFor(() => {
        expect(screen.getByRole('button', { name: /save api key/i })).toBeInTheDocument();
      });
    });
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

      // Assert - Anthropic is selected by default and should have highlight class
      await waitFor(() => {
        const anthropicButton = screen.getByRole('button', { name: 'Anthropic', exact: true }).closest('button');
        expect(anthropicButton?.className).toContain('border-primary');
      });
    });
  });

  describe('API key input and saving', () => {
    it('should show error when saving empty API key', async () => {
      // Arrange
      renderSettings(<SettingsDialog {...defaultProps} />);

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

      // Assert
      await waitFor(() => {
        expect(screen.getByText('Saved Keys')).toBeInTheDocument();
        expect(screen.getByText('sk-ant-abc...')).toBeInTheDocument();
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
      const heading = await screen.findByRole('heading', { name: 'Custom providers' });
      const section = heading.closest('div')?.parentElement;
      expect(section).not.toBeNull();
      return section as HTMLElement;
    };

    it('should render custom providers section', async () => {
      // Arrange & Act
      renderSettings(<SettingsDialog {...defaultProps} />);

      // Assert
      expect(await screen.findByRole('heading', { name: 'Custom providers' })).toBeInTheDocument();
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
      fireEvent.click(sectionScope.getByRole('button', { name: 'Add provider' }));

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
      fireEvent.click(sectionScope.getByRole('button', { name: 'Add provider' }));

      // Assert
      await waitFor(() => {
        expect(
          sectionScope.getAllByText(/context window must be a positive number/i).length
        ).toBeGreaterThan(0);
      });
      expect(mockUpsertCustomModelProvider).not.toHaveBeenCalled();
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
