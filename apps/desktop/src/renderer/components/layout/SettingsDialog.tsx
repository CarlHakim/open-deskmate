import { settingsModelLabel } from '@/lib/settings-model-label';
import { BuildBudgetDefaults } from '@/components/build/BuildBudgetEditor';
'use client';

import { PermissionPolicyPanel } from './PermissionPolicyPanel';
import { ProviderConnection, ProviderHeader, ProviderMark } from '../ProviderConnection';
import { SubscriptionAccounts, subscriptionPlans } from '../SubscriptionAccounts';
import { ExperienceSettings } from '../chat/ExperienceSettings';

import {
  useState,
  useEffect,
  useMemo,
  useCallback,
  useDeferredValue,
  useRef,
  Children,
  Fragment,
  lazy,
  Suspense,
  isValidElement,
  cloneElement,
  memo,
  type ReactNode,
  type ReactElement,
  type RefObject,
} from 'react';
import { getAccomplish } from '@/lib/accomplish';
import { WebDevicesPanel } from './WebDevicesPanel';
import { analytics } from '@/lib/analytics';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogFooter,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  BookOpen, Gauge, Pencil, Plus, Server, Compass, Play, RefreshCw,
  Activity,
  Trash2,
  CheckCircle2,
  AlertCircle,
  Bell,
  Bot,
  Brain,
  Bug,
  Cpu,
  DollarSign,
  Loader2,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  FileText,
  Folder,
  Globe,
  History,
  Info,
  Check,
  Lock,
  Mic,
  Monitor,
  Palette,
  Plug,
  Puzzle,
  RotateCcw,
  Rocket,
  Save,
  Search,
  Shield,
  Smartphone,
  Sparkles,
  Layers,
  type LucideIcon,
  Cloud,
  Mail,
  MessageCircle,
  MessagesSquare,
  Orbit,
  Radio,
  FileSearch,
} from 'lucide-react';
import { BsSlack } from 'react-icons/bs';
import {
  SiDiscord,
  SiDropbox,
  SiFigma,
  SiGithub,
  SiGmail,
  SiGooglecalendar,
  SiGooglechat,
  SiGoogledocs,
  SiGoogledrive,
  SiGooglemaps,
  SiGooglephotos,
  SiGooglesheets,
  SiGoogleslides,
  SiGoogletasks,
  SiImessage,
  SiLine,
  SiMatrix,
  SiMattermost,
  SiMiro,
  SiNextcloud,
  SiNotion,
  SiObsidian,
  SiSignal,
  SiSupabase,
  SiTelegram,
  SiTrello,
  SiWhatsapp,
  SiYoutube,
  SiZalo,
} from 'react-icons/si';
import type {
  ApiKeyConfig,
  BuildDiffEnforcementMode,
  PermissionPolicyAction,
  PermissionPolicyAuditEntry,
  PermissionPolicyAuditOrigin,
  OpenCodePermissionPreview,
  PermissionPolicySettings,
  PluginDiagnosticsHistoryEntry,
  PluginDiagnosticsRecord,
  PluginRecord,
  PluginRegistryState,
  OllamaToolMode,
  ModelConfig,
  ProviderConfig,
  ProviderType,
  SelectedModel,
  ScheduledTask,
  ScheduleConfig,
  AutomationDraftResult,
  AgentProfile,
  AgentChatRecallMode,
  AppConnectorExtensionState,
  AppConnectorRuntimeStatus,
  GatewayPeerKind,
  VoiceWakeConfig,
  NodePairingList,
  GatewayConfig,
  GatewayConnectorDiscoverySnapshot,
  GatewayConnectorExtensionState,
  GatewayConnectorRuntimeStatus,
  GatewayRouteBinding,
  GatewayRunRecord,
  GatewayRuntimeStatus,
  GatewaySessionRecord,
  UsagePricingSettings,
  UsagePricingAutofillResult,
  ChatToolCompatibilityCheckResult,
  UserSkillAssistantAskResponse,
  UserSkillCuratorRunRecord,
  AgentConfig,
  ExecutionProfile,
  ExecutionProfileCreateInput,
  ExecutionProfileKind,
  ExecutionProfileUpdateInput,
  AlwaysOnStatusSnapshot,
  ConnectorDeliveryRecord,
  MemoryEntrySummary,
  MemoryChangeRecord,
  MemorySearchResult,
  ToolsetId,
  UsageProject,
} from '@accomplish/shared';
import { DEFAULT_PROVIDERS } from '@accomplish/shared';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { notifyPluginCommandsChanged } from '@/hooks/usePluginSlashCommands';
import appIcon from '../../../../resources/icon.png';
import { useAgentStore } from '@/stores/agentStore';
import { useAttachmentStore } from '@/stores/attachmentStore';
import { emitSelectedModelChanged } from '@/lib/selected-model-events';
import { isAgentCharacterAvatar } from '@/lib/agent-character-gallery';
import { CHAT_BACKGROUNDS, DEFAULT_CHAT_BACKGROUND_ID } from '@/lib/chat-backgrounds';
import { VoicePanel } from './VoicePanel';
import { SkillActions, SkillsPanel } from './SkillsPanel';
import { AutomationsPanel, frequency } from './AutomationsPanel';
import { GatewaySettingsPanel, WebhookEndpoints } from './GatewaySettingsPanel';
import { SettingsSectionActive } from './settings-section-activity';
import { AgentWorkspace, type AgentTab } from './AgentWorkspace';
import AgentAvatarPicker, { AgentAvatarIcon } from './AgentAvatarPicker';
import { DeferredSearchAuditDialog } from './DeferredDialogs';
import {
  AGENT_FALLBACK_MODEL,
  API_KEY_PROVIDER_LABEL_OVERRIDES,
  CUSTOM_PROVIDER_ID_RE,
  CUSTOM_PROVIDER_MODELS_FORMAT_HELPER,
  extractNodeText,
  formatAllowlist,
  formatIsoDateTime,
  getSettingsSectionKey,
  KNOWN_API_KEY_FORMATS,
  NODE_BADGE_COLORS,
  NODE_BADGE_ICONS,
  parseAllowlist,
  parseCustomProviderModels,
  PROVIDER_NAME_BY_ID,
  REQUIRED_SKILLS,
  SETTINGS_SECTION_EXPANDED_STORAGE_KEY,
  type DoctorCheck,
  type SkillStatus,
  type UserSkillDependencyStatusEntry,
  type UserSkillDependencyStatusReport,
  type UserSkillEntry,
  type UserSkillInstallOption,
  type UserSkillsReport,
  type UserSkillZipCandidate,
  type UserSkillZipInspectResponse,
  type UserSkillZipInstallResult,
  validateCustomProviderModels,
} from './SettingsDialog.shared';

interface SettingsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onApiKeySaved?: () => void;
  initialSectionQuery?: string;
}

const AGENT_LOOP_DEFAULT_MAX_ITERATIONS = 4;
const AGENT_LOOP_DEFAULT_TIMEOUT_SECONDS = 5 * 60;
const AGENT_AVATAR_FRAME_OPTIONS = ['none', 'soft', 'circle', 'badge'] as const;
const AGENT_ANSWER_STYLE_OPTIONS = ['balanced', 'concise', 'detailed', 'playful'] as const;
const AGENT_PRESENCE_ANIMATION_OPTIONS = ['none', 'pulse', 'glow', 'typing'] as const;
const AGENT_REACTION_MODE_OPTIONS = ['off', 'minimal', 'standard', 'playful'] as const;
const AGENT_ACCENT_SWATCHES = [
  '#14b8a6',
  '#38bdf8',
  '#3b82f6',
  '#6366f1',
  '#8b5cf6',
  '#d946ef',
  '#f43f5e',
  '#f59e0b',
  '#10b981',
  '#64748b',
] as const;
type AgentAvatarFrameOption = (typeof AGENT_AVATAR_FRAME_OPTIONS)[number];
type AgentAnswerStyleOption = (typeof AGENT_ANSWER_STYLE_OPTIONS)[number];
type AgentPresenceAnimationOption = (typeof AGENT_PRESENCE_ANIMATION_OPTIONS)[number];
type AgentReactionModeOption = (typeof AGENT_REACTION_MODE_OPTIONS)[number];
type AgentBuilderStepId =
  | 'purpose'
  | 'model'
  | 'tools'
  | 'memory'
  | 'connectors'
  | 'subagents'
  | 'appearance'
  | 'test';
const AGENT_HEARTBEAT_DEFAULT_INTERVAL_MINUTES = 5;
const AGENT_HEARTBEAT_DEFAULT_DAILY_TIME = '09:00';
const AGENT_HEARTBEAT_DEFAULT_TIME_ZONE = 'system';
const AGENT_HEARTBEAT_DEFAULT_WINDOW_START_TIME = '09:00';
const AGENT_HEARTBEAT_DEFAULT_WINDOW_END_TIME = '17:00';
const AGENT_HEARTBEAT_DEFAULT_PROMPT = [
  'Heartbeat check-in:',
  '- Review your current context and memory.',
  '- If there is actionable follow-up work, do it.',
  '- If nothing is needed, briefly report that systems are stable.',
].join('\n');
const AGENT_BUILDER_STEPS: Array<{ id: AgentBuilderStepId; label: string; description: string }> = [
  { id: 'purpose', label: 'Purpose', description: 'Role, workspace, and persona' },
  { id: 'model', label: 'Model', description: 'Global or agent-specific routing' },
  { id: 'tools', label: 'Tools', description: 'Toolsets and on-demand discovery' },
  { id: 'memory', label: 'Learning', description: 'Memory and skill learning' },
  { id: 'connectors', label: 'Connectors', description: 'Bindings and always-on readiness' },
  { id: 'subagents', label: 'Subagents', description: 'Delegation limits' },
  { id: 'appearance', label: 'Appearance', description: 'Avatar and chat presentation' },
  { id: 'test', label: 'Readiness', description: 'Review and compatibility check' },
];
const AGENT_BUILDER_DEFAULT_TOOLSET_IDS: ToolsetId[] = ['desktop_full', 'custom'];
const AGENT_BUILDER_TOOLSET_OPTIONS: Array<{ id: ToolsetId; label: string; description: string }> = [
  {
    id: 'chat_safe',
    label: 'Chat safe',
    description: 'Basic conversation tools and low-risk Chat Mode helpers.',
  },
  {
    id: 'research',
    label: 'Research',
    description: 'Web fetch/search capabilities for current information.',
  },
  {
    id: 'coding',
    label: 'Coding',
    description: 'Workspace read/edit capabilities for code and file tasks.',
  },
  {
    id: 'build_runtime',
    label: 'Build runtime',
    description: 'Build/test/runtime tools for implementation workflows.',
  },
  {
    id: 'messaging_safe',
    label: 'Messaging safe',
    description: 'Safer messaging connector capabilities.',
  },
  {
    id: 'desktop_full',
    label: 'Desktop full',
    description: 'Full OpenDeskmate desktop tool surface.',
  },
  {
    id: 'local_model_light',
    label: 'Local light',
    description: 'Compact local-model tool surface.',
  },
  {
    id: 'local_model_extended',
    label: 'Local extended',
    description: 'Expanded local-model tool surface.',
  },
  {
    id: 'custom',
    label: 'Custom MCP',
    description: 'User-configured MCP servers and custom tools.',
  },
];

function AgentToolsetPicker({ ids, onChange }: { ids: ToolsetId[]; onChange: (ids: ToolsetId[]) => void }) {
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      {AGENT_BUILDER_TOOLSET_OPTIONS.map((option) => {
        const selected = ids.includes(option.id);
        return (
          <label
            key={option.id}
            className={`flex items-start gap-3 rounded-md border px-3 py-2 text-sm ${
              selected ? 'border-primary/50 bg-primary/10' : 'border-border/60 bg-background'
            }`}
          >
            <input
              type="checkbox"
              checked={selected}
              onChange={(e) => onChange(e.target.checked ? [...ids, option.id] : ids.filter(id => id !== option.id))}
              className="mt-0.5"
            />
            <span>
              <span className="block font-medium text-foreground">{option.label}</span>
              <span className="mt-0.5 block text-xs text-muted-foreground">{option.description}</span>
            </span>
          </label>
        );
      })}
    </div>
  );
}

function getAvatarFrameClass(frame: AgentAvatarFrameOption | string | undefined): string {
  if (frame === 'circle') return 'rounded-full';
  if (frame === 'badge') return 'rounded-2xl ring-2 ring-offset-2 ring-offset-background';
  if (frame === 'soft') return 'rounded-2xl';
  return 'rounded-xl';
}

function getAnswerStylePreviewClass(style: AgentAnswerStyleOption | string | undefined): string {
  if (style === 'concise') return 'px-2 py-1 text-[10px]';
  if (style === 'detailed') return 'px-3 py-2 text-[11px]';
  if (style === 'playful') return 'px-2.5 py-1.5 text-[11px] shadow-[0_8px_24px_rgba(20,184,166,0.18)]';
  return 'px-2.5 py-1.5 text-[11px]';
}

function getPresenceAnimationPreviewClass(animation: AgentPresenceAnimationOption | string | undefined): string {
  if (animation === 'pulse') return 'animate-pulse';
  if (animation === 'glow') return 'shadow-[0_0_18px_rgba(20,184,166,0.42)]';
  if (animation === 'typing') return 'animate-bounce';
  return '';
}

const SETTINGS_SECTION_SEARCH_KEYWORDS: Record<string, string[]> = {
  'Interaction appearance': ['calm', 'balanced', 'playful', 'motion', 'animation', 'sound', 'chime', 'celebration', 'journey'],
  'Model & API settings': [
    'ollama',
    'local model',
    'context limit',
    'context window',
    'provider',
    'api key',
    'google',
    'anthropic',
    'openai',
    'minimax',
  ],
  'API usage estimate': ['pricing', 'tokens', 'input hit', 'input miss', 'output cost', 'usage', 'budget'],
  'Saved Prompts & Recipes': ['saved prompts', 'recipes', 'categories', 'prompt library'],
  Skills: ['skills', 'skill curator', 'save as skill', 'dependencies', 'learning'],
  Plugins: ['plugins', 'connectors', 'tool plugins', 'managed plugins'],
  Automations: ['scheduled tasks', 'schedules', 'always on', 'heartbeat', 'draft schedule', 'webhooks', 'triggers', 'run history', 'templates', 'cron'],
  'OpenDeskMate Web': ['WebChat', 'web access', 'remote access', 'phone', 'tablet', 'browser', 'QR code', 'pair a device', 'paired devices', 'access history', 'device permissions'],
  'Gateway & Security': ['network', 'port', 'bind address', 'Tailscale', 'Serve', 'Funnel', 'auth', 'API token', 'password', 'security log', 'routing', 'sessions', 'RPC', 'diagnostics', 'connector discovery'],
  'Messaging Connector Extensions': ['telegram', 'discord', 'slack', 'messaging', 'connector', 'delivery', 'bot token'],
  'App Connector Extensions': ['apps', 'google drive', 'notion', 'github', 'connector'],
  'Voice Wake + Talk Mode': ['voice', 'microphone', 'wake word', 'talk mode'],
  Agents: [
    'agent',
    'avatar',
    'role',
    'tool discovery',
    'on-demand tools',
    'automatic learning',
    'memory mode',
    'always-on',
    'model override',
  ],
  Startup: ['startup', 'launch', 'background'],
  'Build Mode Safety': ['token', 'allowance', 'budget', 'unlimited', 'build', 'diff', 'auto apply', 'approval', 'safety'],
  'Execution Profiles': ['execution profile', 'local windows', 'ssh', 'docker', 'cloud worker', 'remote'],
  'Workspace Defaults': ['workspace', 'folder', 'default path'],
  'Memory (User Context)': ['memory', 'user.md', 'memory.md', 'daily memory', 'snapshots', 'learning history'],
  'Browser Profile': ['browser', 'profile', 'dev browser'],
  'Runtime Hooks': ['hooks', 'runtime', 'scripts'],
  'Permission Policy': ['permissions', 'file permission', 'workspace writes', 'auto allow', 'tool approval'],
  Developer: ['developer', 'debug', 'search audit', 'audit', 'local search'],
  Doctor: ['doctor', 'diagnostics', 'health check', 'troubleshooting'],
  About: ['version', 'app version', 'platform', 'about'],
};

type SettingsSectionVisual = {
  Icon: LucideIcon;
  accentClass: string;
  headerClass: string;
  iconClass: string;
};

const DEFAULT_SETTINGS_SECTION_VISUAL: SettingsSectionVisual = {
  Icon: FileText,
  accentClass: 'bg-primary',
  headerClass: 'bg-muted/45',
  iconClass: 'border-primary/25 bg-primary/10 text-primary',
};

const SETTINGS_SECTION_VISUALS: Record<string, SettingsSectionVisual> = {
  'Model & API settings': {
    Icon: Cpu,
    accentClass: 'bg-sky-500',
    headerClass: 'bg-sky-500/10',
    iconClass: 'border-sky-500/25 bg-sky-500/10 text-sky-500',
  },
  'API usage estimate': {
    Icon: DollarSign,
    accentClass: 'bg-emerald-500',
    headerClass: 'bg-emerald-500/10',
    iconClass: 'border-emerald-500/25 bg-emerald-500/10 text-emerald-500',
  },
  'Saved Prompts & Recipes': {
    Icon: BookOpen,
    accentClass: 'bg-cyan-500',
    headerClass: 'bg-cyan-500/10',
    iconClass: 'border-cyan-500/25 bg-cyan-500/10 text-cyan-500',
  },
  Skills: {
    Icon: Layers,
    accentClass: 'bg-primary',
    headerClass: 'bg-primary/10',
    iconClass: 'border-primary/25 bg-primary/10 text-primary',
  },
  Plugins: {
    Icon: Puzzle,
    accentClass: 'bg-fuchsia-500',
    headerClass: 'bg-fuchsia-500/10',
    iconClass: 'border-fuchsia-500/25 bg-fuchsia-500/10 text-fuchsia-500',
  },
  Automations: {
    Icon: Bell,
    accentClass: 'bg-amber-500',
    headerClass: 'bg-amber-500/10',
    iconClass: 'border-amber-500/25 bg-amber-500/10 text-amber-500',
  },
  'OpenDeskMate Web': {
    Icon: Globe,
    accentClass: 'bg-teal-500',
    headerClass: 'bg-teal-500/10',
    iconClass: 'border-teal-500/25 bg-teal-500/10 text-teal-500',
  },
  'Gateway & Security': {
    Icon: Shield,
    accentClass: 'bg-sky-500',
    headerClass: 'bg-sky-500/10',
    iconClass: 'border-sky-500/25 bg-sky-500/10 text-sky-500',
  },
  'Messaging Connector Extensions': {
    Icon: MessagesSquare,
    accentClass: 'bg-indigo-500',
    headerClass: 'bg-indigo-500/10',
    iconClass: 'border-indigo-500/25 bg-indigo-500/10 text-indigo-500',
  },
  'App Connector Extensions': {
    Icon: Plug,
    accentClass: 'bg-blue-500',
    headerClass: 'bg-blue-500/10',
    iconClass: 'border-blue-500/25 bg-blue-500/10 text-blue-500',
  },
  'Voice Wake + Talk Mode': {
    Icon: Mic,
    accentClass: 'bg-rose-500',
    headerClass: 'bg-rose-500/10',
    iconClass: 'border-rose-500/25 bg-rose-500/10 text-rose-500',
  },
  'Mobile node companions (pilot)': {
    Icon: Smartphone,
    accentClass: 'bg-teal-500',
    headerClass: 'bg-teal-500/10',
    iconClass: 'border-teal-500/25 bg-teal-500/10 text-teal-500',
  },
  Agents: {
    Icon: Bot,
    accentClass: 'bg-teal-500',
    headerClass: 'bg-teal-500/10',
    iconClass: 'border-teal-500/25 bg-teal-500/10 text-teal-500',
  },
  Startup: {
    Icon: Rocket,
    accentClass: 'bg-orange-500',
    headerClass: 'bg-orange-500/10',
    iconClass: 'border-orange-500/25 bg-orange-500/10 text-orange-500',
  },
  'Build Mode Safety': {
    Icon: Shield,
    accentClass: 'bg-lime-500',
    headerClass: 'bg-lime-500/10',
    iconClass: 'border-lime-500/25 bg-lime-500/10 text-lime-500',
  },
  'Execution Profiles': {
    Icon: Monitor,
    accentClass: 'bg-slate-400',
    headerClass: 'bg-slate-500/10',
    iconClass: 'border-slate-400/25 bg-slate-500/10 text-slate-300',
  },
  'Workspace Defaults': {
    Icon: Folder,
    accentClass: 'bg-yellow-500',
    headerClass: 'bg-yellow-500/10',
    iconClass: 'border-yellow-500/25 bg-yellow-500/10 text-yellow-500',
  },
  'Memory (User Context)': {
    Icon: Brain,
    accentClass: 'bg-pink-500',
    headerClass: 'bg-pink-500/10',
    iconClass: 'border-pink-500/25 bg-pink-500/10 text-pink-500',
  },
  'Browser Profile': {
    Icon: Globe,
    accentClass: 'bg-blue-400',
    headerClass: 'bg-blue-400/10',
    iconClass: 'border-blue-400/25 bg-blue-400/10 text-blue-400',
  },
  'Runtime Hooks': {
    Icon: Activity,
    accentClass: 'bg-red-500',
    headerClass: 'bg-red-500/10',
    iconClass: 'border-red-500/25 bg-red-500/10 text-red-500',
  },
  'Permission Policy': {
    Icon: Shield,
    accentClass: 'bg-sky-500',
    headerClass: 'bg-sky-500/10',
    iconClass: 'border-sky-500/25 bg-sky-500/10 text-sky-500',
  },
  Developer: {
    Icon: Bug,
    accentClass: 'bg-zinc-400',
    headerClass: 'bg-zinc-500/10',
    iconClass: 'border-zinc-400/25 bg-zinc-500/10 text-zinc-300',
  },
  Doctor: {
    Icon: CheckCircle2,
    accentClass: 'bg-green-500',
    headerClass: 'bg-green-500/10',
    iconClass: 'border-green-500/25 bg-green-500/10 text-green-500',
  },
  About: {
    Icon: Info,
    accentClass: 'bg-primary',
    headerClass: 'bg-primary/10',
    iconClass: 'border-primary/25 bg-primary/10 text-primary',
  },
};

const EXECUTION_PROFILE_KIND_OPTIONS: Array<{ kind: ExecutionProfileKind; label: string; description: string }> = [
  {
    kind: 'local_windows',
    label: 'Local Windows',
    description: 'Run tasks on this Windows desktop.',
  },
  {
    kind: 'ssh',
    label: 'SSH',
    description: 'Future remote host runner. Secrets are not stored here.',
  },
  {
    kind: 'docker',
    label: 'Docker',
    description: 'Future container runner using a local Docker image.',
  },
  {
    kind: 'cloud_worker',
    label: 'Cloud Worker',
    description: 'Future managed worker endpoint.',
  },
];

const EXECUTION_PROFILE_KIND_LABELS: Record<ExecutionProfileKind, string> = Object.fromEntries(
  EXECUTION_PROFILE_KIND_OPTIONS.map((entry) => [entry.kind, entry.label])
) as Record<ExecutionProfileKind, string>;

function describeExecutionProfile(profile: ExecutionProfile): string {
  const settings = profile.settings;
  if (settings.kind === 'local_windows') {
    return `Shell: ${settings.shell}`;
  }
  if (settings.kind === 'ssh') {
    return `${settings.username ? `${settings.username}@` : ''}${settings.host}:${settings.port}`;
  }
  if (settings.kind === 'docker') {
    return `Image: ${settings.image}`;
  }
  return settings.providerLabel
    ? `${settings.providerLabel} - ${settings.workerUrl}`
    : settings.workerUrl;
}

const OLLAMA_TOOL_MODE_OPTIONS: Array<{
  value: OllamaToolMode;
  label: string;
  context: string;
  description: string;
  useWhen: string;
}> = [
  {
    value: 'off',
    label: 'Chat only',
    context: 'Lowest context use',
    description: 'No tools. Best for small local models and normal question-answer chat.',
    useWhen: 'Use this when the model is small, replies are getting cut off, or you only need plain conversation.',
  },
  {
    value: 'internet',
    label: 'Internet lookup',
    context: 'Low context use',
    description: 'Adds web fetch/search tools for current information without loading workspace or desktop tools.',
    useWhen: 'Use this for research, URLs, documentation lookups, and current facts.',
  },
  {
    value: 'workspace-read',
    label: 'Workspace read',
    context: 'Moderate context use',
    description: 'Lets the local model read, list, and search files, plus use internet lookup.',
    useWhen: 'Use this when you want it to explain or inspect a project without changing files.',
  },
  {
    value: 'workspace-edit',
    label: 'Workspace edit',
    context: 'Higher context use',
    description: 'Adds file creation and editing tools, but keeps shell, desktop automation, and MCP servers off.',
    useWhen: 'Use this for local model code edits when the model can handle tool calls reliably.',
  },
  {
    value: 'desktop',
    label: 'Desktop tools',
    context: 'Large context use',
    description: 'Loads the full OpenDeskmate desktop prompt, built-in tools, and built-in desktop MCP servers.',
    useWhen: 'Use this for larger local models that need browser/app/runtime style desktop tools.',
  },
  {
    value: 'full',
    label: 'Full MCP stack',
    context: 'Largest context use',
    description: 'Uses the same full desktop/tool/MCP stack as cloud models, including custom MCP servers.',
    useWhen: 'Use this only for larger local models with enough context and strong tool-calling behavior.',
  },
];

const normalizeOllamaToolModeForUi = (value: unknown): OllamaToolMode => {
  switch (value) {
    case 'basic':
    case 'internet':
      return 'internet';
    case 'workspace-read':
    case 'workspace-edit':
    case 'desktop':
    case 'full':
      return value;
    default:
      return 'off';
  }
};

const mergeOllamaProviderIntoCatalog = (
  providers: ProviderConfig[],
  baseUrl: string,
  models: Array<{ id: string; displayName: string; size: number }>
): ProviderConfig[] => {
  if (models.length === 0) return providers;
  const ollamaProvider: ProviderConfig = {
    id: 'ollama',
    name: 'Ollama',
    requiresApiKey: false,
    baseUrl,
    models: models.map((model) => ({
      id: model.id,
      displayName: model.displayName || model.id,
      provider: 'ollama',
      fullId: model.id.startsWith('ollama/') ? model.id : `ollama/${model.id}`,
      contextWindow: 8192,
      maxOutputTokens: 2048,
    })),
  };
  const withoutOllama = providers.filter((provider) => provider.id !== 'ollama');
  const insertAfterDefaults = withoutOllama.findIndex((provider) => !DEFAULT_PROVIDERS.some((entry) => entry.id === provider.id));
  if (insertAfterDefaults < 0) {
    return [...withoutOllama, ollamaProvider];
  }
  return [
    ...withoutOllama.slice(0, insertAfterDefaults),
    ollamaProvider,
    ...withoutOllama.slice(insertAfterDefaults),
  ];
};

type ListedToolDecision = 'default' | PermissionPolicyAction;

const GLOBAL_EXECUTOR_BUILTIN_RULES: Array<{
  name: string;
  label: string;
  description: string;
}> = [
  {
    name: 'bash',
    label: 'bash',
    description: 'Shell command execution inside the OpenCode runtime.',
  },
  {
    name: 'webfetch',
    label: 'webfetch',
    description: 'Direct HTTP fetches issued by the runtime.',
  },
  {
    name: 'edit',
    label: 'edit',
    description: 'Built-in file editing inside the runtime.',
  },
  {
    name: 'websearch',
    label: 'websearch',
    description: 'Web search initiated by the runtime.',
  },
  {
    name: 'codesearch',
    label: 'codesearch',
    description: 'Codebase search initiated by the runtime.',
  },
  {
    name: 'skill',
    label: 'skill',
    description: 'Built-in skill execution inside the runtime.',
  },
  {
    name: 'lsp',
    label: 'lsp',
    description: 'Language-server features used by the runtime.',
  },
  {
    name: 'todoread',
    label: 'todoread',
    description: 'Read access to the runtime todo list.',
  },
  {
    name: 'todowrite',
    label: 'todowrite',
    description: 'Write access to the runtime todo list.',
  },
];

const AGENT_EXECUTOR_OVERRIDE_RULES = GLOBAL_EXECUTOR_BUILTIN_RULES.filter((rule) =>
  ['bash', 'webfetch', 'edit'].includes(rule.name)
);

const RUNTIME_DEFAULT_DENY_EXECUTOR_BUILTINS = new Set([
  'bash',
  'webfetch',
  'websearch',
  'codesearch',
  'skill',
  'lsp',
  'todoread',
  'todowrite',
]);

function isRendererHardReadOnlyPolicy(
  allowWorkspaceWritesWithoutPrompt: boolean,
  allowTaskScopedAllowAll: boolean,
  defaultDecision: PermissionPolicyAction
): boolean {
  return (
    allowWorkspaceWritesWithoutPrompt === false
    && allowTaskScopedAllowAll === false
    && defaultDecision === 'deny'
  );
}

function getListedToolDecisionFromSets(
  toolName: string,
  allowed: Set<string>,
  blocked: Set<string>
): ListedToolDecision {
  if (blocked.has(toolName)) return 'deny';
  if (allowed.has(toolName)) return 'allow';
  return 'default';
}

function setListedToolDecision(
  toolName: string,
  decision: ListedToolDecision,
  allowedToolNamesText: string,
  blockedToolNamesText: string
): { allowed: string; blocked: string } {
  const allowed = new Set(parseAllowlist(allowedToolNamesText));
  const blocked = new Set(parseAllowlist(blockedToolNamesText));

  allowed.delete(toolName);
  blocked.delete(toolName);

  if (decision === 'allow') {
    allowed.add(toolName);
  } else if (decision === 'deny') {
    blocked.add(toolName);
  }

  return {
    allowed: formatAllowlist(Array.from(allowed)),
    blocked: formatAllowlist(Array.from(blocked)),
  };
}

function createPermissionPolicySnapshot(input: {
  allowWorkspaceWritesWithoutPrompt: boolean;
  allowTaskScopedAllowAll: boolean;
  fileDefaultDecision: PermissionPolicyAction;
  runtimeDefaultToolDecision: PermissionPolicyAction;
  runtimeDefaultQuestionDecision: PermissionPolicyAction;
  allowedToolNamesText: string;
  blockedToolNamesText: string;
  auditMaxEntries: string;
}): string {
  const parsedAuditMaxEntries = Number.parseInt(input.auditMaxEntries, 10);
  return JSON.stringify({
    file: {
      allowWorkspaceWritesWithoutPrompt: input.allowWorkspaceWritesWithoutPrompt,
      allowTaskScopedAllowAll: input.allowTaskScopedAllowAll,
      defaultDecision: input.fileDefaultDecision,
    },
    runtime: {
      defaultToolDecision: input.runtimeDefaultToolDecision,
      defaultQuestionDecision: input.runtimeDefaultQuestionDecision,
      allowedToolNames: parseAllowlist(input.allowedToolNamesText).sort(),
      blockedToolNames: parseAllowlist(input.blockedToolNamesText).sort(),
    },
    audit: {
      maxEntries: Number.isFinite(parsedAuditMaxEntries) ? parsedAuditMaxEntries : 0,
    },
  });
}

function createAgentPermissionProfileSnapshot(input: {
  enabled: boolean;
  fileAllowWorkspaceWritesWithoutPrompt: boolean;
  fileAllowTaskScopedAllowAll: boolean;
  fileDefaultDecision: PermissionPolicyAction;
  runtimeDefaultToolDecision: PermissionPolicyAction;
  runtimeDefaultQuestionDecision: PermissionPolicyAction;
  allowedToolNamesText: string;
  blockedToolNamesText: string;
}): string {
  return JSON.stringify(
    input.enabled
      ? {
          enabled: true,
          file: {
            allowWorkspaceWritesWithoutPrompt: input.fileAllowWorkspaceWritesWithoutPrompt,
            allowTaskScopedAllowAll: input.fileAllowTaskScopedAllowAll,
            defaultDecision: input.fileDefaultDecision,
          },
          runtime: {
            defaultToolDecision: input.runtimeDefaultToolDecision,
            defaultQuestionDecision: input.runtimeDefaultQuestionDecision,
            allowedToolNames: parseAllowlist(input.allowedToolNamesText).sort(),
            blockedToolNames: parseAllowlist(input.blockedToolNamesText).sort(),
          },
        }
      : {
          enabled: false,
        }
  );
}

function createSkillAssistantModelSnapshot(input: {
  enabled: boolean;
  provider: ProviderType;
  modelId: string;
  baseUrl: string;
}): string {
  if (!input.enabled) {
    return JSON.stringify({ enabled: false, model: null });
  }
  let modelId = input.modelId.trim();
  if (input.provider === 'ollama' && modelId && !modelId.startsWith('ollama/')) {
    modelId = `ollama/${modelId}`;
  }
  return JSON.stringify({
    enabled: true,
    model: {
      provider: input.provider,
      model: modelId,
      baseUrl: input.baseUrl.trim() || undefined,
    },
  });
}

function createModelLimitsSnapshot(
  overrides: Record<string, { contextWindowTokens?: number }>,
  edits: Record<string, string> = {}
): string {
  const snapshot: Record<string, number | string> = {};
  const modelIds = Array.from(new Set([...Object.keys(overrides), ...Object.keys(edits)])).sort();

  for (const modelId of modelIds) {
    if (Object.prototype.hasOwnProperty.call(edits, modelId)) {
      const raw = (edits[modelId] ?? '').trim();
      if (!raw) {
        continue;
      }
      const parsed = Number(raw);
      snapshot[modelId] = Number.isFinite(parsed) ? parsed : `invalid:${raw}`;
      continue;
    }

    const override = overrides[modelId]?.contextWindowTokens;
    if (typeof override === 'number' && Number.isFinite(override)) {
      snapshot[modelId] = override;
    }
  }

  return JSON.stringify(snapshot);
}

const ModelContextLimitRow = memo(function ModelContextLimitRow(props: {
  fullId: string;
  displayName: string;
  defaultLimit: number;
  effective: number;
  overridden: boolean;
  saving: boolean;
  initialValue: string;
  registerInput: (fullId: string, element: HTMLInputElement | null) => void;
  onCommitDraft: (fullId: string, value: string) => void;
  onSave: (fullId: string, value: string) => void;
  onReset: (fullId: string) => void;
}) {
  const {
    fullId,
    displayName,
    defaultLimit,
    effective,
    overridden,
    saving,
    initialValue,
    registerInput,
    onCommitDraft,
    onSave,
    onReset,
  } = props;
  const [draft, setDraft] = useState(initialValue);

  useEffect(() => {
    setDraft(initialValue);
  }, [fullId, initialValue]);

  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between rounded-md border border-border/60 p-3">
      <div className="min-w-0">
        <div className="text-sm font-medium text-foreground">{displayName}</div>
        <div className="mt-1 text-xs text-muted-foreground">
          Default: <code className="rounded bg-muted px-1 py-0.5">{defaultLimit.toLocaleString()}</code>
          {' '}• Effective: <code className="rounded bg-muted px-1 py-0.5">{effective.toLocaleString()}</code>
          {overridden ? ' • Overridden' : ''}
        </div>
      </div>
      <div className="flex items-center gap-2 shrink-0">
        <input
          inputMode="numeric"
          ref={(element) => registerInput(fullId, element)}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => onCommitDraft(fullId, draft)}
          placeholder="Override (tokens)"
          className="w-40 rounded-md border border-input bg-background px-3 py-2 text-sm"
        />
        <Button
          size="sm"
          variant="outline"
          disabled={saving}
          onClick={() => onSave(fullId, draft)}
        >
          {saving ? 'Saving…' : 'Save'}
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={saving}
          onClick={() => onReset(fullId)}
        >
          Reset
        </Button>
      </div>
    </div>
  );
});

function compareSemverLike(left: string, right: string): number {
  const parse = (value: string): number[] => value
    .split(/[.+-]/)
    .slice(0, 3)
    .map((part) => Number.parseInt(part, 10))
    .map((part) => (Number.isFinite(part) ? part : 0));
  const a = parse(left);
  const b = parse(right);
  for (let index = 0; index < 3; index += 1) {
    const delta = (a[index] || 0) - (b[index] || 0);
    if (delta !== 0) return delta;
  }
  return 0;
}

type PluginPreviewDialogState = null | {
  title: string;
  subtitle?: string;
  body: string;
};

function getExecutorDecisionBadgeClass(decision: ListedToolDecision): string {
  switch (decision) {
    case 'allow':
      return 'bg-success/10 text-success';
    case 'deny':
      return 'bg-destructive/10 text-destructive';
    default:
      return 'bg-muted text-muted-foreground';
  }
}

function json5ishToJson(text: string): string {
  let s = text.trim();
  s = s.replace(/\/\*[\s\S]*?\*\//g, '');
  s = s.replace(/(^|[^:])\/\/.*$/gm, '$1');
  s = s.replace(/,\s*([}\]])/g, '$1');

  let out = '';
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i];
    if (ch !== '\'') {
      out += ch;
      continue;
    }
    let j = i + 1;
    let str = '';
    while (j < s.length) {
      const c = s[j];
      if (c === '\\' && j + 1 < s.length) {
        const next = s[j + 1];
        str += next;
        j += 2;
        continue;
      }
      if (c === '\'') break;
      str += c;
      j += 1;
    }
    out += `"${str.replace(/"/g, '\\"')}"`;
    i = j;
  }
  s = out;
  s = s.replace(/([,{]\s*)([A-Za-z_$][A-Za-z0-9_$-]*)(\s*:)/g, '$1"$2"$3');
  return s;
}

function parseJson5ishObject(raw: string): Record<string, unknown> {
  const trimmed = raw.trim();
  if (!trimmed) return {};

  const parseOnce = (value: string): unknown => JSON.parse(value);
  let parsed: unknown;
  try {
    parsed = parseOnce(trimmed);
  } catch {
    try {
      parsed = parseOnce(json5ishToJson(trimmed));
    } catch {
      throw new Error('Config must be a valid JSON object.');
    }
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Config must be a JSON object.');
  }
  return parsed as Record<string, unknown>;
}

function parseLocalConfigPath(pathStr: string): string[] {
  return String(pathStr || '')
    .split('.')
    .map((part) => part.trim())
    .filter(Boolean);
}

function getLocalConfigPathValue(obj: unknown, pathStr: string): unknown {
  const parts = parseLocalConfigPath(pathStr);
  if (parts.length === 0) return undefined;
  let cur: unknown = obj;
  for (const part of parts) {
    if (!cur || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

function setLocalConfigPathValue(obj: Record<string, unknown>, pathStr: string, value: unknown): void {
  const parts = parseLocalConfigPath(pathStr);
  if (parts.length === 0) return;
  let cur: Record<string, unknown> = obj;
  for (let i = 0; i < parts.length - 1; i += 1) {
    const key = parts[i];
    const next = cur[key];
    if (!next || typeof next !== 'object' || Array.isArray(next)) {
      const branch: Record<string, unknown> = {};
      cur[key] = branch;
      cur = branch;
      continue;
    }
    cur = next as Record<string, unknown>;
  }
  cur[parts[parts.length - 1]] = value;
}

function requiredConfigPlaceholder(pathStr: string): unknown {
  const lower = String(pathStr || '').toLowerCase();
  if (lower.endsWith('.nodes') || lower.endsWith('.ids') || lower.endsWith('.list')) return [];
  if (lower.endsWith('.enabled') || lower.endsWith('.allow') || lower.endsWith('.required')) return true;
  return '';
}

function renderMessagingConnectorIcon(connectorId: string): ReactNode {
  const iconClass = 'h-4 w-4 shrink-0';
  switch (connectorId) {
    case 'discord':
      return <SiDiscord className={`${iconClass} text-[#5865F2]`} aria-hidden="true" />;
    case 'telegram':
      return <SiTelegram className={`${iconClass} text-[#26A5E4]`} aria-hidden="true" />;
    case 'slack':
      return <BsSlack className={`${iconClass} text-[#4A154B] dark:text-fuchsia-400`} aria-hidden="true" />;
    case 'matrix':
      return <SiMatrix className={iconClass} aria-hidden="true" />;
    case 'mattermost':
      return <SiMattermost className={`${iconClass} text-[#0058CC]`} aria-hidden="true" />;
    case 'googlechat':
      return <SiGooglechat className={`${iconClass} text-[#34A853]`} aria-hidden="true" />;
    case 'signal':
      return <SiSignal className={`${iconClass} text-[#3A76F0]`} aria-hidden="true" />;
    case 'whatsapp':
      return <SiWhatsapp className={`${iconClass} text-[#25D366]`} aria-hidden="true" />;
    case 'line':
      return <SiLine className={`${iconClass} text-[#06C755]`} aria-hidden="true" />;
    case 'imessage':
      return <SiImessage className={`${iconClass} text-[#0A84FF]`} aria-hidden="true" />;
    case 'nextcloud-talk':
      return <SiNextcloud className={`${iconClass} text-[#0082C9]`} aria-hidden="true" />;
    case 'zalo':
    case 'zalouser':
      return <SiZalo className={`${iconClass} text-[#0068FF]`} aria-hidden="true" />;
    case 'bluebubbles':
      return <MessageCircle className={`${iconClass} text-[#3C7CFF]`} aria-hidden="true" />;
    case 'msteams':
      return <MessagesSquare className={`${iconClass} text-[#5B5FC7]`} aria-hidden="true" />;
    case 'nostr':
      return <Radio className={`${iconClass} text-[#8B5CF6]`} aria-hidden="true" />;
    case 'tlon':
      return <Orbit className={`${iconClass} text-[#0EA5E9]`} aria-hidden="true" />;
    default:
      return <MessageCircle className={iconClass} aria-hidden="true" />;
  }
}

function renderAppConnectorIcon(connectorId: string): ReactNode {
  const iconClass = 'h-4 w-4 shrink-0';
  switch (connectorId) {
    case 'notion':
      return <SiNotion className={iconClass} aria-hidden="true" />;
    case 'trello':
      return <SiTrello className={`${iconClass} text-[#026AA7]`} aria-hidden="true" />;
    case 'obsidian':
      return <SiObsidian className={`${iconClass} text-[#7C3AED]`} aria-hidden="true" />;
    case 'github':
      return <SiGithub className={iconClass} aria-hidden="true" />;
    case 'slack':
      return <BsSlack className={`${iconClass} text-[#4A154B] dark:text-fuchsia-400`} aria-hidden="true" />;
    case 'dropbox':
      return <SiDropbox className={`${iconClass} text-[#0061FF]`} aria-hidden="true" />;
    case 'canva':
      return <Palette className={`${iconClass} text-[#00C4CC]`} aria-hidden="true" />;
    case 'onedrive':
      return <Cloud className={`${iconClass} text-[#0078D4]`} aria-hidden="true" />;
    case 'supabase':
      return <SiSupabase className={`${iconClass} text-[#3ECF8E]`} aria-hidden="true" />;
    case 'google-slides':
      return <SiGoogleslides className={`${iconClass} text-[#FBBC05]`} aria-hidden="true" />;
    case 'google-tasks':
      return <SiGoogletasks className={`${iconClass} text-[#FF7043]`} aria-hidden="true" />;
    case 'google-sheets':
      return <SiGooglesheets className={`${iconClass} text-[#34A853]`} aria-hidden="true" />;
    case 'google-docs':
      return <SiGoogledocs className={`${iconClass} text-[#4285F4]`} aria-hidden="true" />;
    case 'google-drive':
      return <SiGoogledrive className={`${iconClass} text-[#34A853]`} aria-hidden="true" />;
    case 'google-photos':
      return <SiGooglephotos className={`${iconClass} text-[#EA4335]`} aria-hidden="true" />;
    case 'google-maps':
      return <SiGooglemaps className={`${iconClass} text-[#34A853]`} aria-hidden="true" />;
    case 'youtube':
      return <SiYoutube className={`${iconClass} text-[#FF0000]`} aria-hidden="true" />;
    case 'figma':
      return <SiFigma className={iconClass} aria-hidden="true" />;
    case 'miro':
      return <SiMiro className={`${iconClass} text-[#FFD02F]`} aria-hidden="true" />;
    case 'gmail':
      return <SiGmail className={`${iconClass} text-[#EA4335]`} aria-hidden="true" />;
    case 'email-triggers':
      return <Mail className={`${iconClass} text-[#EA4335]`} aria-hidden="true" />;
    case 'google-calendar':
      return <SiGooglecalendar className={`${iconClass} text-[#4285F4]`} aria-hidden="true" />;
    case 'microsoft-outlook':
      return <Mail className={`${iconClass} text-[#0078D4]`} aria-hidden="true" />;
    default:
      return <MessageCircle className={iconClass} aria-hidden="true" />;
  }
}

function ChatRecallSelect({ value, onChange }: { value: AgentChatRecallMode; onChange: (mode: AgentChatRecallMode) => void }) {
  return (
    <label className="grid gap-1 text-xs text-muted-foreground">
      Recall from earlier chats
      <select value={value} onChange={(event) => onChange(event.target.value as AgentChatRecallMode)}
        className="rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground">
        <option value="full">All recent conversation notes (default)</option>
        <option value="focused">Matching conversation notes</option>
      </select>
      <span>Matching notes uses up to two recent conversations related to your message. Both options keep saved preferences and the current chat history.</span>
    </label>
  );
}

function createAgentModelUpdate(agent: AgentProfile, selectedModel: SelectedModel | null): AgentConfig {
  return {
    id: agent.id,
    name: agent.name,
    roleName: agent.roleName,
    description: agent.description,
    avatar: agent.avatar,
    avatarColor: agent.avatarColor,
    avatarImageDataUrl: agent.avatarImageDataUrl,
    workspaceRoot: agent.workspaceRoot,
    systemPromptAppend: agent.systemPromptAppend,
    selectedModel,
  };
}

function createAgentDeferredToolDiscoveryUpdate(agent: AgentProfile, enabled: boolean): AgentConfig {
  return {
    id: agent.id,
    name: agent.name,
    roleName: agent.roleName,
    description: agent.description,
    avatar: agent.avatar,
    avatarColor: agent.avatarColor,
    avatarImageDataUrl: agent.avatarImageDataUrl,
    workspaceRoot: agent.workspaceRoot,
    systemPromptAppend: agent.systemPromptAppend,
    selectedModel: agent.selectedModel ?? null,
    deferredToolDiscoveryEnabled: enabled,
  };
}

function isOllamaSelectedModel(model: SelectedModel | null | undefined): boolean {
  if (!model) return false;
  const provider = typeof model.provider === 'string' ? model.provider.trim().toLowerCase() : '';
  const modelId = typeof model.model === 'string' ? model.model.trim().toLowerCase() : '';
  return provider === 'ollama' || modelId.startsWith('ollama/');
}

function stripOllamaModelPrefix(modelId: string): string {
  const trimmed = modelId.trim();
  return trimmed.toLowerCase().startsWith('ollama/') ? trimmed.slice('ollama/'.length) : trimmed;
}

const UsageEstimateSettingsPanel = lazy(() => import('./UsageEstimateSettingsPanel'));
const MessagingConnectorSettingsPanel = lazy(() => import('./MessagingConnectorSettingsPanel'));
const AppConnectorSettingsPanel = lazy(() => import('./AppConnectorSettingsPanel'));
const PromptLibrarySettingsPanel = lazy(() => import('./PromptLibrarySettingsPanel'));

function SettingsSectionContent({ active, heading, load, children }: {
  active: boolean;
  heading: string;
  load: (heading: string) => void;
  children: ReactNode;
}) {
  const [visited, setVisited] = useState(active);
  useEffect(() => {
    if (active) {
      setVisited(true);
      load(heading);
    }
  }, [active, heading, load]);
  // Keep visited forms mounted so switching categories preserves edits.
  return active || visited ? (
    <SettingsSectionActive.Provider value={active}>
      <div className="px-4 py-4">{children}</div>
    </SettingsSectionActive.Provider>
  ) : null;
}

function SettingsPanel({ render }: { render: () => ReactNode }) {
  return <Suspense fallback={<p role="status">Loading settings…</p>}>{render()}</Suspense>;
}

export default function SettingsDialog({ open, onOpenChange, onApiKeySaved, initialSectionQuery = '' }: SettingsDialogProps) {
  const {
    agents,
    activeAgentId,
    defaultAgentId,
    loadAgents,
    setActiveAgent,
    setDefaultAgent,
    upsertAgent,
    deleteAgent,
  } = useAgentStore();
  const activeAgent = agents.find((agent) => agent.id === activeAgentId);
  const [keyEditorOpen, setKeyEditorOpen] = useState(false);
  const customPanel = useRef<HTMLDetailsElement>(null);
  const openCustomPanel = () => {
    if (!customPanel.current) return;
    customPanel.current.open = true;
    requestAnimationFrame(() => {
      customPanel.current?.scrollIntoView?.({ block: 'start' });
      const field = customProviderIdInputRef.current;
      (field?.disabled ? customProviderNameInputRef.current : field)?.focus({ preventScroll: true });
    });
  };
  const [provider, setProvider] = useState('anthropic');
  const [modelProviders, setModelProviders] = useState<ProviderConfig[]>(DEFAULT_PROVIDERS);
  const [customModelProviders, setCustomModelProviders] = useState<ProviderConfig[]>([]);
  const [builtinProviderModelOverrides, setBuiltinProviderModelOverrides] = useState<Record<string, ModelConfig[]>>({});
  const [builtinModelProviderId, setBuiltinModelProviderId] = useState('google');
  const [builtinModelId, setBuiltinModelId] = useState('');
  const [builtinModelName, setBuiltinModelName] = useState('');
  const [builtinModelContextWindow, setBuiltinModelContextWindow] = useState('128000');
  const [builtinModelMaxOutputTokens, setBuiltinModelMaxOutputTokens] = useState('4096');
  const [builtinModelSupportsVision, setBuiltinModelSupportsVision] = useState(true);
  const [builtinModelSaving, setBuiltinModelSaving] = useState(false);
  const [builtinModelError, setBuiltinModelError] = useState<string | null>(null);
  const [builtinModelStatus, setBuiltinModelStatus] = useState<string | null>(null);
  const [editingBuiltinModelKey, setEditingBuiltinModelKey] = useState<string | null>(null);
  const [deletingBuiltinModelKey, setDeletingBuiltinModelKey] = useState<string | null>(null);
  const [customProviderId, setCustomProviderId] = useState('');
  const [customProviderName, setCustomProviderName] = useState('');
  const [customProviderBaseUrl, setCustomProviderBaseUrl] = useState('');
  const [customProviderRequiresApiKey, setCustomProviderRequiresApiKey] = useState(true);
  const [customProviderModelsText, setCustomProviderModelsText] = useState('');
  const [customProviderSaving, setCustomProviderSaving] = useState(false);
  const [customProviderError, setCustomProviderError] = useState<string | null>(null);
  const [customProviderStatus, setCustomProviderStatus] = useState<string | null>(null);
  const [editingCustomProviderId, setEditingCustomProviderId] = useState<string | null>(null);
  const [deletingCustomProviderId, setDeletingCustomProviderId] = useState<string | null>(null);
  const apiKeyInputRef = useRef<HTMLInputElement | null>(null);
  const customProviderIdInputRef = useRef<HTMLInputElement | null>(null);
  const customProviderNameInputRef = useRef<HTMLInputElement | null>(null);
  const customProviderBaseUrlInputRef = useRef<HTMLInputElement | null>(null);
  const customProviderModelsTextRef = useRef<HTMLTextAreaElement | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [savedKeys, setSavedKeys] = useState<ApiKeyConfig[]>([]);
  const [loadingKeys, setLoadingKeys] = useState(true);
  const [apiKeyStatus, setApiKeyStatus] = useState<Record<string, { exists: boolean; prefix?: string }> | null>(null);
  const [debugMode, setDebugMode] = useState(false);
  const [loadingDebug, setLoadingDebug] = useState(true);
  const [searchAuditOpen, setSearchAuditOpen] = useState(false);
  const [appVersion, setAppVersion] = useState('');
  const [appPlatform, setAppPlatform] = useState('');
  const [selectedModel, setSelectedModel] = useState<SelectedModel | null>(null);
  const [agentSpeedMode, setAgentSpeedMode] = useState<'fast' | 'balanced' | 'deep'>('fast');
  const [agentSpeedModeSaving, setAgentSpeedModeSaving] = useState(false);
  const [buildDiffEnforcementMode, setBuildDiffEnforcementMode] = useState<BuildDiffEnforcementMode>('preview-only');
  const [buildDiffEnforcementSaving, setBuildDiffEnforcementSaving] = useState(false);
  const [executionProfiles, setExecutionProfiles] = useState<ExecutionProfile[]>([]);
  const [executionProfilesDefaultId, setExecutionProfilesDefaultId] = useState('local-windows');
  const [executionProfilesLoading, setExecutionProfilesLoading] = useState(false);
  const [executionProfilesSaving, setExecutionProfilesSaving] = useState(false);
  const [executionProfilesError, setExecutionProfilesError] = useState<string | null>(null);
  const [executionProfilesStatus, setExecutionProfilesStatus] = useState<string | null>(null);
  const [executionProfileFormId, setExecutionProfileFormId] = useState<string | null>(null);
  const [executionProfileName, setExecutionProfileName] = useState('');
  const [executionProfileKind, setExecutionProfileKind] = useState<ExecutionProfileKind>('ssh');
  const [executionProfileShell, setExecutionProfileShell] = useState<'powershell' | 'cmd'>('powershell');
  const [executionProfileWorkspaceRoot, setExecutionProfileWorkspaceRoot] = useState('');
  const [executionProfileHost, setExecutionProfileHost] = useState('');
  const [executionProfilePort, setExecutionProfilePort] = useState('22');
  const [executionProfileUsername, setExecutionProfileUsername] = useState('');
  const [executionProfileDockerImage, setExecutionProfileDockerImage] = useState('');
  const [executionProfileDockerContext, setExecutionProfileDockerContext] = useState('');
  const [executionProfileContainerName, setExecutionProfileContainerName] = useState('');
  const [executionProfileWorkingDir, setExecutionProfileWorkingDir] = useState('');
  const [executionProfileProviderLabel, setExecutionProfileProviderLabel] = useState('');
  const [executionProfileWorkerUrl, setExecutionProfileWorkerUrl] = useState('');
  const [executionProfileRegion, setExecutionProfileRegion] = useState('');
  const [loadingModel, setLoadingModel] = useState(true);
  const [modelStatusMessage, setModelStatusMessage] = useState<string | null>(null);
  const [modelLimitOverrides, setModelLimitOverrides] = useState<Record<string, { contextWindowTokens?: number }>>({});
  const [modelLimitsLoading, setModelLimitsLoading] = useState(false);
  const [modelLimitsError, setModelLimitsError] = useState<string | null>(null);
  const [modelLimitsStatus, setModelLimitsStatus] = useState<string | null>(null);
  const [modelLimitsOpen, setModelLimitsOpen] = useState(false);
  const [modelLimitsEdits, setModelLimitsEdits] = useState<Record<string, string>>({});
  const [modelLimitsSaving, setModelLimitsSaving] = useState<Record<string, boolean>>({});
  const modelLimitsEditInputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const [savedModelLimitsSnapshot, setSavedModelLimitsSnapshot] = useState(() => createModelLimitsSnapshot({}));
  const [activeTab, setActiveTab] = useState<'cloud' | 'local'>('cloud');
  const [ollamaUrl, setOllamaUrl] = useState('http://localhost:11434');
  const [ollamaModels, setOllamaModels] = useState<Array<{ id: string; displayName: string; size: number }>>([]);
  const [ollamaConnected, setOllamaConnected] = useState(false);
  const [ollamaError, setOllamaError] = useState<string | null>(null);
  const [testingOllama, setTestingOllama] = useState(false);
  const [selectedOllamaModel, setSelectedOllamaModel] = useState<string>('');
  const [ollamaToolMode, setOllamaToolMode] = useState<OllamaToolMode>('off');
  const [savingOllama, setSavingOllama] = useState(false);
  const [keyToDelete, setKeyToDelete] = useState<string | null>(null);
  const [skillsStatus, setSkillsStatus] = useState<SkillStatus[]>([]);
  const [loadingSkills, setLoadingSkills] = useState(true);
  const [skillsError, setSkillsError] = useState<string | null>(null);
  const [pluginRegistryState, setPluginRegistryState] = useState<PluginRegistryState | null>(null);
  const [pluginDiagnostics, setPluginDiagnostics] = useState<PluginDiagnosticsRecord[]>([]);
  const [pluginDiagnosticsHistory, setPluginDiagnosticsHistory] = useState<PluginDiagnosticsHistoryEntry[]>([]);
  const [pluginsLoading, setPluginsLoading] = useState(false);
  const [pluginsError, setPluginsError] = useState<string | null>(null);
  const [pluginsStatus, setPluginsStatus] = useState<string | null>(null);
  const [pluginToggleSaving, setPluginToggleSaving] = useState<Record<string, boolean>>({});
  const [installingPlugin, setInstallingPlugin] = useState(false);
  const [pluginPendingUninstall, setPluginPendingUninstall] = useState<PluginRecord | null>(null);
  const [uninstallingPluginId, setUninstallingPluginId] = useState<string | null>(null);
  const [pluginPreviewDialog, setPluginPreviewDialog] = useState<PluginPreviewDialogState>(null);

  const [userSkillsReport, setUserSkillsReport] = useState<UserSkillsReport | null>(null);
  const [loadingUserSkills, setLoadingUserSkills] = useState(true);
  const [userSkillsError, setUserSkillsError] = useState<string | null>(null);
  const [userSkillsDepsReport, setUserSkillsDepsReport] = useState<UserSkillDependencyStatusReport | null>(null);
  const [loadingUserSkillsDeps, setLoadingUserSkillsDeps] = useState(true);
  const [userSkillsDepsError, setUserSkillsDepsError] = useState<string | null>(null);
  const [installingUserSkillDep, setInstallingUserSkillDep] = useState<{ skillId: string; installId: string } | null>(null);
  const [skillCuratorHistory, setSkillCuratorHistory] = useState<UserSkillCuratorRunRecord[]>([]);
  const [loadingSkillCuratorHistory, setLoadingSkillCuratorHistory] = useState(false);
  const [skillCuratorError, setSkillCuratorError] = useState<string | null>(null);
  const [runningSkillCurator, setRunningSkillCurator] = useState(false);
  const [rollingBackUserSkill, setRollingBackUserSkill] = useState<string | null>(null);
  const [configuringUserSkill, setConfiguringUserSkill] = useState<UserSkillDependencyStatusEntry | null>(null);
  const [configuringUserSkillJson, setConfiguringUserSkillJson] = useState('');
  const configuringUserSkillJsonRef = useRef<HTMLTextAreaElement | null>(null);
  const [configuringUserSkillError, setConfiguringUserSkillError] = useState<string | null>(null);
  const [savingUserSkillConfig, setSavingUserSkillConfig] = useState(false);
  const [skillAssistantOpen, setSkillAssistantOpen] = useState(false);
  const [skillAssistantMode, setSkillAssistantMode] = useState<'general' | 'configure' | 'edit'>('general');
  const [skillAssistantTargetValue, setSkillAssistantTargetValue] = useState('');
  const [skillAssistantQuestion, setSkillAssistantQuestion] = useState('');
  const [skillAssistantDraftContent, setSkillAssistantDraftContent] = useState('');
  const [skillAssistantFormVersion, setSkillAssistantFormVersion] = useState(0);
  const [skillAssistantAnswer, setSkillAssistantAnswer] = useState('');
  const [skillAssistantError, setSkillAssistantError] = useState<string | null>(null);
  const [skillAssistantLoading, setSkillAssistantLoading] = useState(false);
  const [skillAssistantModelOverrideEnabled, setSkillAssistantModelOverrideEnabled] = useState(false);
  const [skillAssistantModelProvider, setSkillAssistantModelProvider] = useState<ProviderType>('anthropic');
  const [skillAssistantModelId, setSkillAssistantModelId] = useState(AGENT_FALLBACK_MODEL.model);
  const [skillAssistantModelBaseUrl, setSkillAssistantModelBaseUrl] = useState('');
  const skillAssistantModelIdInputRef = useRef<HTMLInputElement | null>(null);
  const skillAssistantModelBaseUrlInputRef = useRef<HTMLInputElement | null>(null);
  const [skillAssistantModelSaving, setSkillAssistantModelSaving] = useState(false);
  const [skillAssistantModelError, setSkillAssistantModelError] = useState<string | null>(null);
  const [skillAssistantModelStatus, setSkillAssistantModelStatus] = useState<string | null>(null);
  const [savedSkillAssistantModelSnapshot, setSavedSkillAssistantModelSnapshot] = useState(() => createSkillAssistantModelSnapshot({
    enabled: false,
    provider: AGENT_FALLBACK_MODEL.provider as ProviderType,
    modelId: AGENT_FALLBACK_MODEL.model,
    baseUrl: '',
  }));
  const skillAssistantModeInputRef = useRef<HTMLSelectElement | null>(null);
  const skillAssistantTargetInputRef = useRef<HTMLSelectElement | null>(null);
  const skillAssistantQuestionInputRef = useRef<HTMLTextAreaElement | null>(null);
  const [creatingUserSkill, setCreatingUserSkill] = useState(false);
  const [newUserSkillId, setNewUserSkillId] = useState('');
  const [newUserSkillName, setNewUserSkillName] = useState('');
  const [newUserSkillDesc, setNewUserSkillDesc] = useState('');
  const [editingUserSkill, setEditingUserSkill] = useState<UserSkillEntry | null>(null);
  const [editingUserSkillContent, setEditingUserSkillContent] = useState('');
  const newUserSkillIdInputRef = useRef<HTMLInputElement | null>(null);
  const newUserSkillNameInputRef = useRef<HTMLInputElement | null>(null);
  const newUserSkillDescInputRef = useRef<HTMLInputElement | null>(null);
  const editingUserSkillContentRef = useRef<HTMLTextAreaElement | null>(null);
  const [savingUserSkill, setSavingUserSkill] = useState(false);
  const [sharingUserSkill, setSharingUserSkill] = useState<UserSkillEntry | null>(null);
  const [shareUserSkillScope, setShareUserSkillScope] = useState<'private' | 'selected' | 'all'>('private');
  const [shareUserSkillAgentIds, setShareUserSkillAgentIds] = useState<string[]>([]);
  const [savingShareUserSkill, setSavingShareUserSkill] = useState(false);
  const [shareUserSkillError, setShareUserSkillError] = useState<string | null>(null);
  const [importingUserSkillZip, setImportingUserSkillZip] = useState(false);
  const [importZipMode, setImportZipMode] = useState<'github' | 'local'>('github');
  const [importZipUrl, setImportZipUrl] = useState('');
  const [importZipLocalPath, setImportZipLocalPath] = useState<string | null>(null);
  const [importZipInspecting, setImportZipInspecting] = useState(false);
  const [importZipInstalling, setImportZipInstalling] = useState(false);
  const [importZipSession, setImportZipSession] = useState<string | null>(null);
  const [importZipCandidates, setImportZipCandidates] = useState<UserSkillZipCandidate[]>([]);
  const [importZipSelected, setImportZipSelected] = useState<UserSkillZipCandidate | null>(null);
  const [importZipDestId, setImportZipDestId] = useState('');
  const importZipUrlInputRef = useRef<HTMLInputElement | null>(null);
  const importZipDestIdInputRef = useRef<HTMLInputElement | null>(null);
  const [importZipOverwrite, setImportZipOverwrite] = useState(false);
  const [importZipError, setImportZipError] = useState<string | null>(null);
  const [installingSkill, setInstallingSkill] = useState<string | null>(null);
  const [uninstallingSkill, setUninstallingSkill] = useState<string | null>(null);
  const [uninstallConfirmSkillId, setUninstallConfirmSkillId] = useState<string | null>(null);
  const [deleteConfirmUserSkill, setDeleteConfirmUserSkill] = useState<{ skillId: string; name: string; source: 'managed' | 'workspace' | 'bundled' | 'extra' } | null>(null);
  const [deletingUserSkill, setDeletingUserSkill] = useState(false);
  const [installingAll, setInstallingAll] = useState(false);
  const [runInBackground, setRunInBackgroundState] = useState(false);
  const [launchAtLogin, setLaunchAtLoginState] = useState(false);
  const [mobileNodesEnabled, setMobileNodesEnabledState] = useState(true);
  const [mobileNodesMaxLivePreviews, setMobileNodesMaxLivePreviewsState] = useState(3);
  const [mobileNodesDisplayName, setMobileNodesDisplayNameState] = useState('');
  const [webhookBindMode, setWebhookBindModeState] = useState<'localhost' | 'all'>('localhost');
  const [startupSaving, setStartupSaving] = useState(false);
  const [browserProfile, setBrowserProfileState] = useState('default');
  const [browserProfileSaving, setBrowserProfileSaving] = useState(false);
  const browserProfileInputRef = useRef<HTMLInputElement | null>(null);
  const [workspaceRoot, setWorkspaceRootState] = useState<string | null>(null);
  const [workspaceSaving, setWorkspaceSaving] = useState(false);
  const [runtimeHooksPath, setRuntimeHooksPath] = useState('');
  const [runtimeHooksText, setRuntimeHooksText] = useState('{\n  "hooks": []\n}\n');
  const deferredRuntimeHooksText = useDeferredValue(runtimeHooksText);
  const [runtimeHooksHookCount, setRuntimeHooksHookCount] = useState(0);
  const [runtimeHooksLoading, setRuntimeHooksLoading] = useState(false);
  const [runtimeHooksSaving, setRuntimeHooksSaving] = useState(false);
  const [runtimeHooksError, setRuntimeHooksError] = useState<string | null>(null);
  const [runtimeHooksStatus, setRuntimeHooksStatus] = useState<string | null>(null);
  const [runtimeHookDiagnosticsLoading, setRuntimeHookDiagnosticsLoading] = useState(false);
  const [runtimeHookDiagnosticsQuery, setRuntimeHookDiagnosticsQuery] = useState('');
  const deferredRuntimeHookDiagnosticsQuery = useDeferredValue(runtimeHookDiagnosticsQuery);
  const [runtimeHookDiagnosticsFilter, setRuntimeHookDiagnosticsFilter] = useState<'all' | 'blocked' | 'matched'>('all');
  const [runtimeHookDiagnostics, setRuntimeHookDiagnostics] = useState<Array<{
    id: string;
    timestamp: string;
    event: string;
    agentId?: string;
    taskId?: string;
    toolName?: string;
    source?: string;
    matchedHookIds: string[];
    ok: boolean;
    blockReason?: string;
    notes?: string[];
    inputPreview?: string;
    outputPreview?: string;
  }>>([]);
  const [savedRuntimeHooksSnapshot, setSavedRuntimeHooksSnapshot] = useState('{\n  "hooks": []\n}\n');
  const runtimeHooksTextRef = useRef<HTMLTextAreaElement | null>(null);
  const [policyReadFailed, setPolicyReadFailed] = useState(false);
  const [permissionPolicyLoading, setPermissionPolicyLoading] = useState(false);
  const [permissionPolicySaving, setPermissionPolicySaving] = useState(false);
  const [permissionPolicyError, setPermissionPolicyError] = useState<string | null>(null);
  const [permissionPolicyStatus, setPermissionPolicyStatus] = useState<string | null>(null);
  const [permissionPolicyAllowWorkspaceWritesWithoutPrompt, setPermissionPolicyAllowWorkspaceWritesWithoutPrompt] = useState(true);
  const [permissionPolicyAllowTaskScopedAllowAll, setPermissionPolicyAllowTaskScopedAllowAll] = useState(true);
  const [permissionPolicyFileDefaultDecision, setPermissionPolicyFileDefaultDecision] = useState<PermissionPolicyAction>('prompt');
  const [permissionPolicyRuntimeDefaultToolDecision, setPermissionPolicyRuntimeDefaultToolDecision] = useState<PermissionPolicyAction>('prompt');
  const [permissionPolicyRuntimeDefaultQuestionDecision, setPermissionPolicyRuntimeDefaultQuestionDecision] = useState<PermissionPolicyAction>('prompt');
  const [permissionPolicyAllowedToolNames, setPermissionPolicyAllowedToolNames] = useState('');
  const [permissionPolicyBlockedToolNames, setPermissionPolicyBlockedToolNames] = useState('');
  const [permissionPolicyAuditMaxEntries, setPermissionPolicyAuditMaxEntries] = useState('200');
  const [permissionPolicyAuditLoading, setPermissionPolicyAuditLoading] = useState(false);
  const [auditDisplayLimit, setAuditDisplayLimit] = useState(12);
  const [permissionPolicyAuditQuery, setPermissionPolicyAuditQuery] = useState('');
  const [permissionPolicyAuditOriginFilter, setPermissionPolicyAuditOriginFilter] = useState<'all' | PermissionPolicyAuditOrigin>('all');
  const [permissionPolicyAuditDecisionFilter, setPermissionPolicyAuditDecisionFilter] = useState<'all' | PermissionPolicyAction>('all');
  const [permissionPolicyAuditEntries, setPermissionPolicyAuditEntries] = useState<PermissionPolicyAuditEntry[]>([]);
  const [permissionPolicyOpenCodePreviewLoading, setPermissionPolicyOpenCodePreviewLoading] = useState(false);
  const [permissionPolicyOpenCodePreview, setPermissionPolicyOpenCodePreview] = useState<OpenCodePermissionPreview | null>(null);
  const [savedPermissionPolicySnapshot, setSavedPermissionPolicySnapshot] = useState(() => createPermissionPolicySnapshot({
    allowWorkspaceWritesWithoutPrompt: true,
    allowTaskScopedAllowAll: true,
    fileDefaultDecision: 'prompt',
    runtimeDefaultToolDecision: 'prompt',
    runtimeDefaultQuestionDecision: 'prompt',
    allowedToolNamesText: '',
    blockedToolNamesText: '',
    auditMaxEntries: '200',
  }));
  const permissionPolicyAllowedToolNamesRef = useRef<HTMLTextAreaElement | null>(null);
  const permissionPolicyBlockedToolNamesRef = useRef<HTMLTextAreaElement | null>(null);
  const permissionPolicyAuditMaxEntriesRef = useRef<HTMLInputElement | null>(null);
  const deferredPermissionPolicyAuditQuery = useDeferredValue(permissionPolicyAuditQuery);
  const [memoryLongTerm, setMemoryLongTerm] = useState('');
  const [memoryUser, setMemoryUser] = useState('');
  const [memoryDaily, setMemoryDaily] = useState('');
  const [memoryDailyDate, setMemoryDailyDate] = useState('');
  const [memoryDailyFiles, setMemoryDailyFiles] = useState<string[]>([]);
  const [memorySnapshots, setMemorySnapshots] = useState<MemoryEntrySummary[]>([]);
  const [memorySelectedSnapshotFileName, setMemorySelectedSnapshotFileName] = useState('');
  const [memorySnapshotContent, setMemorySnapshotContent] = useState('');
  const [memorySearchQuery, setMemorySearchQuery] = useState('');
  const [memorySearchResults, setMemorySearchResults] = useState<MemorySearchResult[]>([]);
  const [memoryChanges, setMemoryChanges] = useState<MemoryChangeRecord[]>([]);
  const [memoryLoading, setMemoryLoading] = useState(false);
  const [memorySaving, setMemorySaving] = useState(false);
  const [memoryError, setMemoryError] = useState<string | null>(null);
  const [memoryStatus, setMemoryStatus] = useState<string | null>(null);
  const memoryUserRef = useRef<HTMLTextAreaElement | null>(null);
  const memoryLongTermRef = useRef<HTMLTextAreaElement | null>(null);
  const memoryDailyRef = useRef<HTMLTextAreaElement | null>(null);
  const memorySnapshotRef = useRef<HTMLTextAreaElement | null>(null);
  const [agentFormId, setAgentFormId] = useState<string | null>(null);
  const [agentName, setAgentName] = useState('');
  const [agentRoleName, setAgentRoleName] = useState('');
  const [agentDescription, setAgentDescription] = useState('');
  const [agentWorkspaceRoot, setAgentWorkspaceRoot] = useState('');
  const [agentSystemPrompt, setAgentSystemPrompt] = useState('');
  const [agentAvatar, setAgentAvatar] = useState<string | undefined>(undefined);
  const [agentAvatarColor, setAgentAvatarColor] = useState<string | undefined>(undefined);
  const [agentAvatarImageDataUrl, setAgentAvatarImageDataUrl] = useState<string | undefined>(undefined);
  const [agentAvatarFrame, setAgentAvatarFrame] = useState('none');
  const [agentAppearanceAccentColor, setAgentAppearanceAccentColor] = useState('');
  const [agentAnswerStyle, setAgentAnswerStyle] = useState('balanced');
  const [agentChatBackgroundId, setAgentChatBackgroundId] = useState(DEFAULT_CHAT_BACKGROUND_ID);
  const [agentShowAvatarOnAnswers, setAgentShowAvatarOnAnswers] = useState(true);
  const [agentPresenceAnimation, setAgentPresenceAnimation] = useState('none');
  const [agentReactionMode, setAgentReactionMode] = useState<AgentReactionModeOption>('minimal');
  const [agentModelOverrideEnabled, setAgentModelOverrideEnabled] = useState(false);
  const [agentModelProvider, setAgentModelProvider] = useState<ProviderType>('anthropic');
  const [agentModelId, setAgentModelId] = useState(AGENT_FALLBACK_MODEL.model);
  const [agentModelBaseUrl, setAgentModelBaseUrl] = useState('');
  const agentModelIdInputRef = useRef<HTMLInputElement | null>(null);
  const agentModelBaseUrlInputRef = useRef<HTMLInputElement | null>(null);
  const [agentLoopEnabled, setAgentLoopEnabled] = useState(false);
  const [agentLoopMaxIterations, setAgentLoopMaxIterations] = useState(String(AGENT_LOOP_DEFAULT_MAX_ITERATIONS));
  const [agentLoopTimeoutSeconds, setAgentLoopTimeoutSeconds] = useState(String(AGENT_LOOP_DEFAULT_TIMEOUT_SECONDS));
  const [agentHeartbeatEnabled, setAgentHeartbeatEnabled] = useState(false);
  const [agentHeartbeatScheduleMode, setAgentHeartbeatScheduleMode] = useState<'interval' | 'daily'>('interval');
  const [agentHeartbeatIntervalMinutes, setAgentHeartbeatIntervalMinutes] = useState(String(AGENT_HEARTBEAT_DEFAULT_INTERVAL_MINUTES));
  const [agentHeartbeatDailyTime, setAgentHeartbeatDailyTime] = useState(AGENT_HEARTBEAT_DEFAULT_DAILY_TIME);
  const [agentHeartbeatTimeZone, setAgentHeartbeatTimeZone] = useState(AGENT_HEARTBEAT_DEFAULT_TIME_ZONE);
  const [agentHeartbeatWindowEnabled, setAgentHeartbeatWindowEnabled] = useState(false);
  const [agentHeartbeatWindowStartTime, setAgentHeartbeatWindowStartTime] = useState(AGENT_HEARTBEAT_DEFAULT_WINDOW_START_TIME);
  const [agentHeartbeatWindowEndTime, setAgentHeartbeatWindowEndTime] = useState(AGENT_HEARTBEAT_DEFAULT_WINDOW_END_TIME);
  const [agentHeartbeatPrompt, setAgentHeartbeatPrompt] = useState(AGENT_HEARTBEAT_DEFAULT_PROMPT);
  const [agentAlwaysOnEnabled, setAgentAlwaysOnEnabled] = useState(false);
  const [agentWorkboardDispatchEnabled, setAgentWorkboardDispatchEnabled] = useState(false);
  const [agentWorkboardDispatchProjectIds, setAgentWorkboardDispatchProjectIds] = useState<string[]>([]);
  const [agentToolsetIds, setAgentToolsetIds] = useState<ToolsetId[]>(AGENT_BUILDER_DEFAULT_TOOLSET_IDS);
  const [agentDeferredToolDiscoveryEnabled, setAgentDeferredToolDiscoveryEnabled] = useState(false);
  const [agentSkillAutomationMode, setAgentSkillAutomationMode] = useState<'automatic' | 'approval' | 'off'>('automatic');
  const [agentMemoryWriteMode, setAgentMemoryWriteMode] = useState<'automatic' | 'approval' | 'off'>('automatic');
  const [agentChatRecallMode, setAgentChatRecallMode] = useState<AgentChatRecallMode>('full');
  const [agentMemoryNotificationsEnabled, setAgentMemoryNotificationsEnabled] = useState(true);
  const [agentSubagentsEnabled, setAgentSubagentsEnabled] = useState(false);
  const [agentSubagentMaxChildren, setAgentSubagentMaxChildren] = useState('3');
  const [agentSubagentMaxDepth, setAgentSubagentMaxDepth] = useState('1');
  const [agentSubagentAllowedAgentIds, setAgentSubagentAllowedAgentIds] = useState('');
  const [agentSubagentAutoRelayCompletions, setAgentSubagentAutoRelayCompletions] = useState(true);
  const [agentSubagentRunTimeoutSeconds, setAgentSubagentRunTimeoutSeconds] = useState('1200');
  const [agentSubagentDefaultMode, setAgentSubagentDefaultMode] = useState<'run' | 'session'>('run');
  const [childModelMode, setChildModelMode] = useState<'child' | 'parent' | 'fixed'>('child');
  const agentSubagentDefaultModelEnabled = childModelMode === 'fixed';
  const [agentSubagentDefaultModelProvider, setAgentSubagentDefaultModelProvider] = useState<ProviderType>('anthropic');
  const [agentSubagentDefaultModelId, setAgentSubagentDefaultModelId] = useState(AGENT_FALLBACK_MODEL.model);
  const [agentSubagentDefaultModelBaseUrl, setAgentSubagentDefaultModelBaseUrl] = useState('');
  const agentSubagentMaxChildrenInputRef = useRef<HTMLInputElement | null>(null);
  const agentSubagentMaxDepthInputRef = useRef<HTMLInputElement | null>(null);
  const agentSubagentAllowedAgentIdsInputRef = useRef<HTMLInputElement | null>(null);
  const agentSubagentRunTimeoutSecondsInputRef = useRef<HTMLInputElement | null>(null);
  const agentSubagentDefaultModelIdInputRef = useRef<HTMLInputElement | null>(null);
  const agentSubagentDefaultModelBaseUrlInputRef = useRef<HTMLInputElement | null>(null);
  const [agentSubagentInheritWorkingDirectory, setAgentSubagentInheritWorkingDirectory] = useState(true);
  const [agentSubagentInheritAttachedFiles, setAgentSubagentInheritAttachedFiles] = useState(true);
  const [agentSubagentInheritPrivacyMode, setAgentSubagentInheritPrivacyMode] = useState(true);
  const [agentPermissionProfileEnabled, setAgentPermissionProfileEnabled] = useState(false);
  const [agentPermissionFileAllowWorkspaceWritesWithoutPrompt, setAgentPermissionFileAllowWorkspaceWritesWithoutPrompt] = useState(true);
  const [agentPermissionFileAllowTaskScopedAllowAll, setAgentPermissionFileAllowTaskScopedAllowAll] = useState(true);
  const [agentPermissionFileDefaultDecision, setAgentPermissionFileDefaultDecision] = useState<PermissionPolicyAction>('prompt');
  const [agentPermissionRuntimeDefaultToolDecision, setAgentPermissionRuntimeDefaultToolDecision] = useState<PermissionPolicyAction>('prompt');
  const [agentPermissionRuntimeDefaultQuestionDecision, setAgentPermissionRuntimeDefaultQuestionDecision] = useState<PermissionPolicyAction>('prompt');
  const [agentPermissionAllowedToolNames, setAgentPermissionAllowedToolNames] = useState('');
  const [agentPermissionBlockedToolNames, setAgentPermissionBlockedToolNames] = useState('');
  const [savedAgentPermissionProfileSnapshot, setSavedAgentPermissionProfileSnapshot] = useState(() => createAgentPermissionProfileSnapshot({
    enabled: false,
    fileAllowWorkspaceWritesWithoutPrompt: true,
    fileAllowTaskScopedAllowAll: true,
    fileDefaultDecision: 'prompt',
    runtimeDefaultToolDecision: 'prompt',
    runtimeDefaultQuestionDecision: 'prompt',
    allowedToolNamesText: '',
    blockedToolNamesText: '',
  }));
  const agentPermissionAllowedToolNamesRef = useRef<HTMLTextAreaElement | null>(null);
  const agentPermissionBlockedToolNamesRef = useRef<HTMLTextAreaElement | null>(null);
  const [showHeartbeatAutomationModeDialog, setShowHeartbeatAutomationModeDialog] = useState(false);
  const [agentSaving, setAgentSaving] = useState(false);
  const [agentError, setAgentError] = useState<string | null>(null);
  const [agentFormVersion, setAgentFormVersion] = useState(0);
  const [chatToolCompatibilityRunningAgentId, setChatToolCompatibilityRunningAgentId] = useState<string | null>(null);
  const [chatToolCompatibilityResult, setChatToolCompatibilityResult] = useState<ChatToolCompatibilityCheckResult | null>(null);
  const [chatToolCompatibilityError, setChatToolCompatibilityError] = useState<string | null>(null);
  const [agentBuilderExpanded, setAgentBuilderExpanded] = useState(false);
  const [builderPaused, setBuilderPaused] = useState(false);
  const [creatingAgentProfile, setCreatingAgentProfile] = useState(false);
  const [workspaceAgentId, setWorkspaceAgentId] = useState<string | null>(null);
  const [compatibilityAgentId, setCompatibilityAgentId] = useState<string | null>(null);
  const [agentWorkspaceTab, setAgentWorkspaceTab] = useState<AgentTab>('overview');
  const workspaceAgent = agents.find(agent => agent.id === (agentFormId ?? workspaceAgentId))
    ?? agents.find(agent => agent.id === activeAgentId) ?? agents[0];
  const workspaceHeartbeat = !workspaceAgent?.heartbeatEnabled ? 'Disabled'
    : workspaceAgent.heartbeatScheduleMode === 'daily'
      ? `Daily at ${workspaceAgent.heartbeatDailyTime || AGENT_HEARTBEAT_DEFAULT_DAILY_TIME}`
      : `Every ${workspaceAgent.heartbeatIntervalMinutes ?? Math.max(1, Math.round((workspaceAgent.heartbeatIntervalSeconds ?? AGENT_HEARTBEAT_DEFAULT_INTERVAL_MINUTES * 60) / 60))} min`;
  const selectWorkspaceAgent = (id: string) => {
    setWorkspaceAgentId(id);
    setAgentWorkspaceTab('overview');
    setAgentError(null);
    setAgentBuilderStatus(null);
  };
  const [agentBuilderStepIndex, setAgentBuilderStepIndex] = useState(0);
  const [agentBuilderCloneSourceId, setAgentBuilderCloneSourceId] = useState('');
  const [agentBuilderName, setAgentBuilderName] = useState('');
  const [agentBuilderRoleName, setAgentBuilderRoleName] = useState('');
  const [agentBuilderDescription, setAgentBuilderDescription] = useState('');
  const [agentBuilderWorkspaceRoot, setAgentBuilderWorkspaceRoot] = useState('');
  const [agentBuilderSystemPrompt, setAgentBuilderSystemPrompt] = useState('');
  const [agentBuilderModelOverrideEnabled, setAgentBuilderModelOverrideEnabled] = useState(false);
  const [agentBuilderModelProvider, setAgentBuilderModelProvider] = useState<ProviderType>('anthropic');
  const [agentBuilderModelId, setAgentBuilderModelId] = useState(AGENT_FALLBACK_MODEL.model);
  const [agentBuilderModelBaseUrl, setAgentBuilderModelBaseUrl] = useState('');
  const [agentBuilderToolsetIds, setAgentBuilderToolsetIds] = useState<ToolsetId[]>(() => [...AGENT_BUILDER_DEFAULT_TOOLSET_IDS]);
  const [agentBuilderDeferredToolDiscoveryEnabled, setAgentBuilderDeferredToolDiscoveryEnabled] = useState(false);
  const [agentBuilderSkillAutomationMode, setAgentBuilderSkillAutomationMode] = useState<'automatic' | 'approval' | 'off'>('automatic');
  const [agentBuilderMemoryWriteMode, setAgentBuilderMemoryWriteMode] = useState<'automatic' | 'approval' | 'off'>('automatic');
  const [agentBuilderChatRecallMode, setAgentBuilderChatRecallMode] = useState<AgentChatRecallMode>('full');
  const [agentBuilderMemoryNotificationsEnabled, setAgentBuilderMemoryNotificationsEnabled] = useState(true);
  const [agentBuilderLoopEnabled, setAgentBuilderLoopEnabled] = useState(false);
  const [agentBuilderAlwaysOnEnabled, setAgentBuilderAlwaysOnEnabled] = useState(false);
  const [agentBuilderSubagentsEnabled, setAgentBuilderSubagentsEnabled] = useState(false);
  const [builderUseParentModel, setBuilderUseParentModel] = useState(false);
  const [agentBuilderSubagentMaxChildren, setAgentBuilderSubagentMaxChildren] = useState('3');
  const [agentBuilderSubagentMaxDepth, setAgentBuilderSubagentMaxDepth] = useState('1');
  const [agentBuilderSubagentAllowedAgentIds, setAgentBuilderSubagentAllowedAgentIds] = useState('');
  const [agentBuilderAvatar, setAgentBuilderAvatar] = useState<string | undefined>(undefined);
  const [agentBuilderAvatarColor, setAgentBuilderAvatarColor] = useState<string | undefined>(undefined);
  const [agentBuilderAvatarImageDataUrl, setAgentBuilderAvatarImageDataUrl] = useState<string | undefined>(undefined);
  const [agentBuilderAvatarFrame, setAgentBuilderAvatarFrame] = useState('none');
  const [agentBuilderAppearanceAccentColor, setAgentBuilderAppearanceAccentColor] = useState('');
  const [agentBuilderAnswerStyle, setAgentBuilderAnswerStyle] = useState('balanced');
  const [agentBuilderChatBackgroundId, setAgentBuilderChatBackgroundId] = useState(DEFAULT_CHAT_BACKGROUND_ID);
  const [agentBuilderShowAvatarOnAnswers, setAgentBuilderShowAvatarOnAnswers] = useState(true);
  const [agentBuilderPresenceAnimation, setAgentBuilderPresenceAnimation] = useState('none');
  const [agentBuilderReactionMode, setAgentBuilderReactionMode] = useState<AgentReactionModeOption>('minimal');
  const [agentBuilderSaving, setAgentBuilderSaving] = useState(false);
  const [agentBuilderStatus, setAgentBuilderStatus] = useState<string | null>(null);
  const [agentBuilderError, setAgentBuilderError] = useState<string | null>(null);
  const [agentBuilderReadinessRunning, setAgentBuilderReadinessRunning] = useState(false);
  const [agentBuilderReadinessResult, setAgentBuilderReadinessResult] = useState<ChatToolCompatibilityCheckResult | null>(null);
  const [agentBuilderReadinessError, setAgentBuilderReadinessError] = useState<string | null>(null);
  const agentBuilderNameInputRef = useRef<HTMLInputElement | null>(null);
  const agentBuilderRoleNameInputRef = useRef<HTMLInputElement | null>(null);
  const agentBuilderDescriptionInputRef = useRef<HTMLInputElement | null>(null);
  const agentBuilderWorkspaceRootInputRef = useRef<HTMLInputElement | null>(null);
  const agentBuilderSystemPromptInputRef = useRef<HTMLTextAreaElement | null>(null);
  const agentBuilderModelIdInputRef = useRef<HTMLInputElement | null>(null);
  const agentBuilderModelBaseUrlInputRef = useRef<HTMLInputElement | null>(null);
  const agentBuilderSubagentMaxChildrenInputRef = useRef<HTMLInputElement | null>(null);
  const agentBuilderSubagentMaxDepthInputRef = useRef<HTMLInputElement | null>(null);
  const agentBuilderSubagentAllowedAgentIdsInputRef = useRef<HTMLInputElement | null>(null);
  const agentBuilderAppearanceAccentColorInputRef = useRef<HTMLInputElement | null>(null);
  const [alwaysOnStatus, setAlwaysOnStatus] = useState<AlwaysOnStatusSnapshot | null>(null);
  const [workboardDispatchProjects, setWorkboardDispatchProjects] = useState<UsageProject[]>([]);
  const [connectorDeliveries, setConnectorDeliveries] = useState<ConnectorDeliveryRecord[]>([]);
  const [alwaysOnStatusLoading, setAlwaysOnStatusLoading] = useState(false);
  const agentNameInputRef = useRef<HTMLInputElement | null>(null);
  const agentRoleNameInputRef = useRef<HTMLInputElement | null>(null);
  const agentDescriptionInputRef = useRef<HTMLInputElement | null>(null);
  const agentWorkspaceInputRef = useRef<HTMLInputElement | null>(null);
  const agentSystemPromptInputRef = useRef<HTMLTextAreaElement | null>(null);
  const agentLoopMaxIterationsInputRef = useRef<HTMLInputElement | null>(null);
  const agentLoopTimeoutInputRef = useRef<HTMLInputElement | null>(null);
  const agentHeartbeatIntervalInputRef = useRef<HTMLSelectElement | null>(null);
  const agentHeartbeatDailyTimeInputRef = useRef<HTMLInputElement | null>(null);
  const agentHeartbeatTimeZoneInputRef = useRef<HTMLInputElement | null>(null);
  const agentHeartbeatWindowStartInputRef = useRef<HTMLInputElement | null>(null);
  const agentHeartbeatWindowEndInputRef = useRef<HTMLInputElement | null>(null);
  const agentHeartbeatPromptInputRef = useRef<HTMLTextAreaElement | null>(null);
  const agentAvatarFrameInputRef = useRef<HTMLSelectElement | null>(null);
  const agentAppearanceAccentColorInputRef = useRef<HTMLInputElement | null>(null);
  const agentAnswerStyleInputRef = useRef<HTMLSelectElement | null>(null);
  const agentPresenceAnimationInputRef = useRef<HTMLSelectElement | null>(null);
  const agentReactionModeInputRef = useRef<HTMLSelectElement | null>(null);
  const agentShowAvatarOnAnswersInputRef = useRef<HTMLInputElement | null>(null);
  const mobileNodesMaxLivePreviewsInputRef = useRef<HTMLInputElement | null>(null);
  const mobileNodesDisplayNameInputRef = useRef<HTMLInputElement | null>(null);
  const [doctorChecks, setDoctorChecks] = useState<DoctorCheck[]>([]);
  const [doctorRunning, setDoctorRunning] = useState(false);
  const [automationInfo, setAutomationInfo] = useState<{
    webhookUrl: string;
    localUrl: string;
    lanUrls: string[];
    publicUrl: string | null;
    bindMode: 'localhost' | 'all';
    port: number;
  } | null>(null);
  const [advancedSchedule, setAdvancedSchedule] = useState(false);
  const [schedules, setSchedules] = useState<ScheduledTask[]>([]);
  const [loadingSchedules, setLoadingSchedules] = useState(true);
  const [scheduleError, setScheduleError] = useState<string | null>(null);
  const [scheduleName, setScheduleName] = useState('');
  const [scheduleCron, setScheduleCron] = useState('0 9 * * 1-5');
  const [schedulePrompt, setSchedulePrompt] = useState('');
  const [scheduleTimezone, setScheduleTimezone] = useState('');
  const [scheduleWorkingDirectory, setScheduleWorkingDirectory] = useState('');
  const [scheduleReuseSession, setScheduleReuseSession] = useState(false);
  const [scheduleSessionId, setScheduleSessionId] = useState('');
  const [editingScheduleId, setEditingScheduleId] = useState<string | null>(null);
  const [savingSchedule, setSavingSchedule] = useState(false);
  const [automationDraftText, setAutomationDraftText] = useState('');
  const [automationDraftResult, setAutomationDraftResult] = useState<AutomationDraftResult | null>(null);
  const [automationDraftLoading, setAutomationDraftLoading] = useState(false);
  const [automationDraftSaving, setAutomationDraftSaving] = useState(false);
  const automationDraftTextRef = useRef<HTMLTextAreaElement | null>(null);
  const scheduleNameInputRef = useRef<HTMLInputElement | null>(null);
  const scheduleCronInputRef = useRef<HTMLInputElement | null>(null);
  const scheduleWorkingDirectoryInputRef = useRef<HTMLInputElement | null>(null);
  const scheduleTimezoneInputRef = useRef<HTMLInputElement | null>(null);
  const scheduleSessionIdInputRef = useRef<HTMLInputElement | null>(null);
  const schedulePromptInputRef = useRef<HTMLTextAreaElement | null>(null);

  // API usage estimate: pricing
  const [usagePricing, setUsagePricing] = useState<UsagePricingSettings | null>(null);
  const [usagePricingLoading, setUsagePricingLoading] = useState(false);
  const [usagePricingSaving, setUsagePricingSaving] = useState(false);
  const [usagePricingError, setUsagePricingError] = useState<string | null>(null);
  const [usageModelsUsed, setUsageModelsUsed] = useState<Record<string, string[]>>({});
  const [usageAutofillOpen, setUsageAutofillOpen] = useState(false);
  const [usageAutofillStep, setUsageAutofillStep] = useState<'pick' | 'preview'>('pick');
  const [usageAutofillLoading, setUsageAutofillLoading] = useState(false);
  const [usageAutofillResult, setUsageAutofillResult] = useState<UsagePricingAutofillResult | null>(null);
  const [usageAutofillOverwrite, setUsageAutofillOverwrite] = useState(false);
  const [usageAutofillTargets, setUsageAutofillTargets] = useState<Set<string>>(new Set());
  const [pricingDirty, setPricingDirty] = useState(false);
  const [pricingSavedAt, setPricingSavedAt] = useState('');
  const [expandedSettingsSections, setExpandedSettingsSections] = useState<Record<string, boolean>>(() => {
    if (typeof window === 'undefined') return {};
    try {
      const raw = window.localStorage.getItem(SETTINGS_SECTION_EXPANDED_STORAGE_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      if (!parsed || typeof parsed !== 'object') return {};
      return Object.fromEntries(
        Object.entries(parsed).filter((entry): entry is [string, boolean] => typeof entry[1] === 'boolean')
      );
    } catch {
      return {};
    }
  });
  const [settingsSectionQuery, setSettingsSectionQuery] = useState('');
  const activeSettingsSectionIdRef = useRef('');
  const [settingsNavigationMode, setSettingsNavigationMode] = useState<'category' | 'all'>('category');
  const [selectedSettingsSectionId, setSelectedSettingsSectionId] = useState<string | null>(null);
  const [settingsMode, setSettingsMode] = useState<'basic' | 'advanced'>(() => {
    if (typeof window === 'undefined') return 'basic';
    return window.localStorage.getItem('opendeskmate-settings-mode') === 'advanced' ? 'advanced' : 'basic';
  });
  const deferredSettingsSectionQuery = useDeferredValue(settingsSectionQuery);
  const settingsSectionRefs = useRef<Record<string, HTMLElement | null>>({});
  const settingsMenuItemRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const settingsContentScrollRef = useRef<HTMLDivElement | null>(null);
  const settingsScrollRafRef = useRef<number | null>(null);
  const settingsMenuStateTimeoutRef = useRef<number | null>(null);

  const openSettingsPage = (heading: 'OpenDeskMate Web' | 'Gateway & Security') => {
    setSettingsSectionQuery('');
    setSettingsNavigationMode('category');
    setSelectedSettingsSectionId(getSettingsSectionKey(heading));
    if (settingsContentScrollRef.current) settingsContentScrollRef.current.scrollTop = 0;
  };

  const markSettingsMenuSectionActive = useCallback((sectionId: string) => {
    if (activeSettingsSectionIdRef.current === sectionId) return;
    activeSettingsSectionIdRef.current = sectionId;
    for (const [itemSectionId, button] of Object.entries(settingsMenuItemRefs.current)) {
      if (!button) continue;
      const isActive = itemSectionId === sectionId;
      button.dataset.active = isActive ? 'true' : 'false';
      if (isActive) {
        button.setAttribute('aria-current', 'true');
      } else {
        button.removeAttribute('aria-current');
      }
    }
  }, []);

  const expandSettingsSectionSoon = useCallback((sectionId: string) => {
    if (settingsMenuStateTimeoutRef.current !== null) {
      window.clearTimeout(settingsMenuStateTimeoutRef.current);
    }
    settingsMenuStateTimeoutRef.current = window.setTimeout(() => {
      settingsMenuStateTimeoutRef.current = null;
      setExpandedSettingsSections((prev) => (
        prev[sectionId] ? prev : { ...prev, [sectionId]: true }
      ));
    }, 120);
  }, []);

  useEffect(() => {
    if (!open) return;
    setSettingsSectionQuery(initialSectionQuery || '');
    activeSettingsSectionIdRef.current = '';
  }, [initialSectionQuery, open]);
  useEffect(() => {
    if (typeof window === 'undefined') return;
    window.localStorage.setItem('opendeskmate-settings-mode', settingsMode);
  }, [settingsMode]);

  const updateActiveSettingsSectionFromScroll = useCallback(() => {
    const container = settingsContentScrollRef.current;
    if (!container) return;
    const containerRect = container.getBoundingClientRect();
    const targetTop = containerRect.top + 28;
    let nextActiveId = '';
    let closestDistance = Number.POSITIVE_INFINITY;

    for (const [sectionId, element] of Object.entries(settingsSectionRefs.current)) {
      if (!element) continue;
      const rect = element.getBoundingClientRect();
      if (rect.bottom < containerRect.top || rect.top > containerRect.bottom) continue;
      const distance = Math.abs(rect.top - targetTop);
      if (distance < closestDistance) {
        closestDistance = distance;
        nextActiveId = sectionId;
      }
    }

    if (nextActiveId) {
      markSettingsMenuSectionActive(nextActiveId);
    }
  }, [markSettingsMenuSectionActive]);

  const handleSettingsContentScroll = useCallback(() => {
    if (settingsScrollRafRef.current !== null) {
      return;
    }
    settingsScrollRafRef.current = window.requestAnimationFrame(() => {
      settingsScrollRafRef.current = null;
      updateActiveSettingsSectionFromScroll();
    });
  }, [updateActiveSettingsSectionFromScroll]);

  useEffect(() => {
    if (!open) return;
    const raf = window.requestAnimationFrame(updateActiveSettingsSectionFromScroll);
    return () => window.cancelAnimationFrame(raf);
  }, [open, settingsMode, deferredSettingsSectionQuery, updateActiveSettingsSectionFromScroll]);

  useEffect(() => () => {
    if (settingsScrollRafRef.current !== null) {
      window.cancelAnimationFrame(settingsScrollRafRef.current);
      settingsScrollRafRef.current = null;
    }
    if (settingsMenuStateTimeoutRef.current !== null) {
      window.clearTimeout(settingsMenuStateTimeoutRef.current);
      settingsMenuStateTimeoutRef.current = null;
    }
  }, []);

  const [voiceWakeConfig, setVoiceWakeConfigState] = useState<VoiceWakeConfig | null>(null);
  const [voiceWakeError, setVoiceWakeError] = useState<string | null>(null);
  const [voiceWakeAccessKeySet, setVoiceWakeAccessKeySet] = useState(false);
  const [nodePairing, setNodePairing] = useState<NodePairingList | null>(null);
  const [nodePairingLoading, setNodePairingLoading] = useState(false);
  const [nodePairingApproving, setNodePairingApproving] = useState<string | null>(null);
  const [nodePairingRejecting, setNodePairingRejecting] = useState<string | null>(null);
  const [nodePairingCopied, setNodePairingCopied] = useState<string | null>(null);
  const [nodePairingError, setNodePairingError] = useState<string | null>(null);
  const [nodeNameEdits, setNodeNameEdits] = useState<Record<string, string>>({});
  const nodeNameInputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const [nodeBadgeColorEdits, setNodeBadgeColorEdits] = useState<Record<string, string>>({});
  const [nodeBadgeIconEdits, setNodeBadgeIconEdits] = useState<Record<string, string>>({});
  const [nodeNameSaving, setNodeNameSaving] = useState<string | null>(null);
  const [nodeBadgeChooserOpen, setNodeBadgeChooserOpen] = useState<Record<string, boolean>>({});
  const [nodeSnapshots, setNodeSnapshots] = useState<Record<string, string>>({});
  const [nodeLiveFrames, setNodeLiveFrames] = useState<Record<string, string>>({});
  const [nodeMicStreams, setNodeMicStreams] = useState<Record<string, string>>({});
  const [nodeScreenStreams, setNodeScreenStreams] = useState<Record<string, string>>({});
  const [nodeMicChunks, setNodeMicChunks] = useState<Record<string, { dataUrl: string; receivedAtMs: number }>>({});
  const [nodeScreenChunks, setNodeScreenChunks] = useState<Record<string, { dataUrl: string; receivedAtMs: number }>>({});
  const [nodeMicBufferUrls, setNodeMicBufferUrls] = useState<Record<string, string>>({});
  const [nodeScreenBufferUrls, setNodeScreenBufferUrls] = useState<Record<string, string>>({});
  const [nodeScreenStreamUrls, setNodeScreenStreamUrls] = useState<Record<string, string>>({});

  const permissionPolicyPreviewTargetAgentId = agentFormId || activeAgentId || undefined;
  const alwaysOnAgentStatusById = useMemo(() => {
    return new Map((alwaysOnStatus?.agents || []).map((status) => [status.agentId, status] as const));
  }, [alwaysOnStatus]);
  const alwaysOnEnabledCount = alwaysOnStatus?.agents.filter((status) => status.enabled).length ?? 0;
  const alwaysOnReadyCount = alwaysOnStatus?.agents.filter((status) => status.status === 'ready' || status.status === 'busy').length ?? 0;
  const recentDeliveryFailureCount = connectorDeliveries.filter((delivery) => delivery.status === 'failed').length;
  const agentHeartbeatStatus = agentHeartbeatEnabled
    ? agentAlwaysOnEnabled
      ? {
        label: 'On',
        detail: 'Heartbeat is on and will run on its schedule while Always-on remains enabled.',
        className: 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-200',
      }
      : {
        label: 'Paused',
        detail: 'Heartbeat is enabled but paused because Always-on is off. Turn Always-on back on to resume it.',
        className: 'border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-200',
      }
    : {
      label: 'Off',
      detail: 'Heartbeat is disabled for this agent.',
      className: 'border-border bg-muted/30 text-muted-foreground',
    };
  const agentAppearancePreviewAccentColor = /^#[0-9a-f]{6}$/i.test(agentAppearanceAccentColor.trim())
    ? agentAppearanceAccentColor.trim()
    : (agentAvatarColor || '#14b8a6');
  const agentBuilderAppearancePreviewAccentColor = /^#[0-9a-f]{6}$/i.test(agentBuilderAppearanceAccentColor.trim())
    ? agentBuilderAppearanceAccentColor.trim()
    : (agentBuilderAvatarColor || '#38bdf8');
  const selectedAgentChatBackground = CHAT_BACKGROUNDS.find((background) => background.id === agentChatBackgroundId) || null;

  const refreshMemoryState = async () => {
    const accomplish = getAccomplish();
    setMemoryLoading(true);
    setMemoryError(null);
    try {
      const state = (await accomplish.getMemoryState({ agentId: activeAgentId })) as
        | {
            user?: { content?: string };
            longTerm?: { content?: string };
            daily?: { content?: string; date?: string };
            dailyFiles?: unknown;
            snapshots?: MemoryEntrySummary[];
          }
        | null
        | undefined;
      const changeHistory = await accomplish.listMemoryChanges({ limit: 50 });
      setMemoryChanges(changeHistory.changes || []);
      setMemoryUser(state?.user?.content || '');
      setMemoryLongTerm(state?.longTerm?.content || '');
      setMemoryDaily(state?.daily?.content || '');
      const snapshots = Array.isArray(state?.snapshots) ? state.snapshots : [];
      setMemorySnapshots(snapshots);
      const dailyDate = state?.daily?.date || '';
      const files = Array.isArray(state?.dailyFiles) ? (state?.dailyFiles as string[]) : [];
      const normalizedFiles = dailyDate && !files.includes(dailyDate) ? [dailyDate, ...files] : files;
      setMemoryDailyDate(dailyDate);
      setMemoryDailyFiles(normalizedFiles);
      const currentSnapshot = snapshots.find((snapshot) => snapshot.fileName === memorySelectedSnapshotFileName);
      if (!currentSnapshot && memorySelectedSnapshotFileName) {
        setMemorySelectedSnapshotFileName('');
        setMemorySnapshotContent('');
        if (memorySnapshotRef.current) {
          memorySnapshotRef.current.value = '';
        }
      } else if (currentSnapshot?.fileName) {
        const file = await accomplish.readMemoryFile({
          kind: 'snapshot',
          fileName: currentSnapshot.fileName,
          agentId: activeAgentId,
        });
        setMemorySnapshotContent(file.content || '');
        if (memorySnapshotRef.current) {
          memorySnapshotRef.current.value = file.content || '';
        }
      }
      if (memoryUserRef.current) {
        memoryUserRef.current.value = state?.user?.content || '';
      }
      if (memoryLongTermRef.current) {
        memoryLongTermRef.current.value = state?.longTerm?.content || '';
      }
      if (memoryDailyRef.current) {
        memoryDailyRef.current.value = state?.daily?.content || '';
      }
    } catch (err) {
      console.error('Failed to fetch memory state:', err);
      setMemoryError('Unable to load memory files.');
    } finally {
      setMemoryLoading(false);
    }
  };

  const resetExecutionProfileForm = () => {
    setExecutionProfileFormId(null);
    setExecutionProfileName('');
    setExecutionProfileKind('ssh');
    setExecutionProfileShell('powershell');
    setExecutionProfileWorkspaceRoot('');
    setExecutionProfileHost('');
    setExecutionProfilePort('22');
    setExecutionProfileUsername('');
    setExecutionProfileDockerImage('');
    setExecutionProfileDockerContext('');
    setExecutionProfileContainerName('');
    setExecutionProfileWorkingDir('');
    setExecutionProfileProviderLabel('');
    setExecutionProfileWorkerUrl('');
    setExecutionProfileRegion('');
    setExecutionProfilesError(null);
    setExecutionProfilesStatus(null);
  };

  const editExecutionProfile = (profile: ExecutionProfile) => {
    setExecutionProfileFormId(profile.id);
    setExecutionProfileName(profile.name);
    setExecutionProfileKind(profile.kind);
    setExecutionProfileWorkspaceRoot(
      'workspaceRoot' in profile.settings && profile.settings.workspaceRoot
        ? profile.settings.workspaceRoot
        : ''
    );
    setExecutionProfileShell(profile.settings.kind === 'local_windows' ? profile.settings.shell : 'powershell');
    setExecutionProfileHost(profile.settings.kind === 'ssh' ? profile.settings.host : '');
    setExecutionProfilePort(profile.settings.kind === 'ssh' ? String(profile.settings.port) : '22');
    setExecutionProfileUsername(profile.settings.kind === 'ssh' ? profile.settings.username || '' : '');
    setExecutionProfileDockerImage(profile.settings.kind === 'docker' ? profile.settings.image : '');
    setExecutionProfileDockerContext(profile.settings.kind === 'docker' ? profile.settings.dockerContext || '' : '');
    setExecutionProfileContainerName(profile.settings.kind === 'docker' ? profile.settings.containerName || '' : '');
    setExecutionProfileWorkingDir(profile.settings.kind === 'docker' ? profile.settings.workingDir || '' : '');
    setExecutionProfileProviderLabel(profile.settings.kind === 'cloud_worker' ? profile.settings.providerLabel || '' : '');
    setExecutionProfileWorkerUrl(profile.settings.kind === 'cloud_worker' ? profile.settings.workerUrl : '');
    setExecutionProfileRegion(profile.settings.kind === 'cloud_worker' ? profile.settings.region || '' : '');
    setExecutionProfilesError(null);
    setExecutionProfilesStatus(null);
  };

  const buildExecutionProfilePayload = (): ExecutionProfileCreateInput | ExecutionProfileUpdateInput | null => {
    const name = executionProfileName.trim();
    if (!name) {
      setExecutionProfilesError('Enter a profile name.');
      return null;
    }

    const workspaceRoot = executionProfileWorkspaceRoot.trim() || null;
    if (executionProfileKind === 'local_windows') {
      return {
        name,
        kind: executionProfileKind,
        settings: {
          kind: 'local_windows',
          shell: executionProfileShell,
          workspaceRoot,
        },
      };
    }

    if (executionProfileKind === 'ssh') {
      const host = executionProfileHost.trim();
      if (!host) {
        setExecutionProfilesError('Enter an SSH host.');
        return null;
      }
      const port = Number(executionProfilePort.trim() || '22');
      if (!Number.isFinite(port) || port < 1 || port > 65535) {
        setExecutionProfilesError('Enter an SSH port between 1 and 65535.');
        return null;
      }
      return {
        name,
        kind: executionProfileKind,
        settings: {
          kind: 'ssh',
          host,
          port,
          username: executionProfileUsername.trim() || undefined,
          workspaceRoot,
        },
      };
    }

    if (executionProfileKind === 'docker') {
      const image = executionProfileDockerImage.trim();
      if (!image) {
        setExecutionProfilesError('Enter a Docker image.');
        return null;
      }
      return {
        name,
        kind: executionProfileKind,
        settings: {
          kind: 'docker',
          image,
          dockerContext: executionProfileDockerContext.trim() || undefined,
          containerName: executionProfileContainerName.trim() || undefined,
          workspaceRoot,
          workingDir: executionProfileWorkingDir.trim() || undefined,
        },
      };
    }

    const workerUrl = executionProfileWorkerUrl.trim();
    if (!workerUrl) {
      setExecutionProfilesError('Enter a cloud worker URL.');
      return null;
    }
    return {
      name,
      kind: executionProfileKind,
      settings: {
        kind: 'cloud_worker',
        providerLabel: executionProfileProviderLabel.trim() || undefined,
        workerUrl,
        region: executionProfileRegion.trim() || undefined,
        workspaceRoot,
      },
    };
  };

  const refreshExecutionProfiles = async () => {
    const accomplish = getAccomplish();
    setExecutionProfilesLoading(true);
    setExecutionProfilesError(null);
    try {
      const result = await accomplish.listExecutionProfiles({ includeArchived: true });
      setExecutionProfiles(result.profiles || []);
      setExecutionProfilesDefaultId(result.defaultProfileId || 'local-windows');
    } catch (err) {
      console.error('Failed to fetch execution profiles:', err);
      setExecutionProfilesError('Unable to load execution profiles.');
    } finally {
      setExecutionProfilesLoading(false);
    }
  };

  const handleSaveExecutionProfile = async () => {
    const accomplish = getAccomplish();
    const payload = buildExecutionProfilePayload();
    if (!payload) return;
    setExecutionProfilesSaving(true);
    setExecutionProfilesError(null);
    setExecutionProfilesStatus(null);
    try {
      const saved = executionProfileFormId
        ? await accomplish.updateExecutionProfile(executionProfileFormId, payload)
        : await accomplish.createExecutionProfile(payload as ExecutionProfileCreateInput);
      await refreshExecutionProfiles();
      editExecutionProfile(saved);
      setExecutionProfilesStatus(`${saved.name} saved.`);
    } catch (err) {
      console.error('Failed to save execution profile:', err);
      setExecutionProfilesError(err instanceof Error ? err.message : 'Unable to save execution profile.');
    } finally {
      setExecutionProfilesSaving(false);
    }
  };

  const handleArchiveExecutionProfile = async (profile: ExecutionProfile, archived: boolean) => {
    const accomplish = getAccomplish();
    setExecutionProfilesSaving(true);
    setExecutionProfilesError(null);
    setExecutionProfilesStatus(null);
    try {
      const updated = await accomplish.archiveExecutionProfile(profile.id, archived);
      await refreshExecutionProfiles();
      if (executionProfileFormId === profile.id) {
        editExecutionProfile(updated);
      }
      setExecutionProfilesStatus(`${updated.name} ${archived ? 'archived' : 'restored'}.`);
    } catch (err) {
      console.error('Failed to archive execution profile:', err);
      setExecutionProfilesError(err instanceof Error ? err.message : 'Unable to update execution profile.');
    } finally {
      setExecutionProfilesSaving(false);
    }
  };

  const nodeMicBuffersRef = useRef<Record<string, Array<{ mime: string; dataBase64: string }>>>({});
  const nodeScreenBuffersRef = useRef<Record<string, Array<{ mime: string; dataBase64: string }>>>({});
  const nodeBufferedUpdateRef = useRef<Record<string, number>>({});
  const nodeScreenMediaRef = useRef<
    Record<
      string,
      {
        mediaSource: MediaSource;
        sourceBuffer: SourceBuffer | null;
        queue: Uint8Array[];
        mime: string;
        lastPrunedAt: number;
        prunePending: boolean;
      }
    >
  >({});
  const nodeScreenLastReceivedRef = useRef<Record<string, number>>({});
  const [nodeSnapshotLoading, setNodeSnapshotLoading] = useState<string | null>(null);
  const [audioSavingNode, setAudioSavingNode] = useState<string | null>(null);
  const [livePreviewNodes, setLivePreviewNodes] = useState<Set<string>>(new Set());
  const livePreviewTimersRef = useRef<Map<string, ReturnType<typeof setInterval>>>(new Map());
  const livePreviewFailureCountsRef = useRef<Record<string, number>>({});
  const streamPollTimersRef = useRef<Map<string, ReturnType<typeof setInterval>>>(new Map());
  const addAttachedFiles = useAttachmentStore((state) => state.addFiles);

  const [gatewayStatus, setGatewayStatus] = useState<GatewayRuntimeStatus | null>(null);
  const [gatewayAuthMode, setGatewayAuthMode] = useState<'none' | 'token' | 'password'>('none');
  const [gatewayAllowTailscale, setGatewayAllowTailscale] = useState(true);
  const [gatewayTailscaleMode, setGatewayTailscaleMode] = useState<'off' | 'serve' | 'funnel'>('off');
  const [gatewayTailscaleResetOnExit, setGatewayTailscaleResetOnExit] = useState(false);
  const [gatewayRecordConnectorDiscovery, setGatewayRecordConnectorDiscovery] = useState(true);
  const [gatewayTokenInput, setGatewayTokenInput] = useState('');
  const [gatewayPasswordInput, setGatewayPasswordInput] = useState('');
  const [gatewayTokenSet, setGatewayTokenSet] = useState(false);
  const [gatewayPasswordSet, setGatewayPasswordSet] = useState(false);
  const [gatewaySaving, setGatewaySaving] = useState(false);
  const [gatewayTokenSaving, setGatewayTokenSaving] = useState(false);
  const [gatewayPasswordSaving, setGatewayPasswordSaving] = useState(false);
  const [gatewayStatusLoading, setGatewayStatusLoading] = useState(false);
  const [gatewayConfigReady, setGatewayConfigReady] = useState(false);
  const [gatewayError, setGatewayError] = useState<string | null>(null);
  const [gatewayCopied, setGatewayCopied] = useState<string | null>(null);
  const [gatewayBindings, setGatewayBindings] = useState<GatewayRouteBinding[]>([]);
  const [gatewayBindingsLoading, setGatewayBindingsLoading] = useState(false);
  const [gatewayBindingsSaving, setGatewayBindingsSaving] = useState(false);
  const [gatewayBindingsError, setGatewayBindingsError] = useState<string | null>(null);
  const [gatewayBindingEditorId, setGatewayBindingEditorId] = useState<string | null>(null);
  const [gatewayBindingChannel, setGatewayBindingChannel] = useState('discord');
  const [gatewayBindingAgentId, setGatewayBindingAgentId] = useState('');
  const [gatewayBindingAccountId, setGatewayBindingAccountId] = useState('');
  const [gatewayBindingPeerKind, setGatewayBindingPeerKind] = useState<GatewayPeerKind>('dm');
  const [gatewayBindingPeerId, setGatewayBindingPeerId] = useState('');
  const [gatewayBindingGuildId, setGatewayBindingGuildId] = useState('');
  const [gatewayBindingTeamId, setGatewayBindingTeamId] = useState('');
  const gatewayBindingChannelInputRef = useRef<HTMLInputElement | null>(null);
  const gatewayBindingAccountIdInputRef = useRef<HTMLInputElement | null>(null);
  const gatewayBindingPeerIdInputRef = useRef<HTMLInputElement | null>(null);
  const gatewayBindingGuildIdInputRef = useRef<HTMLInputElement | null>(null);
  const gatewayBindingTeamIdInputRef = useRef<HTMLInputElement | null>(null);
  const [gatewaySessions, setGatewaySessions] = useState<GatewaySessionRecord[]>([]);
  const [gatewaySessionsLoading, setGatewaySessionsLoading] = useState(false);
  const [gatewaySessionsError, setGatewaySessionsError] = useState<string | null>(null);
  const [gatewaySessionFilterAgentId, setGatewaySessionFilterAgentId] = useState('');
  const [gatewaySessionDeletingKey, setGatewaySessionDeletingKey] = useState<string | null>(null);
  const [gatewayRuns, setGatewayRuns] = useState<GatewayRunRecord[]>([]);
  const [gatewayRunsLoading, setGatewayRunsLoading] = useState(false);
  const [gatewayRunsError, setGatewayRunsError] = useState<string | null>(null);
  const [gatewayRunFilterAgentId, setGatewayRunFilterAgentId] = useState('');
  const [gatewayRunLookupId, setGatewayRunLookupId] = useState('');
  const gatewayRunLookupIdInputRef = useRef<HTMLInputElement | null>(null);
  const [gatewayRunLookup, setGatewayRunLookup] = useState<GatewayRunRecord | null>(null);
  const [gatewayRunLookupLoading, setGatewayRunLookupLoading] = useState(false);
  const [gatewayRpcMethod, setGatewayRpcMethod] = useState('agents.list');
  const [gatewayRpcParams, setGatewayRpcParams] = useState('{}');
  const [gatewayRpcAuthMode, setGatewayRpcAuthMode] = useState<'none' | 'token' | 'password'>('none');
  const [gatewayRpcToken, setGatewayRpcToken] = useState('');
  const [gatewayRpcPassword, setGatewayRpcPassword] = useState('');
  const gatewayRpcMethodInputRef = useRef<HTMLInputElement | null>(null);
  const gatewayRpcParamsInputRef = useRef<HTMLTextAreaElement | null>(null);
  const gatewayRpcTokenInputRef = useRef<HTMLInputElement | null>(null);
  const gatewayRpcPasswordInputRef = useRef<HTMLInputElement | null>(null);
  const [gatewayRpcLoading, setGatewayRpcLoading] = useState(false);
  const [gatewayRpcError, setGatewayRpcError] = useState<string | null>(null);
  const [gatewayRpcResponse, setGatewayRpcResponse] = useState('');
  const [gatewayConnectorExtensions, setGatewayConnectorExtensions] = useState<GatewayConnectorExtensionState[]>([]);
  const [gatewayConnectorDiscovery, setGatewayConnectorDiscovery] = useState<GatewayConnectorDiscoverySnapshot[]>([]);
  const [gatewayConnectorRuntimeStatuses, setGatewayConnectorRuntimeStatuses] = useState<GatewayConnectorRuntimeStatus[]>([]);
  const [gatewayConnectorLoading, setGatewayConnectorLoading] = useState(false);
  const [gatewayConnectorError, setGatewayConnectorError] = useState<string | null>(null);
  const [appConnectorExtensions, setAppConnectorExtensions] = useState<AppConnectorExtensionState[]>([]);
  const [appConnectorRuntimeStatuses, setAppConnectorRuntimeStatuses] = useState<AppConnectorRuntimeStatus[]>([]);
  const [appConnectorLoading, setAppConnectorLoading] = useState(false);
  const [appConnectorError, setAppConnectorError] = useState<string | null>(null);
  const gatewayTokenInputRef = useRef<HTMLInputElement | null>(null);
  const gatewayPasswordInputRef = useRef<HTMLInputElement | null>(null);
  const gatewayConfigRef = useRef<{
    authMode: 'none' | 'token' | 'password';
    allowTailscale: boolean;
    tailscaleMode: 'off' | 'serve' | 'funnel';
    tailscaleResetOnExit: boolean;
    recordConnectorDiscovery: boolean;
  }>({
    authMode: 'none',
    allowTailscale: true,
    tailscaleMode: 'off',
    tailscaleResetOnExit: false,
    recordConnectorDiscovery: true,
  });
  const gatewayAutoSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const gatewayLastSavedRef = useRef<string>('');

  const scheduleGatewayAutoSave = () => {
    if (gatewayAutoSaveTimerRef.current) {
      clearTimeout(gatewayAutoSaveTimerRef.current);
      gatewayAutoSaveTimerRef.current = null;
    }
    gatewayAutoSaveTimerRef.current = setTimeout(() => {
      gatewayAutoSaveTimerRef.current = null;
      void handleSaveGatewayConfig(true);
    }, 350);
  };

  const setGatewayAuthModeInstant = (mode: 'none' | 'token' | 'password') => {
    gatewayConfigRef.current.authMode = mode;
    setGatewayAuthMode(mode);
  };
  const setGatewayAllowTailscaleInstant = (allow: boolean) => {
    gatewayConfigRef.current.allowTailscale = allow;
    setGatewayAllowTailscale(allow);
  };
  const setGatewayTailscaleModeInstant = (mode: 'off' | 'serve' | 'funnel') => {
    gatewayConfigRef.current.tailscaleMode = mode;
    setGatewayTailscaleMode(mode);
  };
  const setGatewayTailscaleResetOnExitInstant = (enabled: boolean) => {
    gatewayConfigRef.current.tailscaleResetOnExit = enabled;
    setGatewayTailscaleResetOnExit(enabled);
  };
  const setGatewayRecordConnectorDiscoveryInstant = (enabled: boolean) => {
    gatewayConfigRef.current.recordConnectorDiscovery = enabled;
    setGatewayRecordConnectorDiscovery(enabled);
  };

  const gatewayConnectorEnabledCount = useMemo(
    () => gatewayConnectorExtensions.filter((entry) => entry.config.enabled).length,
    [gatewayConnectorExtensions]
  );
  const gatewayConnectorRuntimeStatusById = useMemo(
    () => new Map(
      gatewayConnectorRuntimeStatuses.map((entry) => [
        entry.runtimeKey || `${entry.connectorId}:${entry.instanceId ?? 'default'}`,
        entry,
      ] as const)
    ),
    [gatewayConnectorRuntimeStatuses]
  );
  const appConnectorEnabledCount = useMemo(
    () => appConnectorExtensions.filter((entry) => entry.config.enabled).length,
    [appConnectorExtensions]
  );

  const appConnectorRuntimeStatusById = useMemo(
    () => new Map(
      appConnectorRuntimeStatuses.map((entry) => [
        entry.runtimeKey || `${entry.connectorId}:${entry.instanceId ?? 'default'}`,
        entry,
      ] as const)
    ),
    [appConnectorRuntimeStatuses]
  );

  const InfoTip = ({ text, content }: { text?: string; content?: ReactNode }) => (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="ml-2 inline-flex h-4 w-4 items-center justify-center rounded-full border border-border text-[10px] font-semibold text-muted-foreground hover:text-foreground"
          aria-label="More info"
        >
          i
        </button>
      </PopoverTrigger>
      <PopoverContent className="max-w-xs text-xs leading-relaxed text-foreground" align="start">
        {content ?? text}
      </PopoverContent>
    </Popover>
  );

  const ButtonTip = ({ text, children }: { text: string; children: ReactNode }) => (
    <TooltipProvider delayDuration={250}>
      <Tooltip>
        <TooltipTrigger asChild>{children}</TooltipTrigger>
        <TooltipContent className="max-w-xs text-xs leading-relaxed" side="top" align="start">
          {text}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );

  const isWindows = appPlatform === 'win32';
  const nodeBaseUrl =
    automationInfo?.lanUrls?.[0] || automationInfo?.localUrl || automationInfo?.webhookUrl || '';
  const nodePairingEndpoint = nodeBaseUrl ? `${nodeBaseUrl}/nodes/pair` : '';
  const nodeCompanionEndpoint = nodeBaseUrl ? `${nodeBaseUrl}/nodes/companion` : '';

  const providerNameById = useMemo(() => {
    const map: Record<string, string> = { ...PROVIDER_NAME_BY_ID };
    for (const entry of modelProviders) {
      map[String(entry.id)] = entry.name || String(entry.id);
    }
    return map;
  }, [modelProviders]);

  const remoteModelProviders = useMemo(
    () => modelProviders.filter((entry) => entry.id !== 'ollama'),
    [modelProviders]
  );
  const apiKeyProviders = useMemo(
    () => remoteModelProviders.filter((entry) => entry.requiresApiKey),
    [remoteModelProviders]
  );
  const getProviderDisplayName = (providerId: string): string =>
    providerNameById[providerId] || providerId;
  const getApiKeyProviderLabel = (providerId: string, fallbackName: string): string =>
    API_KEY_PROVIDER_LABEL_OVERRIDES[providerId] || fallbackName;

  const hasSavedKey = (id: string) => Boolean(apiKeyStatus?.[id]?.exists || savedKeys.some(key => key.provider === id));
  const isPlan = (id: string) => subscriptionPlans.some(plan => plan.id === id);
  const connectedCount = remoteModelProviders.filter(entry =>
    isPlan(entry.id) || (entry.requiresApiKey && hasSavedKey(entry.id))).length;
  const cloudProvider = remoteModelProviders.find(entry => entry.id === selectedModel?.provider);
  const cloudModel = cloudProvider?.models.find(model => model.fullId === selectedModel?.model);
  const cloudContext = cloudModel && (modelLimitOverrides[cloudModel.fullId]?.contextWindowTokens ?? cloudModel.contextWindow ?? 128000);
  const connectionRows = remoteModelProviders.filter(entry => !isPlan(entry.id))
    .sort((a, b) => Number(hasSavedKey(b.id)) - Number(hasSavedKey(a.id)));

  const refreshGatewayConnectorExtensions = useCallback(async () => {
    const api = getAccomplish();
    setGatewayConnectorLoading(true);
    setGatewayConnectorError(null);
    try {
      const [entries, discovery, statuses] = await Promise.allSettled([
        api.listGatewayConnectorExtensions(),
        api.listGatewayConnectorDiscovery(),
        api.listGatewayConnectorRuntimeStatuses(),
      ]);
      if (entries.status === 'rejected') throw entries.reason;
      setGatewayConnectorExtensions(entries.value ?? []);
      setGatewayConnectorDiscovery(discovery.status === 'fulfilled' ? discovery.value ?? [] : []);
      setGatewayConnectorRuntimeStatuses(statuses.status === 'fulfilled' ? statuses.value ?? [] : []);
      if (discovery.status === 'rejected' || statuses.status === 'rejected') {
        setGatewayConnectorError('Some observations or connection statuses are unavailable. Refresh to try again.');
      }
    } catch {
      setGatewayConnectorError('Unable to load messaging connectors. Refresh to try again.');
    } finally {
      setGatewayConnectorLoading(false);
    }
  }, []);

  const refreshAppConnectorExtensions = useCallback(async () => {
    const accomplish = getAccomplish();
    setAppConnectorLoading(true);
    setAppConnectorError(null);
    try {
      const [states, runtimes] = await Promise.all([
        accomplish.listAppConnectorExtensions(),
        accomplish.listAppConnectorRuntimeStatuses(),
      ]);
      const list = Array.isArray(states) ? (states as AppConnectorExtensionState[]) : [];
      const runtimeStatuses = Array.isArray(runtimes) ? (runtimes as AppConnectorRuntimeStatus[]) : [];
      setAppConnectorExtensions(list);
      setAppConnectorRuntimeStatuses(runtimeStatuses);
    } catch (err) {
      console.error('Failed to refresh app connector extensions:', err);
      setAppConnectorError('Unable to refresh app connector extensions.');
    } finally {
      setAppConnectorLoading(false);
    }
  }, []);

  const availableSectionSummaries = useMemo(() => new Set<string>(), [open, activeAgentId]);
  const [, refreshSectionSummaries] = useState(0);
  const loadSettingsSection = useMemo<(heading: string, summaryOnly?: boolean) => void>(() => {
    if (!open) return () => {};
    const accomplish = getAccomplish();

    const fetchKeys = async () => {
      try {
        const keys = await accomplish.getApiKeys();
        setSavedKeys(keys);
      } catch (err) {
        console.error('Failed to fetch API keys:', err);
      } finally {
        setLoadingKeys(false);
      }
    };

    const fetchDebugSetting = async () => {
      try {
        const enabled = await accomplish.getDebugMode();
        setDebugMode(enabled);
      } catch (err) {
        console.error('Failed to fetch debug setting:', err);
      } finally {
        setLoadingDebug(false);
      }
    };

    const fetchVersion = async () => {
      try {
        const version = await accomplish.getVersion();
        setAppVersion(version);
      } catch (err) {
        console.error('Failed to fetch version:', err);
      }
    };

    const fetchPlatform = async () => {
      try {
        const platform = await accomplish.getPlatform();
        setAppPlatform(platform);
      } catch (err) {
        console.error('Failed to fetch platform:', err);
      }
    };

    const fetchSelectedModel = async () => {
      try {
        const model = await accomplish.getSelectedModel();
        const selected = (model as SelectedModel | null) ?? null;
        setSelectedModel(selected);
        if (isOllamaSelectedModel(selected)) {
          setSelectedOllamaModel(stripOllamaModelPrefix(selected?.model ?? ''));
        }
      } catch (err) {
        console.error('Failed to fetch selected model:', err);
      } finally {
        setLoadingModel(false);
      }
    };

    const fetchSkillAssistantModel = async () => {
      try {
        const model = await accomplish.getUserSkillAssistantModel();
        const selected = (model as SelectedModel | null) ?? null;
        setSkillAssistantModelOverrideEnabled(Boolean(selected));
        applySkillAssistantModelForm(selected ?? AGENT_FALLBACK_MODEL);
        setSavedSkillAssistantModelSnapshot(
          createSkillAssistantModelSnapshot({
            enabled: Boolean(selected),
            provider: ((selected ?? AGENT_FALLBACK_MODEL).provider || AGENT_FALLBACK_MODEL.provider) as ProviderType,
            modelId: (selected ?? AGENT_FALLBACK_MODEL).model || AGENT_FALLBACK_MODEL.model,
            baseUrl: selected?.baseUrl || '',
          })
        );
      } catch (err) {
        console.error('Failed to fetch Skill Assistant model:', err);
      }
    };

    const fetchModelProviders = async () => {
      try {
        const [providers, customProviders, builtinOverrides] = await Promise.all([
          accomplish.listModelProviders(),
          accomplish.listCustomModelProviders(),
          accomplish.listBuiltinProviderModelOverrides(),
        ]);
        const providerList = Array.isArray(providers) && providers.length > 0 ? providers : DEFAULT_PROVIDERS;
        const customProviderList = Array.isArray(customProviders) ? customProviders : [];
        setModelProviders(providerList);
        setCustomModelProviders(customProviderList);
        setBuiltinProviderModelOverrides(builtinOverrides && typeof builtinOverrides === 'object' ? builtinOverrides : {});
        setProvider((prev) => {
          const existing = providerList.find((entry) => entry.id === prev && entry.requiresApiKey && entry.id !== 'ollama');
          if (existing) return prev;
          const firstCloud = providerList.find((entry) => entry.requiresApiKey && entry.id !== 'ollama');
          return firstCloud?.id || prev;
        });
      } catch (err) {
        console.error('Failed to fetch model providers:', err);
      }
    };

    const fetchApiKeyStatus = async () => {
      try {
        const status = await accomplish.getAllApiKeys();
        setApiKeyStatus(status);
      } catch (err) {
        console.error('Failed to fetch API key status:', err);
      }
    };

    const fetchAppSettings = async () => {
      try {
        const settings = await accomplish.getAppSettings();
        setRunInBackgroundState(!!settings?.runInBackground);
        setLaunchAtLoginState(!!settings?.launchAtLogin);
        setMobileNodesEnabledState(settings?.mobileNodesEnabled !== false);
        setMobileNodesMaxLivePreviewsState(
          typeof settings?.mobileNodesMaxLivePreviews === 'number'
            ? settings?.mobileNodesMaxLivePreviews
            : 3
        );
        setMobileNodesDisplayNameState(settings?.mobileNodesDisplayName || '');
        setWebhookBindModeState(settings?.webhookBindMode === 'all' ? 'all' : 'localhost');
        const nextBrowserProfile = settings?.browserProfile || 'default';
        setBrowserProfileState(nextBrowserProfile);
        if (browserProfileInputRef.current) {
          browserProfileInputRef.current.value = nextBrowserProfile;
        }
        setWorkspaceRootState(settings?.workspaceRoot || null);
        setAgentSpeedMode(
          settings?.agentSpeedMode === 'deep'
            ? 'deep'
            : settings?.agentSpeedMode === 'balanced'
              ? 'balanced'
              : 'fast'
        );
        setBuildDiffEnforcementMode(
          settings?.buildDiffEnforcementMode === 'auto-apply'
            ? 'auto-apply'
            : settings?.buildDiffEnforcementMode === 'approval'
              ? 'approval'
              : 'preview-only'
        );
      } catch (err) {
        console.error('Failed to fetch app settings:', err);
      }
    };

    const fetchRuntimeHooks = async () => {
      setRuntimeHooksLoading(true);
      setRuntimeHookDiagnosticsLoading(true);
      try {
        const [hooksState, diagnosticsState] = await Promise.all([
          accomplish.getRuntimeHooks(),
          accomplish.getRuntimeHookDiagnostics(),
        ]);
        setRuntimeHooksPath((hooksState as { path?: string })?.path || '');
        const rawHooksText = (hooksState as { raw?: string })?.raw || '{\n  "hooks": []\n}\n';
        setRuntimeHooksText(rawHooksText);
        setSavedRuntimeHooksSnapshot(rawHooksText);
        if (runtimeHooksTextRef.current) {
          runtimeHooksTextRef.current.value = rawHooksText;
        }
        setRuntimeHooksHookCount(
          typeof (hooksState as { hookCount?: number })?.hookCount === 'number'
            ? (hooksState as { hookCount: number }).hookCount
            : 0
        );
        setRuntimeHookDiagnostics(
          Array.isArray((diagnosticsState as { entries?: unknown[] })?.entries)
            ? ((diagnosticsState as { entries: typeof runtimeHookDiagnostics }).entries)
            : []
        );
        setRuntimeHooksError(null);
      } catch (err) {
        console.error('Failed to fetch runtime hooks:', err);
        setRuntimeHooksError('Unable to load runtime hooks.');
      } finally {
        setRuntimeHooksLoading(false);
        setRuntimeHookDiagnosticsLoading(false);
      }
    };

    const fetchPermissionPolicy = async () => {
      setPolicyReadFailed(false);
      setPermissionPolicyLoading(true);
      setPermissionPolicyAuditLoading(true);
      try {
        const [settingsState, auditState] = await Promise.all([
          accomplish.getPermissionPolicySettings(),
          accomplish.getPermissionPolicyAudit(),
        ]);
        const settings = settingsState as PermissionPolicySettings;
        setPermissionPolicyAllowWorkspaceWritesWithoutPrompt(
          settings?.file?.allowWorkspaceWritesWithoutPrompt !== false
        );
        setPermissionPolicyAllowTaskScopedAllowAll(
          settings?.file?.allowTaskScopedAllowAll !== false
        );
        setPermissionPolicyFileDefaultDecision(
          settings?.file?.defaultDecision === 'allow'
            ? 'allow'
            : settings?.file?.defaultDecision === 'deny'
              ? 'deny'
              : 'prompt'
        );
        setPermissionPolicyRuntimeDefaultToolDecision(
          settings?.runtime?.defaultToolDecision === 'allow'
            ? 'allow'
            : settings?.runtime?.defaultToolDecision === 'deny'
              ? 'deny'
              : 'prompt'
        );
        setPermissionPolicyRuntimeDefaultQuestionDecision(
          settings?.runtime?.defaultQuestionDecision === 'allow'
            ? 'allow'
            : settings?.runtime?.defaultQuestionDecision === 'deny'
              ? 'deny'
              : 'prompt'
        );
        const allowedToolNamesText = formatAllowlist(settings?.runtime?.allowedToolNames || []);
        const blockedToolNamesText = formatAllowlist(settings?.runtime?.blockedToolNames || []);
        const auditMaxEntriesText = typeof settings?.audit?.maxEntries === 'number'
          ? String(settings.audit.maxEntries)
          : '200';
        setPermissionPolicyAllowedToolNames(allowedToolNamesText);
        setPermissionPolicyBlockedToolNames(blockedToolNamesText);
        setPermissionPolicyAuditMaxEntries(auditMaxEntriesText);
        if (permissionPolicyAllowedToolNamesRef.current) {
          permissionPolicyAllowedToolNamesRef.current.value = allowedToolNamesText;
        }
        if (permissionPolicyBlockedToolNamesRef.current) {
          permissionPolicyBlockedToolNamesRef.current.value = blockedToolNamesText;
        }
        if (permissionPolicyAuditMaxEntriesRef.current) {
          permissionPolicyAuditMaxEntriesRef.current.value = auditMaxEntriesText;
        }
        setSavedPermissionPolicySnapshot(
          createPermissionPolicySnapshot({
            allowWorkspaceWritesWithoutPrompt: settings?.file?.allowWorkspaceWritesWithoutPrompt !== false,
            allowTaskScopedAllowAll: settings?.file?.allowTaskScopedAllowAll !== false,
            fileDefaultDecision:
              settings?.file?.defaultDecision === 'allow'
                ? 'allow'
                : settings?.file?.defaultDecision === 'deny'
                  ? 'deny'
                  : 'prompt',
            runtimeDefaultToolDecision:
              settings?.runtime?.defaultToolDecision === 'allow'
                ? 'allow'
                : settings?.runtime?.defaultToolDecision === 'deny'
                  ? 'deny'
                  : 'prompt',
            runtimeDefaultQuestionDecision:
              settings?.runtime?.defaultQuestionDecision === 'allow'
                ? 'allow'
                : settings?.runtime?.defaultQuestionDecision === 'deny'
                  ? 'deny'
                  : 'prompt',
            allowedToolNamesText,
            blockedToolNamesText,
            auditMaxEntries: auditMaxEntriesText,
          })
        );
        setPermissionPolicyAuditEntries(
          Array.isArray((auditState as { entries?: PermissionPolicyAuditEntry[] })?.entries)
            ? ((auditState as { entries: PermissionPolicyAuditEntry[] }).entries)
            : []
        );
        setPermissionPolicyError(null);
      } catch (err) {
        setPolicyReadFailed(true);
        console.error('Failed to fetch permission policy:', err);
        setPermissionPolicyError('Unable to load permission policy.');
      } finally {
        setPermissionPolicyLoading(false);
        setPermissionPolicyAuditLoading(false);
      }
    };

    const fetchUsagePricing = async () => {
      try {
        const pricing = await accomplish.getUsagePricing();
        setUsagePricing(pricing);
        setPricingSavedAt(pricing.updatedAt);
        setPricingDirty(false);
      } catch (err) {
        setUsagePricingError('Unable to load usage pricing.');
        setUsagePricingError('Unable to load previously used models.');
      }
    };
    const fetchUsageDetails = async () => {
      setUsagePricingLoading(true);
      try {
        const modelsUsed = await accomplish.listUsageModelsUsed();
        setUsageModelsUsed(modelsUsed || {});
      } catch (err) {
        console.error('Failed to fetch usage pricing:', err);
      } finally {
        setUsagePricingLoading(false);
      }
    };


    const fetchAgents = async () => {
      try {
        await loadAgents();
      } catch (err) {
        console.error('Failed to load agents:', err);
      }
    };

    const fetchSkills = async () => {
      setLoadingSkills(true);
      try {
        const status = await accomplish.getSkillsStatus();
        setSkillsStatus(Array.isArray(status) ? (status as SkillStatus[]) : []);
      } catch (err) {
        console.error('Failed to fetch skills:', err);
        setSkillsError('Unable to load skills status.');
      } finally {
        setLoadingSkills(false);
      }
    };

    const fetchPlugins = async () => {
      setPluginsLoading(true);
      try {
      const [state, diagnosticsState] = await Promise.all([
          accomplish.listPlugins(),
          accomplish.getPluginDiagnostics(),
        ]);
        setPluginRegistryState(state);
        setPluginDiagnostics(Array.isArray(diagnosticsState?.diagnostics) ? diagnosticsState.diagnostics : []);
        setPluginDiagnosticsHistory(Array.isArray(diagnosticsState?.history) ? diagnosticsState.history : []);
        setPluginsError(null);
        setPluginsStatus(null);
      } catch (err) {
        console.error('Failed to load plugins:', err);
        setPluginsError('Unable to load plugins.');
      } finally {
        setPluginsLoading(false);
      }
    };

    const fetchUserSkills = async () => {
      setLoadingUserSkills(true);
      try {
        const report = await accomplish.listUserSkills(activeAgentId);
        setUserSkillsReport(report as unknown as UserSkillsReport);
        setUserSkillsError(null);
      } catch (err) {
        console.error('Failed to fetch user skills:', err);
        setUserSkillsError('Unable to load user skills.');
      } finally {
        setLoadingUserSkills(false);
      }
    };

    const fetchUserSkillsDeps = async () => {
      setLoadingUserSkillsDeps(true);
      try {
        const report = await accomplish.getUserSkillsDependencyStatus(activeAgentId);
        setUserSkillsDepsReport(report as unknown as UserSkillDependencyStatusReport);
        setUserSkillsDepsError(null);
      } catch (err) {
        console.error('Failed to fetch user skill dependencies:', err);
        setUserSkillsDepsError('Unable to load user skill dependency status.');
      } finally {
        setLoadingUserSkillsDeps(false);
      }
    };

    const fetchSkillCuratorHistory = async () => {
      setLoadingSkillCuratorHistory(true);
      setSkillCuratorError(null);
      try {
        const response = await accomplish.listUserSkillCuratorHistory();
        setSkillCuratorHistory(Array.isArray(response?.runs) ? response.runs : []);
      } catch (err) {
        console.error('Failed to fetch skill curator history:', err);
        setSkillCuratorError('Unable to load skill learning history.');
      } finally {
        setLoadingSkillCuratorHistory(false);
      }
    };

    const fetchGateway = async () => {
      setGatewayBindingsLoading(true);
      setGatewaySessionsLoading(true);
      setGatewayRunsLoading(true);
      setGatewayBindingsError(null);
      setGatewaySessionsError(null);
      setGatewayRunsError(null);
      try {
        const info = (await accomplish.getGatewayConfig()) as
          | { status?: unknown; config?: unknown }
          | null
          | undefined;
        const config = (info?.config as GatewayConfig) || null;
        setGatewayConfigReady(Boolean(config));
        setGatewayStatus((info?.status as GatewayRuntimeStatus) || null);
        if (config) {
          setGatewayAuthModeInstant(config.authMode);
          setGatewayAllowTailscaleInstant(config.allowTailscale);
          setGatewayTailscaleModeInstant(config.tailscaleMode);
          setGatewayTailscaleResetOnExitInstant(Boolean(config.tailscaleResetOnExit));
          setGatewayRecordConnectorDiscoveryInstant(config.recordConnectorDiscovery !== false);
          setGatewayRpcAuthMode(config.authMode);
        }
        const status = info?.status as GatewayRuntimeStatus | undefined;
        setGatewayTokenSet(Boolean(status?.tokenSet));
        setGatewayPasswordSet(Boolean(status?.passwordSet));

        const [bindingsResult, sessionsResult, runsResult] = await Promise.allSettled([
          accomplish.listGatewayBindings(),
          accomplish.listGatewaySessions(),
          accomplish.listGatewayRuns(),
        ]);

        if (bindingsResult.status === 'fulfilled') {
          setGatewayBindings(Array.isArray(bindingsResult.value) ? (bindingsResult.value as GatewayRouteBinding[]) : []);
        } else {
          console.error('Failed to fetch gateway bindings:', bindingsResult.reason);
          setGatewayBindingsError('Unable to load route bindings.');
        }

        if (sessionsResult.status === 'fulfilled') {
          setGatewaySessions(Array.isArray(sessionsResult.value) ? (sessionsResult.value as GatewaySessionRecord[]) : []);
        } else {
          console.error('Failed to fetch gateway sessions:', sessionsResult.reason);
          setGatewaySessionsError('Unable to load gateway sessions.');
        }

        if (runsResult.status === 'fulfilled') {
          setGatewayRuns(Array.isArray(runsResult.value) ? (runsResult.value as GatewayRunRecord[]) : []);
        } else {
          console.error('Failed to fetch gateway runs:', runsResult.reason);
          setGatewayRunsError('Unable to load gateway runs.');
        }
      } catch (err) {
        console.error('Failed to fetch gateway config:', err);
        setGatewayError('Unable to load gateway settings.');
      } finally {
        setGatewayBindingsLoading(false);
        setGatewaySessionsLoading(false);
        setGatewayRunsLoading(false);
      }
    };

    const fetchVoiceWake = async () => {
      try {
        const [config, keyStatus] = await Promise.all([
          accomplish.getVoiceWakeConfig(),
          accomplish.getVoiceWakeAccessKeyStatus(),
        ]);
        setVoiceWakeConfigState(config);
        setVoiceWakeAccessKeySet(Boolean(keyStatus?.accessKeySet));
        setVoiceWakeError(null);
      } catch (err) {
        setVoiceWakeError('Could not load voice settings. Reopen Settings to retry.');
        console.error('Failed to fetch voice wake config:', err);
      }
    };

    const fetchNodePairing = async () => {
      setNodePairingLoading(true);
      try {
        const list = await accomplish.listNodePairing();
        setNodePairing(list as NodePairingList);
      } catch (err) {
        console.error('Failed to fetch node pairing state:', err);
        setNodePairingError('Unable to load node pairing requests.');
      } finally {
        setNodePairingLoading(false);
      }
    };

    const fetchAutomations = async () => {
      setLoadingSchedules(true);
      try {
        const info = await accomplish.getAutomationInfo();
        setAutomationInfo(info);
        const scheduleList = await accomplish.listSchedules();
        setSchedules(Array.isArray(scheduleList) ? (scheduleList as ScheduledTask[]) : []);
      } catch (err) {
        console.error('Failed to fetch automations:', err);
        setScheduleError('Unable to load schedules.');
      } finally {
        setLoadingSchedules(false);
      }
    };

    const fetchOllamaConfig = async () => {
      try {
        const config = await accomplish.getOllamaConfig();
        if (config) {
          setOllamaUrl(config.baseUrl);
          setOllamaToolMode(normalizeOllamaToolModeForUi(config.toolMode));
          // Auto-test connection if previously configured
          if (config.enabled) {
            const result = await accomplish.testOllamaConnection(config.baseUrl);
            if (result.success && result.models) {
              setOllamaConnected(true);
              setOllamaModels(result.models);
              setModelProviders((prev) => mergeOllamaProviderIntoCatalog(prev, config.baseUrl, result.models ?? []));
            }
          }
        }
      } catch (err) {
        console.error('Failed to fetch Ollama config:', err);
      }
    };

    const fetchModelLimits = async () => {
      setModelLimitsLoading(true);
      setModelLimitsError(null);
      setModelLimitsStatus(null);
      try {
        const res = await accomplish.getModelLimitOverrides();
        const overrides = (res && typeof res === 'object' && 'overrides' in res)
          ? ((res as { overrides: Record<string, { contextWindowTokens?: number }> }).overrides ?? {})
          : {};
        setModelLimitOverrides(overrides);
        setSavedModelLimitsSnapshot(createModelLimitsSnapshot(overrides));
      } catch (err) {
        console.error('Failed to fetch model limits:', err);
        setModelLimitsError('Unable to load model context limits.');
      } finally {
        setModelLimitsLoading(false);
      }
    };

    const fetchWorkboardProjects = async () => {
      try {
        const projects = await accomplish.listUsageProjects();
        setWorkboardDispatchProjects(Array.isArray(projects) ? projects : []);
      } catch (err) {
        console.error('Failed to load Workboard projects:', err);
        setWorkboardDispatchProjects([]);
      }
    };
    type Requests = Record<string, Array<() => Promise<unknown>>>;
    const fetchGatewayOverview = async () => refreshGatewayOverview();
    const summaries: Requests = {
      'Model & API settings': [fetchKeys, fetchSelectedModel, fetchModelProviders, fetchAppSettings],
      'API usage estimate': [fetchUsagePricing],
      Skills: [fetchSkills, fetchUserSkills],
      Plugins: [fetchPlugins],
      Automations: [fetchAutomations],
      'OpenDeskMate Web': [fetchGatewayOverview],
      'Gateway & Security': [fetchAppSettings],
      'Messaging Connector Extensions': [refreshGatewayConnectorExtensions],
      'App Connector Extensions': [refreshAppConnectorExtensions],
      'Voice Wake + Talk Mode': [fetchVoiceWake],
      'Mobile node companions (pilot)': [fetchNodePairing, fetchAppSettings],
      Agents: [fetchAgents],
      Startup: [fetchAppSettings],
      'Build Mode Safety': [fetchAppSettings],
      'Execution Profiles': [refreshExecutionProfiles],
      'Workspace Defaults': [fetchAppSettings],
      'Memory (User Context)': [refreshMemoryState],
      'Browser Profile': [fetchAppSettings],
      'Permission Policy': [fetchPermissionPolicy],
      Developer: [fetchDebugSetting],
      About: [fetchVersion, fetchPlatform],
    };
    const details: Requests = {
      'Setup checklist': [fetchKeys, fetchSelectedModel, fetchAppSettings, fetchSkills, fetchUsagePricing, fetchAgents],
      'Model & API settings': [fetchApiKeyStatus, fetchModelLimits, fetchOllamaConfig],
      'API usage estimate': [fetchUsageDetails, fetchModelProviders, fetchAgents],
      Skills: [fetchUserSkillsDeps, fetchSkillCuratorHistory, fetchAgents],
      Plugins: [fetchVersion],
      Automations: [fetchAgents, fetchGatewayOverview],
      'Gateway & Security': [fetchGateway, fetchAgents],
      'Messaging Connector Extensions': [fetchGateway, fetchAgents],
      'App Connector Extensions': [fetchAgents, async () => setAutomationInfo(await accomplish.getAutomationInfo())],
      'Voice Wake + Talk Mode': [fetchPlatform],
      'Mobile node companions (pilot)': [fetchAutomations],
      Agents: [fetchAppSettings, fetchSelectedModel, fetchModelProviders, fetchSkillAssistantModel, fetchOllamaConfig, fetchAutomations, fetchWorkboardProjects, () => refreshAlwaysOnStatus()],
      'Memory (User Context)': [fetchAppSettings],
      'Runtime Hooks': [fetchRuntimeHooks],
      'Permission Policy': [fetchAgents],
    };
    const pending = new Map<() => Promise<unknown>, Promise<unknown>>();
    const activated = new Set<string>();
    return (heading, summaryOnly = false) => {
      const key = summaryOnly ? `summary:${heading}` : heading;
      if (activated.has(key)) return;
      activated.add(key);
      const requests = [...(summaries[heading] ?? []), ...(summaryOnly ? [] : details[heading] ?? [])];
      if (!requests.length) return;
      const data = requests.map(request => {
        let result = pending.get(request);
        if (!result) {
          result = request();
          pending.set(request, result);
        }
        return result;
      });
      void Promise.allSettled(data).then(() => {
        availableSectionSummaries.add(heading);
        refreshSectionSummaries(version => version + 1);
      });
    };
  }, [open, loadAgents, activeAgentId, availableSectionSummaries, refreshAppConnectorExtensions, refreshGatewayConnectorExtensions]);

  useEffect(() => {
    if (settingsMode === 'basic') loadSettingsSection('Setup checklist');
  }, [settingsMode, loadSettingsSection]);

  useEffect(() => {
    const query = deferredSettingsSectionQuery.trim().toLowerCase();
    const headings = Object.keys(SETTINGS_SECTION_VISUALS);
    if (!open || !query || headings.some(heading => heading.toLowerCase() === query)) return;
    // Search also matches saved values, such as a custom workspace path or agent name.
    const timer = window.setTimeout(() => {
      headings.forEach(heading => loadSettingsSection(heading, true));
    }, 350);
    return () => window.clearTimeout(timer);
  }, [open, deferredSettingsSectionQuery, loadSettingsSection]);

  const permissionPolicyLoaded = availableSectionSummaries.has('Permission Policy');
  useEffect(() => {
    if (open && permissionPolicyLoaded) {
      void refreshPermissionPolicyOpenCodePreview(permissionPolicyPreviewTargetAgentId);
    }
  }, [open, permissionPolicyLoaded, permissionPolicyPreviewTargetAgentId]);

  const saveRuntimeHooks = async () => {
    const accomplish = getAccomplish();
    setRuntimeHooksSaving(true);
    setRuntimeHooksError(null);
    setRuntimeHooksStatus(null);
    try {
      const currentHooksText = runtimeHooksTextRef.current?.value ?? runtimeHooksText;
      setRuntimeHooksText(currentHooksText);
      const result = await accomplish.saveRuntimeHooks(currentHooksText);
      setRuntimeHooksPath(result.path);
      setRuntimeHooksHookCount(result.hookCount);
      const refreshed = await accomplish.getRuntimeHooks();
      const refreshedText = (refreshed as { raw?: string })?.raw || currentHooksText;
      setRuntimeHooksText(refreshedText);
      setSavedRuntimeHooksSnapshot(refreshedText);
      if (runtimeHooksTextRef.current) {
        runtimeHooksTextRef.current.value = refreshedText;
      }
      setRuntimeHooksStatus(`Saved ${result.hookCount} hook${result.hookCount === 1 ? '' : 's'}.`);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to save runtime hooks.';
      setRuntimeHooksError(message);
    } finally {
      setRuntimeHooksSaving(false);
    }
  };

  const refreshAlwaysOnStatus = async () => {
    const accomplish = getAccomplish();
    setAlwaysOnStatusLoading(true);
    try {
      const [status, deliveries] = await Promise.all([
        accomplish.getAlwaysOnStatus(),
        accomplish.listConnectorDeliveries({ limit: 12 }),
      ]);
      setAlwaysOnStatus(status);
      setConnectorDeliveries(Array.isArray(deliveries?.deliveries) ? deliveries.deliveries : []);
    } catch (err) {
      console.error('Failed to load always-on status:', err);
    } finally {
      setAlwaysOnStatusLoading(false);
    }
  };

  const revertRuntimeHooksChanges = () => {
    setRuntimeHooksText(savedRuntimeHooksSnapshot);
    if (runtimeHooksTextRef.current) {
      runtimeHooksTextRef.current.value = savedRuntimeHooksSnapshot;
    }
    setRuntimeHooksError(null);
    setRuntimeHooksStatus('Reverted unsaved runtime hook changes.');
  };

  const refreshRuntimeHookDiagnostics = async () => {
    const accomplish = getAccomplish();
    setRuntimeHookDiagnosticsLoading(true);
    try {
      const state = await accomplish.getRuntimeHookDiagnostics();
      setRuntimeHookDiagnostics(Array.isArray(state.entries) ? state.entries : []);
    } catch (err) {
      console.error('Failed to refresh runtime hook diagnostics:', err);
      setRuntimeHooksError('Unable to load runtime hook diagnostics.');
    } finally {
      setRuntimeHookDiagnosticsLoading(false);
    }
  };

  const clearRuntimeHookDiagnostics = async () => {
    const accomplish = getAccomplish();
    setRuntimeHookDiagnosticsLoading(true);
    try {
      await accomplish.clearRuntimeHookDiagnostics();
      setRuntimeHookDiagnostics([]);
    } catch (err) {
      console.error('Failed to clear runtime hook diagnostics:', err);
      setRuntimeHooksError('Unable to clear runtime hook diagnostics.');
    } finally {
      setRuntimeHookDiagnosticsLoading(false);
    }
  };

  const savePermissionPolicy = async () => {
    const accomplish = getAccomplish();
    setPermissionPolicySaving(true);
    setPermissionPolicyError(null);
    setPermissionPolicyStatus(null);
    try {
      const allowedToolNamesText = permissionPolicyAllowedToolNamesRef.current?.value ?? permissionPolicyAllowedToolNames;
      const blockedToolNamesText = permissionPolicyBlockedToolNamesRef.current?.value ?? permissionPolicyBlockedToolNames;
      const auditMaxEntriesText = permissionPolicyAuditMaxEntriesRef.current?.value ?? permissionPolicyAuditMaxEntries;
      const limit = Number(auditMaxEntriesText);
      if (!Number.isInteger(limit) || limit < 10 || limit > 1000) {
        setPermissionPolicyError('In Decision log, enter a maximum of 10 to 1,000 audit entries.');
        return;
      }
      setPermissionPolicyAllowedToolNames(allowedToolNamesText);
      setPermissionPolicyBlockedToolNames(blockedToolNamesText);
      setPermissionPolicyAuditMaxEntries(auditMaxEntriesText);
      const settings: PermissionPolicySettings = {
        file: {
          allowWorkspaceWritesWithoutPrompt: permissionPolicyAllowWorkspaceWritesWithoutPrompt,
          allowTaskScopedAllowAll: permissionPolicyAllowTaskScopedAllowAll,
          defaultDecision: permissionPolicyFileDefaultDecision,
        },
        runtime: {
          defaultToolDecision: permissionPolicyRuntimeDefaultToolDecision,
          defaultQuestionDecision: permissionPolicyRuntimeDefaultQuestionDecision,
          allowedToolNames: parseAllowlist(allowedToolNamesText),
          blockedToolNames: parseAllowlist(blockedToolNamesText),
        },
        audit: {
          maxEntries: limit,
        },
      };
      const saved = await accomplish.setPermissionPolicySettings(settings);
      const savedAllowedToolNamesText = formatAllowlist(saved.runtime.allowedToolNames);
      const savedBlockedToolNamesText = formatAllowlist(saved.runtime.blockedToolNames);
      const savedAuditMaxEntriesText = String(saved.audit.maxEntries);
      setPermissionPolicyAllowWorkspaceWritesWithoutPrompt(saved.file.allowWorkspaceWritesWithoutPrompt);
      setPermissionPolicyAllowTaskScopedAllowAll(saved.file.allowTaskScopedAllowAll);
      setPermissionPolicyFileDefaultDecision(saved.file.defaultDecision);
      setPermissionPolicyRuntimeDefaultToolDecision(saved.runtime.defaultToolDecision);
      setPermissionPolicyRuntimeDefaultQuestionDecision(saved.runtime.defaultQuestionDecision);
      setPermissionPolicyAllowedToolNames(savedAllowedToolNamesText);
      setPermissionPolicyBlockedToolNames(savedBlockedToolNamesText);
      setPermissionPolicyAuditMaxEntries(savedAuditMaxEntriesText);
      if (permissionPolicyAllowedToolNamesRef.current) {
        permissionPolicyAllowedToolNamesRef.current.value = savedAllowedToolNamesText;
      }
      if (permissionPolicyBlockedToolNamesRef.current) {
        permissionPolicyBlockedToolNamesRef.current.value = savedBlockedToolNamesText;
      }
      if (permissionPolicyAuditMaxEntriesRef.current) {
        permissionPolicyAuditMaxEntriesRef.current.value = savedAuditMaxEntriesText;
      }
      setSavedPermissionPolicySnapshot(
        createPermissionPolicySnapshot({
          allowWorkspaceWritesWithoutPrompt: saved.file.allowWorkspaceWritesWithoutPrompt,
          allowTaskScopedAllowAll: saved.file.allowTaskScopedAllowAll,
          fileDefaultDecision: saved.file.defaultDecision,
          runtimeDefaultToolDecision: saved.runtime.defaultToolDecision,
          runtimeDefaultQuestionDecision: saved.runtime.defaultQuestionDecision,
          allowedToolNamesText: savedAllowedToolNamesText,
          blockedToolNamesText: savedBlockedToolNamesText,
          auditMaxEntries: savedAuditMaxEntriesText,
        })
      );
      const auditState = await accomplish.getPermissionPolicyAudit();
      setPermissionPolicyAuditEntries(Array.isArray(auditState.entries) ? auditState.entries : []);
      await refreshPermissionPolicyOpenCodePreview(permissionPolicyPreviewTargetAgentId);
      setPermissionPolicyStatus('Permission policy saved.');
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to save permission policy.';
      setPermissionPolicyError(message);
    } finally {
      setPermissionPolicySaving(false);
    }
  };

  const revertPermissionPolicyChanges = () => {
    try {
      const saved = JSON.parse(savedPermissionPolicySnapshot) as {
        file?: {
          allowWorkspaceWritesWithoutPrompt?: boolean;
          allowTaskScopedAllowAll?: boolean;
          defaultDecision?: PermissionPolicyAction;
        };
        runtime?: {
          defaultToolDecision?: PermissionPolicyAction;
          defaultQuestionDecision?: PermissionPolicyAction;
          allowedToolNames?: string[];
          blockedToolNames?: string[];
        };
        audit?: {
          maxEntries?: number;
        };
      };
      setPermissionPolicyAllowWorkspaceWritesWithoutPrompt(saved.file?.allowWorkspaceWritesWithoutPrompt !== false);
      setPermissionPolicyAllowTaskScopedAllowAll(saved.file?.allowTaskScopedAllowAll !== false);
      setPermissionPolicyFileDefaultDecision(saved.file?.defaultDecision ?? 'prompt');
      setPermissionPolicyRuntimeDefaultToolDecision(saved.runtime?.defaultToolDecision ?? 'prompt');
      setPermissionPolicyRuntimeDefaultQuestionDecision(saved.runtime?.defaultQuestionDecision ?? 'prompt');
      const allowedToolNamesText = formatAllowlist(saved.runtime?.allowedToolNames || []);
      const blockedToolNamesText = formatAllowlist(saved.runtime?.blockedToolNames || []);
      const auditMaxEntriesText = String(saved.audit?.maxEntries ?? 200);
      setPermissionPolicyAllowedToolNames(allowedToolNamesText);
      setPermissionPolicyBlockedToolNames(blockedToolNamesText);
      setPermissionPolicyAuditMaxEntries(auditMaxEntriesText);
      if (permissionPolicyAllowedToolNamesRef.current) {
        permissionPolicyAllowedToolNamesRef.current.value = allowedToolNamesText;
      }
      if (permissionPolicyBlockedToolNamesRef.current) {
        permissionPolicyBlockedToolNamesRef.current.value = blockedToolNamesText;
      }
      if (permissionPolicyAuditMaxEntriesRef.current) {
        permissionPolicyAuditMaxEntriesRef.current.value = auditMaxEntriesText;
      }
      setPermissionPolicyError(null);
      setPermissionPolicyStatus('Reverted unsaved permission policy changes.');
    } catch (err) {
      console.error('Failed to revert permission policy changes:', err);
      setPermissionPolicyError('Unable to revert permission policy changes.');
    }
  };

  const refreshPermissionPolicyAudit = async () => {
    const accomplish = getAccomplish();
    setPermissionPolicyAuditLoading(true);
    try {
      const state = await accomplish.getPermissionPolicyAudit();
      setPermissionPolicyAuditEntries(Array.isArray(state.entries) ? state.entries : []);
    } catch (err) {
      console.error('Failed to refresh permission policy audit:', err);
      setPermissionPolicyError('Unable to load permission policy audit.');
    } finally {
      setPermissionPolicyAuditLoading(false);
    }
  };

  const clearPermissionPolicyAudit = async () => {
    const accomplish = getAccomplish();
    setPermissionPolicyAuditLoading(true);
    try {
      await accomplish.clearPermissionPolicyAudit();
      setPermissionPolicyAuditEntries([]);
      setPermissionPolicyStatus('Permission policy audit cleared.');
    } catch (err) {
      console.error('Failed to clear permission policy audit:', err);
      setPermissionPolicyError('Unable to clear permission policy audit.');
    } finally {
      setPermissionPolicyAuditLoading(false);
    }
  };

  const refreshPermissionPolicyOpenCodePreview = async (agentId?: string | null) => {
    const accomplish = getAccomplish();
    setPermissionPolicyOpenCodePreviewLoading(true);
    try {
      const preview = await accomplish.getOpenCodePermissionPreview(agentId || undefined);
      setPermissionPolicyOpenCodePreview(preview);
    } catch (err) {
      console.error('Failed to refresh OpenCode permission preview:', err);
      setPermissionPolicyError('Unable to load OpenCode permission preview.');
    } finally {
      setPermissionPolicyOpenCodePreviewLoading(false);
    }
  };

  const filteredRuntimeHookDiagnostics = useMemo(() => {
    const query = deferredRuntimeHookDiagnosticsQuery.trim().toLowerCase();
    return runtimeHookDiagnostics.filter((entry) => {
      if (runtimeHookDiagnosticsFilter === 'blocked' && entry.ok) return false;
      if (runtimeHookDiagnosticsFilter === 'matched' && entry.matchedHookIds.length === 0) return false;
      if (!query) return true;
      const haystack = [
        entry.event,
        entry.agentId,
        entry.taskId,
        entry.toolName,
        entry.source,
        entry.blockReason,
        ...(entry.notes || []),
        ...entry.matchedHookIds,
        entry.inputPreview,
        entry.outputPreview,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(query);
    });
  }, [deferredRuntimeHookDiagnosticsQuery, runtimeHookDiagnostics, runtimeHookDiagnosticsFilter]);

  useEffect(() => {
    setAuditDisplayLimit(12);
  }, [deferredPermissionPolicyAuditQuery, permissionPolicyAuditDecisionFilter, permissionPolicyAuditOriginFilter, permissionPolicyAuditEntries]);

  const filteredPermissionPolicyAuditEntries = useMemo(() => {
    const query = deferredPermissionPolicyAuditQuery.trim().toLowerCase();
    return permissionPolicyAuditEntries.filter((entry) => {
      if (permissionPolicyAuditOriginFilter !== 'all' && entry.origin !== permissionPolicyAuditOriginFilter) {
        return false;
      }
      if (permissionPolicyAuditDecisionFilter !== 'all' && entry.decision.action !== permissionPolicyAuditDecisionFilter) {
        return false;
      }
      if (!query) return true;
      const haystack = [
        entry.origin,
        entry.agentId,
        entry.requestType,
        entry.toolName,
        entry.fileOperation,
        entry.filePath,
        entry.targetPath,
        entry.question,
        entry.taskId,
        entry.decision.action,
        entry.decision.source,
        entry.decision.reason,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(query);
    });
  }, [
    permissionPolicyAuditDecisionFilter,
    permissionPolicyAuditEntries,
    permissionPolicyAuditOriginFilter,
    deferredPermissionPolicyAuditQuery,
  ]);

  const permissionPolicyAllowedToolNameSet = useMemo(
    () => new Set(parseAllowlist(permissionPolicyAllowedToolNames)),
    [permissionPolicyAllowedToolNames]
  );
  const permissionPolicyBlockedToolNameSet = useMemo(
    () => new Set(parseAllowlist(permissionPolicyBlockedToolNames)),
    [permissionPolicyBlockedToolNames]
  );
  const agentPermissionAllowedToolNameSet = useMemo(
    () => new Set(parseAllowlist(agentPermissionAllowedToolNames)),
    [agentPermissionAllowedToolNames]
  );
  const agentPermissionBlockedToolNameSet = useMemo(
    () => new Set(parseAllowlist(agentPermissionBlockedToolNames)),
    [agentPermissionBlockedToolNames]
  );

  const agentExecutorPolicyConflicts = useMemo(() => {
    if (!agentPermissionProfileEnabled) {
      return [] as Array<{
        ruleName: string;
        rule: string;
        globalDecision: ListedToolDecision;
        agentDecision: ListedToolDecision;
      }>;
    }

    return AGENT_EXECUTOR_OVERRIDE_RULES.flatMap((rule) => {
      const globalDecision = getListedToolDecisionFromSets(
        rule.name,
        permissionPolicyAllowedToolNameSet,
        permissionPolicyBlockedToolNameSet
      );
      const agentDecision = getListedToolDecisionFromSets(
        rule.name,
        agentPermissionAllowedToolNameSet,
        agentPermissionBlockedToolNameSet
      );

      if (
        globalDecision === 'default'
        || agentDecision === 'default'
        || globalDecision === agentDecision
      ) {
        return [];
      }

      return [{
        ruleName: rule.name,
        rule: rule.label,
        globalDecision,
        agentDecision,
      }];
    });
  }, [
    agentPermissionAllowedToolNameSet,
    agentPermissionBlockedToolNameSet,
    agentPermissionProfileEnabled,
    permissionPolicyAllowedToolNameSet,
    permissionPolicyBlockedToolNameSet,
  ]);

  const globalExecutorListConflicts = useMemo(() => {
    return GLOBAL_EXECUTOR_BUILTIN_RULES.flatMap((rule) => (
      permissionPolicyAllowedToolNameSet.has(rule.name) && permissionPolicyBlockedToolNameSet.has(rule.name)
        ? [{
            ruleName: rule.name,
            rule: rule.label,
          }]
        : []
    ));
  }, [permissionPolicyAllowedToolNameSet, permissionPolicyBlockedToolNameSet]);

  const applyAgentExecutorOverrideDecision = (
    toolName: string,
    decision: ListedToolDecision
  ) => {
    const next = setListedToolDecision(
      toolName,
      decision,
      agentPermissionAllowedToolNames,
      agentPermissionBlockedToolNames
    );
    setAgentPermissionAllowedToolNames(next.allowed);
    setAgentPermissionBlockedToolNames(next.blocked);
    if (agentPermissionAllowedToolNamesRef.current) {
      agentPermissionAllowedToolNamesRef.current.value = next.allowed;
    }
    if (agentPermissionBlockedToolNamesRef.current) {
      agentPermissionBlockedToolNamesRef.current.value = next.blocked;
    }
  };

  const applyGlobalExecutorBuiltInDecision = (
    toolName: string,
    decision: ListedToolDecision
  ) => {
    const next = setListedToolDecision(
      toolName,
      decision,
      permissionPolicyAllowedToolNames,
      permissionPolicyBlockedToolNames
    );
    setPermissionPolicyAllowedToolNames(next.allowed);
    setPermissionPolicyBlockedToolNames(next.blocked);
    if (permissionPolicyAllowedToolNamesRef.current) {
      permissionPolicyAllowedToolNamesRef.current.value = next.allowed;
    }
    if (permissionPolicyBlockedToolNamesRef.current) {
      permissionPolicyBlockedToolNamesRef.current.value = next.blocked;
    }
    setPermissionPolicyStatus(null);
  };

  const getCurrentGlobalExecutorBuiltInDecision = (toolName: string): ListedToolDecision => {
    const explicit = getListedToolDecisionFromSets(
      toolName,
      permissionPolicyAllowedToolNameSet,
      permissionPolicyBlockedToolNameSet
    );
    if (explicit !== 'default') {
      return explicit;
    }
    if (toolName === 'edit') {
      return isRendererHardReadOnlyPolicy(
        permissionPolicyAllowWorkspaceWritesWithoutPrompt,
        permissionPolicyAllowTaskScopedAllowAll,
        permissionPolicyFileDefaultDecision
      ) ? 'deny' : 'default';
    }
    return (
      permissionPolicyRuntimeDefaultToolDecision === 'deny'
      && RUNTIME_DEFAULT_DENY_EXECUTOR_BUILTINS.has(toolName)
    )
      ? 'deny'
      : 'default';
  };

  const getCurrentAgentExecutorBuiltInState = (
    toolName: string
  ): { decision: ListedToolDecision; source: 'inherit' | 'override' } => {
    const agentDecision = getListedToolDecisionFromSets(
      toolName,
      agentPermissionAllowedToolNameSet,
      agentPermissionBlockedToolNameSet
    );
    if (agentDecision !== 'default') {
      return {
        decision: agentDecision,
        source: 'override',
      };
    }
    return {
      decision: getCurrentGlobalExecutorBuiltInDecision(toolName),
      source: 'inherit',
    };
  };

  const getGlobalExecutorDefaultReason = (toolName: string): string | null => {
    const selectedDecision = getListedToolDecisionFromSets(
      toolName,
      permissionPolicyAllowedToolNameSet,
      permissionPolicyBlockedToolNameSet
    );
    if (selectedDecision !== 'default') {
      return null;
    }
    if (
      toolName === 'edit'
      && isRendererHardReadOnlyPolicy(
        permissionPolicyAllowWorkspaceWritesWithoutPrompt,
        permissionPolicyAllowTaskScopedAllowAll,
        permissionPolicyFileDefaultDecision
      )
    ) {
      return 'Effective because the current file policy is fully read-only.';
    }
    if (
      permissionPolicyRuntimeDefaultToolDecision === 'deny'
      && RUNTIME_DEFAULT_DENY_EXECUTOR_BUILTINS.has(toolName)
    ) {
      return 'Effective because the global default tool decision is set to deny.';
    }
    return null;
  };

  const getAgentExecutorDefaultReason = (toolName: string): string | null => {
    const selectedDecision = getListedToolDecisionFromSets(
      toolName,
      agentPermissionAllowedToolNameSet,
      agentPermissionBlockedToolNameSet
    );
    if (selectedDecision !== 'default') {
      return null;
    }
    const globalSelectedDecision = getListedToolDecisionFromSets(
      toolName,
      permissionPolicyAllowedToolNameSet,
      permissionPolicyBlockedToolNameSet
    );
    if (globalSelectedDecision !== 'default') {
      return null;
    }
    if (
      toolName === 'edit'
      && isRendererHardReadOnlyPolicy(
        permissionPolicyAllowWorkspaceWritesWithoutPrompt,
        permissionPolicyAllowTaskScopedAllowAll,
        permissionPolicyFileDefaultDecision
      )
    ) {
      return 'Effective because this agent inherits a globally read-only file policy.';
    }
    if (
      permissionPolicyRuntimeDefaultToolDecision === 'deny'
      && RUNTIME_DEFAULT_DENY_EXECUTOR_BUILTINS.has(toolName)
    ) {
      return 'Effective because this agent inherits the global default tool decision of deny.';
    }
    return null;
  };

  const globalExecutorDecisionSummary = useMemo(() => {
    const summary = { allow: 0, deny: 0, default: 0 };
    for (const rule of GLOBAL_EXECUTOR_BUILTIN_RULES) {
      const decision = getCurrentGlobalExecutorBuiltInDecision(rule.name);
      if (decision === 'allow' || decision === 'deny') {
        summary[decision] += 1;
      } else {
        summary.default += 1;
      }
    }
    return summary;
  }, [
    permissionPolicyAllowedToolNameSet,
    permissionPolicyAllowTaskScopedAllowAll,
    permissionPolicyAllowWorkspaceWritesWithoutPrompt,
    permissionPolicyBlockedToolNameSet,
    permissionPolicyFileDefaultDecision,
    permissionPolicyRuntimeDefaultToolDecision,
  ]);

  const agentExecutorDecisionSummary = useMemo(() => {
    const summary = {
      allow: 0,
      deny: 0,
      default: 0,
      inherit: 0,
      override: 0,
    };
    for (const rule of AGENT_EXECUTOR_OVERRIDE_RULES) {
      const state = getCurrentAgentExecutorBuiltInState(rule.name);
      if (state.decision === 'allow' || state.decision === 'deny') {
        summary[state.decision] += 1;
      } else {
        summary.default += 1;
      }
      summary[state.source] += 1;
    }
    return summary;
  }, [
    agentPermissionAllowedToolNameSet,
    agentPermissionBlockedToolNameSet,
    permissionPolicyAllowedToolNameSet,
    permissionPolicyAllowTaskScopedAllowAll,
    permissionPolicyAllowWorkspaceWritesWithoutPrompt,
    permissionPolicyBlockedToolNameSet,
    permissionPolicyFileDefaultDecision,
    permissionPolicyRuntimeDefaultToolDecision,
  ]);

  const permissionPolicyHasUnsavedChanges = useMemo(
    () => createPermissionPolicySnapshot({
      allowWorkspaceWritesWithoutPrompt: permissionPolicyAllowWorkspaceWritesWithoutPrompt,
      allowTaskScopedAllowAll: permissionPolicyAllowTaskScopedAllowAll,
      fileDefaultDecision: permissionPolicyFileDefaultDecision,
      runtimeDefaultToolDecision: permissionPolicyRuntimeDefaultToolDecision,
      runtimeDefaultQuestionDecision: permissionPolicyRuntimeDefaultQuestionDecision,
      allowedToolNamesText: permissionPolicyAllowedToolNames,
      blockedToolNamesText: permissionPolicyBlockedToolNames,
      auditMaxEntries: permissionPolicyAuditMaxEntries,
    }) !== savedPermissionPolicySnapshot,
    [
      permissionPolicyAllowTaskScopedAllowAll,
      permissionPolicyAllowWorkspaceWritesWithoutPrompt,
      permissionPolicyAllowedToolNames,
      permissionPolicyAuditMaxEntries,
      permissionPolicyBlockedToolNames,
      permissionPolicyFileDefaultDecision,
      permissionPolicyRuntimeDefaultQuestionDecision,
      permissionPolicyRuntimeDefaultToolDecision,
      savedPermissionPolicySnapshot,
    ]
  );

  const runtimeHooksHasUnsavedChanges = useMemo(
    () => runtimeHooksText !== savedRuntimeHooksSnapshot,
    [runtimeHooksText, savedRuntimeHooksSnapshot]
  );

  const skillAssistantModelHasUnsavedChanges = useMemo(
    () => createSkillAssistantModelSnapshot({
      enabled: skillAssistantModelOverrideEnabled,
      provider: skillAssistantModelProvider,
      modelId: skillAssistantModelId,
      baseUrl: skillAssistantModelBaseUrl,
    }) !== savedSkillAssistantModelSnapshot,
    [
      savedSkillAssistantModelSnapshot,
      skillAssistantModelBaseUrl,
      skillAssistantModelId,
      skillAssistantModelOverrideEnabled,
      skillAssistantModelProvider,
    ]
  );

  const modelLimitsHasUnsavedChanges = useMemo(
    () => createModelLimitsSnapshot(modelLimitOverrides, modelLimitsEdits) !== savedModelLimitsSnapshot,
    [modelLimitOverrides, modelLimitsEdits, savedModelLimitsSnapshot]
  );

  const modelLimitsHasPendingSave = useMemo(
    () => Object.values(modelLimitsSaving).some(Boolean),
    [modelLimitsSaving]
  );

  const agentPermissionProfileHasUnsavedChanges = useMemo(
    () => createAgentPermissionProfileSnapshot({
      enabled: agentPermissionProfileEnabled,
      fileAllowWorkspaceWritesWithoutPrompt: agentPermissionFileAllowWorkspaceWritesWithoutPrompt,
      fileAllowTaskScopedAllowAll: agentPermissionFileAllowTaskScopedAllowAll,
      fileDefaultDecision: agentPermissionFileDefaultDecision,
      runtimeDefaultToolDecision: agentPermissionRuntimeDefaultToolDecision,
      runtimeDefaultQuestionDecision: agentPermissionRuntimeDefaultQuestionDecision,
      allowedToolNamesText: agentPermissionAllowedToolNames,
      blockedToolNamesText: agentPermissionBlockedToolNames,
    }) !== savedAgentPermissionProfileSnapshot,
    [
      agentPermissionAllowedToolNames,
      agentPermissionBlockedToolNames,
      agentPermissionFileAllowTaskScopedAllowAll,
      agentPermissionFileAllowWorkspaceWritesWithoutPrompt,
      agentPermissionFileDefaultDecision,
      agentPermissionProfileEnabled,
      agentPermissionRuntimeDefaultQuestionDecision,
      agentPermissionRuntimeDefaultToolDecision,
      savedAgentPermissionProfileSnapshot,
    ]
  );

  const parsedRuntimeHooksState = useMemo(() => {
    try {
      const parsed = JSON.parse(deferredRuntimeHooksText);
      const hooks = Array.isArray(parsed)
        ? parsed
        : (parsed && typeof parsed === 'object' && Array.isArray((parsed as { hooks?: unknown[] }).hooks)
          ? (parsed as { hooks: unknown[] }).hooks
          : []);
      return {
        error: null as string | null,
        hooks: hooks.filter((entry): entry is Record<string, unknown> => Boolean(entry) && typeof entry === 'object' && !Array.isArray(entry)),
      };
    } catch (error) {
      return {
        error: error instanceof Error ? error.message : 'Invalid JSON',
        hooks: [] as Array<Record<string, unknown>>,
      };
    }
  }, [deferredRuntimeHooksText]);

  const updateRuntimeHooksJson = (updater: (hooks: Array<Record<string, unknown>>) => Array<Record<string, unknown>>) => {
    if (parsedRuntimeHooksState.error) return;
    const nextHooks = updater(parsedRuntimeHooksState.hooks);
    const nextText = `${JSON.stringify({ hooks: nextHooks }, null, 2)}\n`;
    setRuntimeHooksText(nextText);
    if (runtimeHooksTextRef.current) {
      runtimeHooksTextRef.current.value = nextText;
    }
    setRuntimeHooksStatus(null);
  };

  const toggleRuntimeHookEnabled = (hookId: string) => {
    updateRuntimeHooksJson((hooks) =>
      hooks.map((hook) =>
        String(hook.id || '') === hookId
          ? { ...hook, enabled: hook.enabled === false ? true : false }
          : hook
      )
    );
  };

  const removeRuntimeHook = (hookId: string) => {
    updateRuntimeHooksJson((hooks) => hooks.filter((hook) => String(hook.id || '') !== hookId));
  };

  const addRuntimeHookTemplate = () => {
    const nextId = `hook_${Date.now()}`;
    updateRuntimeHooksJson((hooks) => [
      ...hooks,
      {
        id: nextId,
        event: 'before_task_dispatch',
        enabled: true,
        action: 'record_note',
        noteText: 'New runtime hook note',
      },
    ]);
  };

  useEffect(() => {
    if (gatewayBindingAgentId) return;
    setGatewayBindingAgentId(activeAgentId || defaultAgentId || 'main');
  }, [gatewayBindingAgentId, activeAgentId, defaultAgentId]);

  useEffect(() => {
    if (skillAssistantModelOverrideEnabled) return;
    applySkillAssistantModelForm(selectedModel ?? AGENT_FALLBACK_MODEL);
  }, [skillAssistantModelOverrideEnabled, selectedModel, modelProviders, ollamaModels]);

  const handleDebugToggle = async () => {
    const accomplish = getAccomplish();
    const newValue = !debugMode;
    setDebugMode(newValue);
    analytics.trackToggleDebugMode(newValue);
    try {
      await accomplish.setDebugMode(newValue);
    } catch (err) {
      console.error('Failed to save debug setting:', err);
      setDebugMode(!newValue);
    }
  };

  const handleModelChange = async (fullId: string) => {
    const accomplish = getAccomplish();
    const allModels = modelProviders.flatMap((p) => p.models);
    const model = allModels.find((m) => m.fullId === fullId);
    if (model) {
      analytics.trackSelectModel(model.displayName);
      const newSelection: SelectedModel = {
        provider: model.provider,
        model: model.fullId,
      };
      const previousSelection = selectedModel;
      setSelectedModel(newSelection);
      setModelStatusMessage(null);
      try {
        await accomplish.setSelectedModel(newSelection);
        emitSelectedModelChanged(newSelection);
        setModelStatusMessage(`Model updated to ${settingsModelLabel(model)}`);
      } catch (err) {
        console.error('Failed to save model selection:', err);
        setSelectedModel(previousSelection);
        emitSelectedModelChanged(previousSelection);
        setModelStatusMessage('Unable to save model selection.');
      }
    }
  };

  const handleSpeedModeChange = async (mode: 'fast' | 'balanced' | 'deep') => {
    const accomplish = getAccomplish();
    setAgentSpeedMode(mode);
    setAgentSpeedModeSaving(true);
    try {
      await accomplish.setAgentSpeedMode(mode);
      setModelStatusMessage(`Speed mode updated to ${mode}`);
    } catch (err) {
      console.error('Failed to save speed mode:', err);
      // Revert from persisted app settings
      try {
        const settings = await accomplish.getAppSettings();
        setAgentSpeedMode(
          settings?.agentSpeedMode === 'deep'
            ? 'deep'
            : settings?.agentSpeedMode === 'balanced'
              ? 'balanced'
              : 'fast'
        );
      } catch {
        // ignore revert failure
      }
    } finally {
      setAgentSpeedModeSaving(false);
    }
  };

  const openModelLimits = () => {
    const edits: Record<string, string> = {};
    for (const provider of modelProviders) {
      for (const model of provider.models) {
        const override = modelLimitOverrides[model.fullId]?.contextWindowTokens;
        edits[model.fullId] = typeof override === 'number' ? String(override) : '';
      }
    }
    setModelLimitsError(null);
    setModelLimitsStatus(null);
    setModelLimitsEdits(edits);
    Object.entries(edits).forEach(([fullId, value]) => {
      if (modelLimitsEditInputRefs.current[fullId]) {
        modelLimitsEditInputRefs.current[fullId]!.value = value;
      }
    });
    setModelLimitsOpen(true);
  };

  const commitModelLimitDraft = (fullId: string, value: string) => {
    setModelLimitsEdits((prev) => {
      if (prev[fullId] === value) return prev;
      return { ...prev, [fullId]: value };
    });
  };

  const registerModelLimitInput = (fullId: string, element: HTMLInputElement | null) => {
    modelLimitsEditInputRefs.current[fullId] = element;
  };

  const saveModelLimit = async (fullId: string, draftValue?: string) => {
    const accomplish = getAccomplish();
    setModelLimitsSaving((prev) => ({ ...prev, [fullId]: true }));
    setModelLimitsError(null);
    setModelLimitsStatus(null);
    try {
      const raw = (draftValue ?? modelLimitsEdits[fullId] ?? modelLimitsEditInputRefs.current[fullId]?.value ?? '').trim();
      setModelLimitsEdits((prev) => ({ ...prev, [fullId]: raw }));
      const contextWindowTokens = raw ? Number(raw) : null;
      await accomplish.setModelContextLimitOverride({ fullId, contextWindowTokens: raw ? contextWindowTokens : null });
      const res = await accomplish.getModelLimitOverrides();
      const overrides = (res && typeof res === 'object' && 'overrides' in res)
        ? ((res as { overrides: Record<string, { contextWindowTokens?: number }> }).overrides ?? {})
        : {};
      setModelLimitOverrides(overrides);
      setSavedModelLimitsSnapshot(createModelLimitsSnapshot(overrides));
      setModelLimitsStatus('Saved model context limit.');
    } catch (err) {
      console.error('Failed to save model limit:', err);
      setModelLimitsError(err instanceof Error ? err.message : 'Failed to save model context limit.');
    } finally {
      setModelLimitsSaving((prev) => ({ ...prev, [fullId]: false }));
    }
  };

  const resetModelLimit = async (fullId: string) => {
    const accomplish = getAccomplish();
    setModelLimitsSaving((prev) => ({ ...prev, [fullId]: true }));
    setModelLimitsError(null);
    setModelLimitsStatus(null);
    try {
      await accomplish.setModelContextLimitOverride({ fullId, contextWindowTokens: null });
      setModelLimitsEdits((prev) => ({ ...prev, [fullId]: '' }));
      if (modelLimitsEditInputRefs.current[fullId]) {
        modelLimitsEditInputRefs.current[fullId]!.value = '';
      }
      const res = await accomplish.getModelLimitOverrides();
      const overrides = (res && typeof res === 'object' && 'overrides' in res)
        ? ((res as { overrides: Record<string, { contextWindowTokens?: number }> }).overrides ?? {})
        : {};
      setModelLimitOverrides(overrides);
      setSavedModelLimitsSnapshot(createModelLimitsSnapshot(overrides));
      setModelLimitsStatus('Reset model context limit.');
    } catch (err) {
      console.error('Failed to reset model limit:', err);
      setModelLimitsError(err instanceof Error ? err.message : 'Failed to reset model context limit.');
    } finally {
      setModelLimitsSaving((prev) => ({ ...prev, [fullId]: false }));
    }
  };

  const revertModelLimitChanges = () => {
    const edits: Record<string, string> = {};
    for (const provider of modelProviders) {
      for (const model of provider.models) {
        const override = modelLimitOverrides[model.fullId]?.contextWindowTokens;
        edits[model.fullId] = typeof override === 'number' ? String(override) : '';
      }
    }
    setModelLimitsEdits(edits);
    Object.entries(edits).forEach(([fullId, value]) => {
      if (modelLimitsEditInputRefs.current[fullId]) {
        modelLimitsEditInputRefs.current[fullId]!.value = value;
      }
    });
    setModelLimitsError(null);
    setModelLimitsStatus('Reverted unsaved model context limit changes.');
  };

  const handleSaveApiKey = async () => {
    const accomplish = getAccomplish();
    const keyInput = apiKeyInputRef.current?.value ?? '';
    const trimmedKey = keyInput.trim();
    const currentProvider = apiKeyProviders.find((entry) => entry.id === provider);

    if (!currentProvider) {
      setError('Select a provider first.');
      return;
    }

    if (!trimmedKey) {
      setError('Please enter an API key.');
      return;
    }

    const keyFormat = KNOWN_API_KEY_FORMATS[provider];
    if (keyFormat && !trimmedKey.startsWith(keyFormat.prefix)) {
      setError(`Invalid API key format. Key should start with ${keyFormat.prefix}`);
      return;
    }

    setIsSaving(true);
    setError(null);
    setStatusMessage(null);

    try {
      // Validate first
      const validation = await accomplish.validateApiKeyForProvider(provider, trimmedKey);
      if (!validation.valid) {
        setError(validation.error || 'Invalid API key');
        setIsSaving(false);
        return;
      }

      const savedKey = await accomplish.addApiKey(provider, trimmedKey);
      analytics.trackSaveApiKey(currentProvider.name || provider);
      if (apiKeyInputRef.current) {
        apiKeyInputRef.current.value = '';
      }
      setStatusMessage(`${currentProvider.name || provider} API key saved securely.`);
      setSavedKeys((prev) => {
        const filtered = prev.filter((k) => k.provider !== savedKey.provider);
        return [...filtered, savedKey];
      });
      setApiKeyStatus((prev) => ({
        ...(prev || {}),
        [savedKey.provider]: { exists: true, prefix: savedKey.keyPrefix },
      }));
      onApiKeySaved?.();
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to save API key.';
      setError(message);
    } finally {
      setIsSaving(false);
    }
  };

  const handleDeleteApiKey = async (id: string, providerName: string) => {
    const accomplish = getAccomplish();
    const providerLabel = getProviderDisplayName(providerName);
    try {
      await accomplish.removeApiKey(id);
      setSavedKeys((prev) => prev.filter((k) => k.id !== id));
      setApiKeyStatus((prev) => ({
        ...(prev || {}),
        [providerName]: { exists: false },
      }));
      setStatusMessage(`${providerLabel} API key removed.`);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to remove API key.';
      setError(message);
    }
  };

  const renderSavedKeys = (visibleKeys: ApiKeyConfig[]) => visibleKeys.length > 0 && (
    <div className="mb-3">
      <h3 className="mb-3 text-sm font-medium text-foreground">Saved Keys</h3>
      <div className="space-y-2">
        {visibleKeys.map((key) => {
          const providerConfig = modelProviders.find((p) => p.id === key.provider);
          return (
            <div
              key={key.id}
              className="flex items-center justify-between rounded-xl border border-border bg-muted p-3.5"
            >
              <div className="flex items-center gap-3">
                <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary/10">
                  <span className="text-xs font-bold text-primary">
                    {providerConfig?.name.charAt(0) || key.provider.charAt(0).toUpperCase()}
                  </span>
                </div>
                <div>
                  <div className="text-sm font-medium text-foreground">
                    {providerConfig?.name || key.provider}
                  </div>
                  <div className="text-xs text-muted-foreground font-mono">
                    {key.keyPrefix}
                  </div>
                </div>
              </div>
              {keyToDelete === key.id ? (
                <div className="flex items-center gap-2">
                  <span className="text-xs text-muted-foreground">Are you sure?</span>
                  <button
                    onClick={() => {
                      handleDeleteApiKey(key.id, key.provider);
                      setKeyToDelete(null);
                    }}
                    className="rounded px-2 py-1 text-xs font-medium bg-destructive text-destructive-foreground hover:bg-destructive/90 transition-colors"
                  >
                    Yes
                  </button>
                  <button
                    onClick={() => setKeyToDelete(null)}
                    className="rounded px-2 py-1 text-xs font-medium bg-muted text-muted-foreground hover:bg-muted/80 transition-colors"
                  >
                    No
                  </button>
                </div>
              ) : (
                <ButtonTip text="Remove API key.">
                  <button
                    onClick={() => setKeyToDelete(key.id)}
                    aria-label="Remove API key"
                    title="Remove API key"
                    className="rounded-lg p-2 text-muted-foreground hover:bg-destructive/10 hover:text-destructive transition-colors duration-200 ease-accomplish"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </ButtonTip>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );

  const refreshProviderCatalog = async () => {
    const accomplish = getAccomplish();
    const [providers, customProviders, builtinOverrides] = await Promise.all([
      accomplish.listModelProviders(),
      accomplish.listCustomModelProviders(),
      accomplish.listBuiltinProviderModelOverrides(),
    ]);
    const providerList = Array.isArray(providers) && providers.length > 0 ? providers : DEFAULT_PROVIDERS;
    const customProviderList = Array.isArray(customProviders) ? customProviders : [];
    setModelProviders(providerList);
    setCustomModelProviders(customProviderList);
    setBuiltinProviderModelOverrides(builtinOverrides && typeof builtinOverrides === 'object' ? builtinOverrides : {});
    setProvider((prev) => {
      const existing = providerList.find((entry) => entry.id === prev && entry.requiresApiKey && entry.id !== 'ollama');
      if (existing) return prev;
      const firstCloud = providerList.find((entry) => entry.requiresApiKey && entry.id !== 'ollama');
      return firstCloud?.id || prev;
    });
  };

  const resetCustomProviderForm = () => {
    setEditingCustomProviderId(null);
    setCustomProviderId('');
    setCustomProviderName('');
    setCustomProviderBaseUrl('');
    setCustomProviderRequiresApiKey(true);
    setCustomProviderModelsText('');
    setCustomProviderError(null);
    setCustomProviderStatus(null);
    if (customProviderIdInputRef.current) customProviderIdInputRef.current.value = '';
    if (customProviderNameInputRef.current) customProviderNameInputRef.current.value = '';
    if (customProviderBaseUrlInputRef.current) customProviderBaseUrlInputRef.current.value = '';
    if (customProviderModelsTextRef.current) customProviderModelsTextRef.current.value = '';
  };

  const builtinExtendableProviders = useMemo(
    () => modelProviders.filter((entry) => (
      entry.id === 'anthropic'
      || entry.id === 'openai'
      || entry.id === 'google'
      || entry.id === 'xai'
    )),
    [modelProviders]
  );

  const resetBuiltinModelForm = () => {
    setEditingBuiltinModelKey(null);
    setBuiltinModelId('');
    setBuiltinModelName('');
    setBuiltinModelContextWindow('128000');
    setBuiltinModelMaxOutputTokens('4096');
    setBuiltinModelSupportsVision(true);
    setBuiltinModelError(null);
    setBuiltinModelStatus(null);
  };

  const handleSaveBuiltinProviderModel = async () => {
    const accomplish = getAccomplish();
    const providerId = builtinModelProviderId.trim().toLowerCase();
    const modelId = builtinModelId.trim();
    const displayName = builtinModelName.trim();
    const contextWindowText = builtinModelContextWindow.trim();
    const maxOutputText = builtinModelMaxOutputTokens.trim();

    setBuiltinModelError(null);
    setBuiltinModelStatus(null);

    if (!providerId) {
      setBuiltinModelError('Choose a built-in provider.');
      return;
    }
    if (!modelId) {
      setBuiltinModelError('Model id is required.');
      return;
    }
    const contextWindow = Number(contextWindowText || '128000');
    if (!Number.isFinite(contextWindow) || contextWindow <= 0) {
      setBuiltinModelError('Context window must be a positive number.');
      return;
    }
    const maxOutputTokens = Number(maxOutputText || '4096');
    if (!Number.isFinite(maxOutputTokens) || maxOutputTokens <= 0) {
      setBuiltinModelError('Max output tokens must be a positive number.');
      return;
    }

    setBuiltinModelSaving(true);
    try {
      const saved = await accomplish.upsertBuiltinProviderModel({
        providerId,
        model: {
          id: modelId,
          displayName: displayName || modelId,
          provider: providerId,
          fullId: `${providerId}/${modelId}`,
          contextWindow: Math.floor(contextWindow),
          maxOutputTokens: Math.floor(maxOutputTokens),
          supportsVision: builtinModelSupportsVision,
        },
      });
      await refreshProviderCatalog();
      resetBuiltinModelForm();
      setBuiltinModelStatus(`${saved.displayName || saved.id} added to ${getProviderDisplayName(providerId)}.`);
    } catch (err) {
      setBuiltinModelError(err instanceof Error ? err.message : 'Failed to save model.');
    } finally {
      setBuiltinModelSaving(false);
    }
  };

  const handleEditBuiltinProviderModel = (providerId: string, model: ModelConfig) => {
    setBuiltinModelProviderId(providerId);
    setEditingBuiltinModelKey(`${providerId}:${model.id}`);
    setBuiltinModelId(model.id);
    setBuiltinModelName(model.displayName || model.id);
    setBuiltinModelContextWindow(String(model.contextWindow || 128000));
    setBuiltinModelMaxOutputTokens(String(model.maxOutputTokens || 4096));
    setBuiltinModelSupportsVision(model.supportsVision === true);
    setBuiltinModelError(null);
    setBuiltinModelStatus(null);
  };

  const handleDeleteBuiltinProviderModel = async (providerId: string, modelId: string) => {
    const accomplish = getAccomplish();
    const key = `${providerId}:${modelId}`;
    setDeletingBuiltinModelKey(key);
    setBuiltinModelError(null);
    setBuiltinModelStatus(null);
    try {
      await accomplish.deleteBuiltinProviderModel({ providerId, modelId });
      await refreshProviderCatalog();
      if (editingBuiltinModelKey === key) resetBuiltinModelForm();
      setBuiltinModelStatus('Added model removed.');
    } catch (err) {
      setBuiltinModelError(err instanceof Error ? err.message : 'Failed to remove model.');
    } finally {
      setDeletingBuiltinModelKey(null);
    }
  };

  const customProviderModelValidation = useMemo(() => {
    const providerId = customProviderId.trim().toLowerCase() || 'custom';
    return validateCustomProviderModels(providerId, customProviderModelsText);
  }, [customProviderId, customProviderModelsText]);
  const hasCustomProviderModelInput = customProviderModelsText.trim().length > 0;

  const customProviderVisionRows = useMemo(
    () =>
      customProviderModelsText
        .split(/\r?\n/g)
        .map((rawLine, lineIndex) => {
          const trimmed = rawLine.trim();
          if (!trimmed) return null;
          const parts = trimmed.split('|').map((part) => part.trim());
          const modelId = parts[0] || `line-${lineIndex + 1}`;
          const displayName = parts[1] || modelId;
          return {
            lineIndex,
            lineNumber: lineIndex + 1,
            modelLabel: `${displayName} (${modelId})`,
            supportsVision: parts[4]?.toLowerCase() === 'true',
          };
        })
        .filter(
          (
            row
          ): row is {
            lineIndex: number;
            lineNumber: number;
            modelLabel: string;
            supportsVision: boolean;
          } => row !== null
        ),
    [customProviderModelsText]
  );

  const toggleCustomProviderModelVision = (lineIndex: number, enabled: boolean) => {
    setCustomProviderModelsText((prev) => {
      const lines = prev.split(/\r?\n/g);
      if (lineIndex < 0 || lineIndex >= lines.length) return prev;
      const parts = lines[lineIndex].split('|').map((part) => part.trim());
      if (!parts[0]) return prev;
      while (parts.length < 5) parts.push('');
      if (parts.length > 5) parts.length = 5;
      if (!parts[1]) parts[1] = parts[0];
      if (!parts[2]) parts[2] = '128000';
      if (!parts[3]) parts[3] = '4096';
      parts[4] = enabled ? 'true' : 'false';
      lines[lineIndex] = parts.join('|');
      const next = lines.join('\n');
      if (customProviderModelsTextRef.current) {
        customProviderModelsTextRef.current.value = next;
      }
      return next;
    });
  };

  const handleSaveCustomProvider = async () => {
    const accomplish = getAccomplish();
    const idInput = customProviderIdInputRef.current?.value ?? customProviderId;
    const nameInput = customProviderNameInputRef.current?.value ?? customProviderName;
    const baseUrlInput = customProviderBaseUrlInputRef.current?.value ?? customProviderBaseUrl;
    const modelsInput = customProviderModelsTextRef.current?.value ?? customProviderModelsText;
    const id = idInput.trim().toLowerCase();
    const name = nameInput.trim();
    const baseUrl = baseUrlInput.trim();
    setCustomProviderId(idInput);
    setCustomProviderName(nameInput);
    setCustomProviderBaseUrl(baseUrlInput);
    setCustomProviderModelsText(modelsInput);

    setCustomProviderError(null);
    setCustomProviderStatus(null);

    if (!id) {
      setCustomProviderError('Provider id is required.');
      return;
    }
    if (!CUSTOM_PROVIDER_ID_RE.test(id)) {
      setCustomProviderError('Provider id must be 1-64 chars and contain only letters, numbers, _ or -.');
      return;
    }
    if (editingCustomProviderId && editingCustomProviderId !== id) {
      setCustomProviderError('Provider id cannot be changed while editing.');
      return;
    }
    if (!baseUrl) {
      setCustomProviderError('Base URL is required.');
      return;
    }

    let models: ProviderConfig['models'];
    try {
      models = parseCustomProviderModels(id, modelsInput);
    } catch (err) {
      setCustomProviderError(err instanceof Error ? err.message : 'Invalid model list.');
      return;
    }

    setCustomProviderSaving(true);
    try {
      await accomplish.upsertCustomModelProvider({
        id,
        name: name || id,
        requiresApiKey: customProviderRequiresApiKey,
        baseUrl,
        models,
        ...(editingCustomProviderId && { replaceModels: true }),
      });
      await refreshProviderCatalog();
      setCustomProviderStatus(`${name || id} provider saved.`);
      if (customProviderRequiresApiKey) {
        setKeyEditorOpen(false);
        setProvider(id);
      }
      if (!editingCustomProviderId) {
        setCustomProviderId('');
        setCustomProviderName('');
        setCustomProviderBaseUrl('');
        setCustomProviderRequiresApiKey(true);
        setCustomProviderModelsText('');
        if (customProviderIdInputRef.current) customProviderIdInputRef.current.value = '';
        if (customProviderNameInputRef.current) customProviderNameInputRef.current.value = '';
        if (customProviderBaseUrlInputRef.current) customProviderBaseUrlInputRef.current.value = '';
        if (customProviderModelsTextRef.current) customProviderModelsTextRef.current.value = '';
      }
    } catch (err) {
      setCustomProviderError(err instanceof Error ? err.message : 'Failed to save provider.');
    } finally {
      setCustomProviderSaving(false);
    }
  };

  const handleEditCustomProvider = (providerConfig: ProviderConfig) => {
    setEditingCustomProviderId(providerConfig.id);
    setCustomProviderId(providerConfig.id);
    setCustomProviderName(providerConfig.name || providerConfig.id);
    setCustomProviderBaseUrl(providerConfig.baseUrl || '');
    setCustomProviderRequiresApiKey(providerConfig.requiresApiKey !== false);
    setCustomProviderModelsText(
      (providerConfig.models || [])
        .map((model) => {
          const contextWindow =
            typeof model.contextWindow === 'number' && Number.isFinite(model.contextWindow) && model.contextWindow > 0
              ? Math.floor(model.contextWindow)
              : 128000;
          const maxOutputTokens =
            typeof model.maxOutputTokens === 'number' &&
            Number.isFinite(model.maxOutputTokens) &&
            model.maxOutputTokens > 0
              ? Math.floor(model.maxOutputTokens)
              : 4096;
          const parts = [
            model.id,
            model.displayName || model.id,
            String(contextWindow),
            String(maxOutputTokens),
            model.supportsVision === true ? 'true' : 'false',
          ];
          return parts.join('|');
        })
        .join('\n')
    );
    const modelText = (providerConfig.models || [])
      .map((model) => {
        const contextWindow =
          typeof model.contextWindow === 'number' && Number.isFinite(model.contextWindow) && model.contextWindow > 0
            ? Math.floor(model.contextWindow)
            : 128000;
        const maxOutputTokens =
          typeof model.maxOutputTokens === 'number' &&
          Number.isFinite(model.maxOutputTokens) &&
          model.maxOutputTokens > 0
            ? Math.floor(model.maxOutputTokens)
            : 4096;
        const parts = [
          model.id,
          model.displayName || model.id,
          String(contextWindow),
          String(maxOutputTokens),
          model.supportsVision === true ? 'true' : 'false',
        ];
        return parts.join('|');
      })
      .join('\n');
    if (customProviderIdInputRef.current) customProviderIdInputRef.current.value = providerConfig.id;
    if (customProviderNameInputRef.current) customProviderNameInputRef.current.value = providerConfig.name || providerConfig.id;
    if (customProviderBaseUrlInputRef.current) customProviderBaseUrlInputRef.current.value = providerConfig.baseUrl || '';
    if (customProviderModelsTextRef.current) customProviderModelsTextRef.current.value = modelText;
    setCustomProviderError(null);
    setCustomProviderStatus(null);
  };

  const handleDeleteCustomProvider = async (providerId: string) => {
    const accomplish = getAccomplish();
    setDeletingCustomProviderId(providerId);
    setCustomProviderError(null);
    setCustomProviderStatus(null);
    try {
      await accomplish.deleteCustomModelProvider(providerId);
      await refreshProviderCatalog();
      if (editingCustomProviderId === providerId) {
        resetCustomProviderForm();
      }
      setCustomProviderStatus(`${getProviderDisplayName(providerId)} provider removed.`);
    } catch (err) {
      setCustomProviderError(err instanceof Error ? err.message : 'Failed to remove provider.');
    } finally {
      setDeletingCustomProviderId(null);
    }
  };

  const handleTestOllama = async () => {
    const accomplish = getAccomplish();
    setTestingOllama(true);
    setOllamaError(null);
    setOllamaConnected(false);
    setOllamaModels([]);

    try {
      const result = await accomplish.testOllamaConnection(ollamaUrl);
      if (result.success && result.models) {
        setOllamaConnected(true);
        setOllamaModels(result.models);
        setModelProviders((prev) => mergeOllamaProviderIntoCatalog(prev, ollamaUrl, result.models ?? []));
        if (result.models.length > 0) {
          const preferredModelId = stripOllamaModelPrefix(
            isOllamaSelectedModel(selectedModel) ? (selectedModel?.model ?? '') : selectedOllamaModel
          );
          const preferredModel = result.models.find((model) => (
            stripOllamaModelPrefix(model.id).toLowerCase() === preferredModelId.toLowerCase()
          ));
          setSelectedOllamaModel(preferredModel?.id ?? result.models[0].id);
        }
      } else {
        setOllamaError(result.error || 'Connection failed');
      }
    } catch (err) {
      setOllamaError(err instanceof Error ? err.message : 'Connection failed');
    } finally {
      setTestingOllama(false);
    }
  };

  const handleOllamaToolModeChange = async (mode: OllamaToolMode) => {
    const accomplish = getAccomplish();
    setOllamaToolMode(mode);
    setOllamaError(null);
    try {
      const existing = await accomplish.getOllamaConfig();
      const baseUrl = (existing?.baseUrl || ollamaUrl || 'http://localhost:11434').trim();
      const models = ollamaModels.length > 0 ? ollamaModels : (existing?.models ?? []);
      await accomplish.setOllamaConfig({
        baseUrl,
        enabled: existing?.enabled ?? ollamaConnected ?? models.length > 0,
        lastValidated: existing?.lastValidated,
        models,
        toolMode: mode,
      });
      setModelStatusMessage(`Local model capabilities updated to ${OLLAMA_TOOL_MODE_OPTIONS.find((option) => option.value === mode)?.label ?? mode}.`);
    } catch (err) {
      setOllamaError(err instanceof Error ? err.message : 'Failed to save local model capabilities.');
      try {
        const existing = await accomplish.getOllamaConfig();
        setOllamaToolMode(normalizeOllamaToolModeForUi(existing?.toolMode));
      } catch {
        setOllamaToolMode('off');
      }
    }
  };

  const handleSaveOllama = async () => {
    const accomplish = getAccomplish();
    setSavingOllama(true);

    try {
      const selectedOllamaModelId = stripOllamaModelPrefix(selectedOllamaModel);
      const newSelection: SelectedModel = {
        provider: 'ollama',
        model: `ollama/${selectedOllamaModelId}`,
        baseUrl: ollamaUrl,
      };

      // Save the Ollama config
      await accomplish.setOllamaConfig({
        baseUrl: ollamaUrl,
        enabled: true,
        lastValidated: Date.now(),
        models: ollamaModels,  // Include discovered models
        toolMode: ollamaToolMode,
      });

      // Set as selected model
      await accomplish.setSelectedModel(newSelection);

      setSelectedModel(newSelection);

      await loadAgents();
      const currentAgents = useAgentStore.getState().agents;
      const ollamaPinnedAgents = currentAgents.filter((agent) => isOllamaSelectedModel(agent.selectedModel));
      for (const agent of ollamaPinnedAgents) {
        await upsertAgent(createAgentModelUpdate(agent, newSelection));
      }
      emitSelectedModelChanged(newSelection);

      const providers = await accomplish.listModelProviders();
      setModelProviders(Array.isArray(providers) && providers.length > 0 ? providers : DEFAULT_PROVIDERS);
      setModelStatusMessage(
        ollamaPinnedAgents.length > 0
          ? `Model updated to ${selectedOllamaModelId} and synced ${ollamaPinnedAgents.length} Ollama agent${ollamaPinnedAgents.length === 1 ? '' : 's'}.`
          : `Model updated to ${selectedOllamaModelId}`
      );
    } catch (err) {
      setOllamaError(err instanceof Error ? err.message : 'Failed to save');
    } finally {
      setSavingOllama(false);
    }
  };

  const refreshSkills = async () => {
    const accomplish = getAccomplish();
    setLoadingSkills(true);
    try {
      const status = await accomplish.getSkillsStatus();
      setSkillsStatus(status);
      setSkillsError(null);
    } catch (err) {
      console.error('Failed to fetch skills:', err);
      setSkillsError('Unable to load skills status.');
    } finally {
      setLoadingSkills(false);
    }
  };

  const refreshPlugins = async () => {
    const accomplish = getAccomplish();
    setPluginsLoading(true);
    try {
      const [state, diagnosticsState] = await Promise.all([
        accomplish.listPlugins(),
        accomplish.getPluginDiagnostics(),
      ]);
      setPluginRegistryState(state);
      setPluginDiagnostics(Array.isArray(diagnosticsState?.diagnostics) ? diagnosticsState.diagnostics : []);
      setPluginDiagnosticsHistory(Array.isArray(diagnosticsState?.history) ? diagnosticsState.history : []);
      setPluginsError(null);
      setPluginsStatus(null);
      notifyPluginCommandsChanged();
    } catch (err) {
      console.error('Failed to refresh plugins:', err);
      setPluginsError('Unable to load plugins.');
    } finally {
      setPluginsLoading(false);
    }
  };

  const handleClearPluginDiagnosticsHistory = async () => {
    const accomplish = getAccomplish();
    setPluginsError(null);
    setPluginsStatus(null);
    try {
      await accomplish.clearPluginDiagnosticsHistory();
      const diagnosticsState = await accomplish.getPluginDiagnostics();
      setPluginDiagnostics(Array.isArray(diagnosticsState?.diagnostics) ? diagnosticsState.diagnostics : []);
      setPluginDiagnosticsHistory(Array.isArray(diagnosticsState?.history) ? diagnosticsState.history : []);
      setPluginsStatus('Cleared plugin registration activity history.');
    } catch (err) {
      console.error('Failed to clear plugin diagnostics history:', err);
      setPluginsError(err instanceof Error ? err.message : 'Unable to clear plugin registration activity history.');
    }
  };

  const handleSetPluginEnabled = async (plugin: PluginRecord, enabled: boolean) => {
    const accomplish = getAccomplish();
    setPluginToggleSaving((prev) => ({ ...prev, [plugin.id]: true }));
    setPluginsError(null);
    setPluginsStatus(null);
    try {
      await accomplish.setPluginEnabled(plugin.id, enabled);
      await refreshPlugins();
      setPluginsStatus(`${plugin.manifest?.name || plugin.id} ${enabled ? 'enabled' : 'disabled'}.`);
    } catch (err) {
      console.error('Failed to update plugin state:', err);
      setPluginsError(err instanceof Error ? err.message : 'Unable to update plugin state.');
    } finally {
      setPluginToggleSaving((prev) => ({ ...prev, [plugin.id]: false }));
    }
  };

  const handleInstallPlugin = async () => {
    const accomplish = getAccomplish();
    setPluginsError(null);
    setPluginsStatus(null);
    const sourceDir = await accomplish.selectFolder();
    if (!sourceDir) return;

    setInstallingPlugin(true);
    try {
      const plugin = await accomplish.installPluginFromDirectory(sourceDir);
      await refreshPlugins();
      setPluginsStatus(`Installed plugin: ${plugin.manifest?.name || plugin.id}.`);
    } catch (err) {
      console.error('Failed to install plugin:', err);
      setPluginsError(err instanceof Error ? err.message : 'Unable to install plugin.');
    } finally {
      setInstallingPlugin(false);
    }
  };

  const handleOpenManagedPluginsRoot = async () => {
    const accomplish = getAccomplish();
    setPluginsError(null);
    setPluginsStatus(null);
    try {
      const result = await accomplish.openManagedPluginsRoot();
      if (!result.ok) {
        setPluginsError(result.error || 'Unable to open managed plugins folder.');
        return;
      }
      setPluginsStatus(`Opened managed plugins folder: ${result.path}`);
    } catch (err) {
      console.error('Failed to open managed plugins folder:', err);
      setPluginsError(err instanceof Error ? err.message : 'Unable to open managed plugins folder.');
    }
  };

  const handleUninstallPlugin = async () => {
    const accomplish = getAccomplish();
    if (!pluginPendingUninstall) return;
    const plugin = pluginPendingUninstall;
    setUninstallingPluginId(plugin.id);
    setPluginsError(null);
    setPluginsStatus(null);
    try {
      await accomplish.uninstallPlugin(plugin.id);
      await refreshPlugins();
      setPluginsStatus(`Uninstalled plugin: ${plugin.manifest?.name || plugin.id}.`);
      setPluginPendingUninstall(null);
    } catch (err) {
      console.error('Failed to uninstall plugin:', err);
      setPluginsError(err instanceof Error ? err.message : 'Unable to uninstall plugin.');
    } finally {
      setUninstallingPluginId(null);
    }
  };

  const openPluginCommandPreview = (
    plugin: PluginRecord,
    diagnostics: PluginDiagnosticsRecord | undefined,
    command: PluginDiagnosticsRecord['commands'][number]
  ) => {
    setPluginPreviewDialog({
      title: `/${command.command}`,
      subtitle: `${plugin.manifest?.name || plugin.id} command preview`,
      body: JSON.stringify({
        pluginId: plugin.id,
        title: command.title,
        description: command.description,
        group: command.group,
        intent: command.intent,
        aliases: command.aliases || [],
        keywords: command.keywords || [],
        visibility: command.visibility || ['global'],
        action: command.action,
        registrationState: diagnostics?.registrationState || 'disabled',
      }, null, 2),
    });
  };

  const openPluginToolPreview = (
    plugin: PluginRecord,
    diagnostics: PluginDiagnosticsRecord | undefined,
    tool: PluginDiagnosticsRecord['tools'][number]
  ) => {
    setPluginPreviewDialog({
      title: tool.name,
      subtitle: `${plugin.manifest?.name || plugin.id} tool schema`,
      body: JSON.stringify({
        pluginId: plugin.id,
        description: tool.description,
        action: tool.action,
        defaults: tool.defaults || {},
        inputSchema: tool.inputSchema || { type: 'object', properties: {} },
        registrationState: diagnostics?.registrationState || 'disabled',
      }, null, 2),
    });
  };

  const openPluginHelpDocPreview = (
    plugin: PluginRecord,
    diagnostics: PluginDiagnosticsRecord | undefined,
    helpDoc: PluginDiagnosticsRecord['helpDocs'][number]
  ) => {
    setPluginPreviewDialog({
      title: helpDoc.title,
      subtitle: `${plugin.manifest?.name || plugin.id} help doc preview`,
      body: JSON.stringify({
        pluginId: plugin.id,
        helpDocId: helpDoc.id,
        file: helpDoc.file,
        description: helpDoc.description,
        registrationState: diagnostics?.registrationState || 'disabled',
      }, null, 2),
    });
  };

  const refreshUserSkills = async () => {
    const accomplish = getAccomplish();
    setLoadingUserSkills(true);
    try {
      const report = await accomplish.listUserSkills(activeAgentId);
      setUserSkillsReport(report as unknown as UserSkillsReport);
      setUserSkillsError(null);
    } catch (err) {
      console.error('Failed to fetch user skills:', err);
      setUserSkillsError('Unable to load user skills.');
    } finally {
      setLoadingUserSkills(false);
    }
  };

  const refreshUserSkillsDeps = async () => {
    const accomplish = getAccomplish();
    setLoadingUserSkillsDeps(true);
    try {
      const report = await accomplish.getUserSkillsDependencyStatus(activeAgentId);
      setUserSkillsDepsReport(report as unknown as UserSkillDependencyStatusReport);
      setUserSkillsDepsError(null);
    } catch (err) {
      console.error('Failed to fetch user skill dependencies:', err);
      setUserSkillsDepsError('Unable to load user skill dependency status.');
    } finally {
      setLoadingUserSkillsDeps(false);
    }
  };

  const refreshSkillCuratorHistory = async () => {
    const accomplish = getAccomplish();
    setLoadingSkillCuratorHistory(true);
    setSkillCuratorError(null);
    try {
      const response = await accomplish.listUserSkillCuratorHistory();
      setSkillCuratorHistory(Array.isArray(response?.runs) ? response.runs : []);
    } catch (err) {
      console.error('Failed to fetch skill curator history:', err);
      setSkillCuratorError('Unable to load skill learning history.');
    } finally {
      setLoadingSkillCuratorHistory(false);
    }
  };

  const getUserSkillKey = (skill: UserSkillEntry): string => {
    const envelope = skill.metadata?.opendeskmate || skill.metadata?.clawdbot;
    const key = String(envelope?.skillKey || '').trim();
    return key || skill.id;
  };

  const toConfigurableUserSkill = (skill: UserSkillEntry): UserSkillDependencyStatusEntry => ({
    ...skill,
    skillKey: getUserSkillKey(skill),
    always: false,
    disabled: false,
    eligible: true,
    missing: {
      bins: [],
      anyBins: [],
      env: [],
      config: [],
      os: [],
    },
    install: [],
  });

  const skillAssistantTargets = useMemo<Array<{
    value: string;
    id: string;
    name: string;
    source: 'managed' | 'workspace' | 'bundled' | 'extra';
    skillKey?: string;
  }>>(() => {
    const byKey = new Map<string, {
      value: string;
      id: string;
      name: string;
      source: 'managed' | 'workspace' | 'bundled' | 'extra';
      skillKey?: string;
    }>();
    const depSkills = userSkillsDepsReport?.skills || [];
    for (const skill of depSkills) {
      const value = `${skill.source}:${skill.id}`;
      byKey.set(value, {
        value,
        id: skill.id,
        name: skill.name,
        source: skill.source,
        skillKey: skill.skillKey,
      });
    }
    const plainSkills = userSkillsReport?.skills || [];
    for (const skill of plainSkills) {
      const value = `${skill.source}:${skill.id}`;
      if (byKey.has(value)) continue;
      byKey.set(value, {
        value,
        id: skill.id,
        name: skill.name,
        source: skill.source,
        skillKey: getUserSkillKey(skill),
      });
    }
    return Array.from(byKey.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [userSkillsDepsReport, userSkillsReport]);

  const getSkillVisibilityLabel = (skill: UserSkillEntry): string => {
    const scope = skill.visibilityScope || 'all';
    if (scope === 'all') {
      return 'Shared with all agents';
    }
    if (scope === 'selected') {
      const count = skill.visibilitySharedWithAgentIds?.length || 0;
      return count > 0 ? `Shared with ${count} selected agent${count === 1 ? '' : 's'}` : 'Shared with selected agents';
    }
    const ownerAgentId = skill.visibilityOwnerAgentId || '';
    const ownerName = ownerAgentId
      ? (agents.find((agent) => agent.id === ownerAgentId)?.name || ownerAgentId)
      : 'Owner agent';
    return `Private to ${ownerName}`;
  };

  const getSkillAccessAgentNames = (skill: UserSkillEntry): string[] => {
    const resolveAgentName = (agentId: string): string =>
      agents.find((agent) => agent.id === agentId)?.name || agentId;

    const scope = skill.visibilityScope || 'all';
    if (scope === 'all') {
      return agents.map((agent) => agent.name);
    }

    const ownerAgentId = (skill.visibilityOwnerAgentId || '').trim();
    const ownerName = ownerAgentId ? resolveAgentName(ownerAgentId) : '';

    if (scope === 'private') {
      return ownerName ? [ownerName] : [];
    }

    const shared = (skill.visibilitySharedWithAgentIds || [])
      .map((agentId) => resolveAgentName(agentId))
      .filter(Boolean);

    return ownerName ? [ownerName, ...shared] : shared;
  };

  const getSkillAccessLabel = (skill: UserSkillEntry): string => {
    const names = getSkillAccessAgentNames(skill);
    if (!names.length) {
      return 'Agents with access: none';
    }
    return `Agents with access: ${names.join(', ')}`;
  };

  const getSkillLearningMetadata = (skill: UserSkillEntry): {
    sourceTaskId?: string;
    confidence?: number;
    reason?: string;
  } => {
    const automation = skill.metadata?.opendeskmate?.automation || skill.metadata?.clawdbot?.automation;
    return {
      sourceTaskId: skill.manifest?.lastChange?.sourceTaskId || automation?.sourceTaskId,
      confidence: skill.manifest?.lastChange?.confidence ?? automation?.confidence,
      reason: skill.manifest?.lastChange?.reason || automation?.reason || automation?.reasons?.[0],
    };
  };

  const skillsWithRollbackVersions = useMemo(
    () => (userSkillsReport?.skills || [])
      .filter((skill) => skill.editable && (skill.manifest?.versions?.length || 0) > 0)
      .sort((a, b) => String(b.manifest?.updatedAt || '').localeCompare(String(a.manifest?.updatedAt || ''))),
    [userSkillsReport]
  );

  const handleRunUserSkillCurator = async () => {
    const accomplish = getAccomplish();
    setRunningSkillCurator(true);
    setSkillCuratorError(null);
    try {
      const run = await accomplish.runUserSkillCurator({ agentId: activeAgentId, dryRun: false });
      setSkillCuratorHistory((current) => [run, ...current.filter((entry) => entry.id !== run.id)].slice(0, 50));
      await refreshUserSkills();
      await refreshUserSkillsDeps();
    } catch (err) {
      console.error('Failed to run skill curator:', err);
      setSkillCuratorError(err instanceof Error ? err.message : 'Unable to run skill curator.');
    } finally {
      setRunningSkillCurator(false);
    }
  };

  const handleRollbackUserSkillToLatest = async (skill: UserSkillEntry) => {
    const versions = skill.manifest?.versions || [];
    const target = versions[versions.length - 1];
    if (!target) return;
    const ok = confirm(`Roll back ${skill.name} to version ${target.version}?`);
    if (!ok) return;

    const accomplish = getAccomplish();
    const key = `${skill.source}:${skill.id}`;
    setRollingBackUserSkill(key);
    setUserSkillsError(null);
    try {
      const result = await accomplish.rollbackUserSkill({
        skillId: skill.id,
        targetVersion: target.version,
        source: skill.source,
        agentId: activeAgentId,
      });
      if (!result.ok) {
        setUserSkillsError(result.message || 'Rollback failed.');
        return;
      }
      await refreshUserSkills();
      await refreshUserSkillsDeps();
      await refreshSkillCuratorHistory();
    } catch (err) {
      console.error('Failed to roll back user skill:', err);
      setUserSkillsError(err instanceof Error ? err.message : 'Failed to roll back skill.');
    } finally {
      setRollingBackUserSkill(null);
    }
  };

  const openShareUserSkill = (skill: UserSkillEntry) => {
    const scope = skill.visibilityScope || 'all';
    setSharingUserSkill(skill);
    setShareUserSkillScope(scope);
    setShareUserSkillAgentIds([...(skill.visibilitySharedWithAgentIds || [])]);
    setShareUserSkillError(null);
  };

  const toggleShareAgentId = (agentId: string, checked: boolean) => {
    setShareUserSkillAgentIds((current) => {
      const next = new Set(current);
      if (checked) {
        next.add(agentId);
      } else {
        next.delete(agentId);
      }
      return Array.from(next);
    });
  };

  const handleSaveShareUserSkill = async () => {
    if (!sharingUserSkill) return;
    const accomplish = getAccomplish();
    setSavingShareUserSkill(true);
    setShareUserSkillError(null);
    try {
      await accomplish.setUserSkillSharing({
        skillId: sharingUserSkill.id,
        source: sharingUserSkill.source,
        agentId: activeAgentId,
        scope: shareUserSkillScope,
        sharedWithAgentIds: shareUserSkillScope === 'selected' ? shareUserSkillAgentIds : [],
      });
      setSharingUserSkill(null);
      setShareUserSkillAgentIds([]);
      setShareUserSkillScope('private');
      await refreshUserSkills();
      await refreshUserSkillsDeps();
    } catch (err) {
      console.error('Failed to save user skill sharing:', err);
      setShareUserSkillError(err instanceof Error ? err.message : 'Failed to save sharing settings.');
    } finally {
      setSavingShareUserSkill(false);
    }
  };

  const openEditUserSkill = async (skill: UserSkillEntry) => {
    const accomplish = getAccomplish();
    setUserSkillsError(null);
    try {
      const res = await accomplish.readUserSkillFile({
        skillId: skill.id,
        relPath: 'SKILL.md',
        source: skill.source,
        agentId: activeAgentId,
      });
      setEditingUserSkill(skill);
      syncUserSkillTextFields({ editingContent: res.content || '' });
    } catch (err) {
      console.error('Failed to open skill:', err);
      setUserSkillsError('Failed to open skill file.');
    }
  };

  const openConfigureUserSkill = async (skill: UserSkillDependencyStatusEntry) => {
    const accomplish = getAccomplish();
    setUserSkillsDepsError(null);
    setConfiguringUserSkillError(null);
    try {
      const res = await accomplish.getUserSkillConfig({ skillKey: skill.skillKey });
      setConfiguringUserSkill(skill);
      syncUserSkillTextFields({ configuringJson: JSON.stringify(res.config || {}, null, 2) });
    } catch (err) {
      console.error('Failed to load user skill config:', err);
      setUserSkillsDepsError('Failed to load skill config.');
    }
  };

  const handleSaveUserSkillConfig = async () => {
    if (!configuringUserSkill) return;
    const accomplish = getAccomplish();
    setSavingUserSkillConfig(true);
    setConfiguringUserSkillError(null);
    try {
      const currentJson = readUserSkillTextFields().configuringJson;
      setConfiguringUserSkillJson(currentJson);
      const parsed = parseJson5ishObject(currentJson);
      await accomplish.setUserSkillConfig({ skillKey: configuringUserSkill.skillKey, config: parsed });
      setConfiguringUserSkill(null);
      syncUserSkillTextFields({ configuringJson: '' });
      await refreshUserSkillsDeps();
    } catch (err) {
      console.error('Failed to save user skill config:', err);
      setConfiguringUserSkillError(err instanceof Error ? err.message : 'Failed to save skill config.');
    } finally {
      setSavingUserSkillConfig(false);
    }
  };

  const handleInsertRequiredSkillConfig = () => {
    if (!configuringUserSkill) return;
    const requiredPaths = configuringUserSkill.requirements?.config || [];
    if (requiredPaths.length === 0) return;
    try {
      const currentJson = readUserSkillTextFields().configuringJson;
      const parsed = parseJson5ishObject(currentJson);
      for (const path of requiredPaths) {
        if (!path || path.startsWith('skills.')) continue;
        const existing = getLocalConfigPathValue(parsed, path);
        if (existing === undefined) {
          setLocalConfigPathValue(parsed, path, requiredConfigPlaceholder(path));
        }
      }
      syncUserSkillTextFields({ configuringJson: JSON.stringify(parsed, null, 2) });
      setConfiguringUserSkillError(null);
    } catch (err) {
      setConfiguringUserSkillError(err instanceof Error ? err.message : 'Invalid config JSON.');
    }
  };

  const configuringRequiredConfigPaths = useMemo<string[]>(
    () => configuringUserSkill?.requirements?.config || [],
    [configuringUserSkill]
  );

  const configuringRequiredConfigStatus = useMemo<Array<{ path: string; satisfied: boolean; localPath: boolean }>>(() => {
    if (!configuringUserSkill) return [];
    let parsed: Record<string, unknown> = {};
    try {
      parsed = parseJson5ishObject(configuringUserSkillJson);
    } catch {
      parsed = {};
    }
    return configuringRequiredConfigPaths.map((path: string) => {
      const raw = String(path || '').trim();
      const localPath = raw.length > 0 && !raw.startsWith('skills.');
      const value = localPath ? getLocalConfigPathValue(parsed, raw) : undefined;
      const satisfied = Boolean(value);
      return { path: raw, satisfied, localPath };
    });
  }, [configuringUserSkill, configuringRequiredConfigPaths, configuringUserSkillJson]);

  const openSkillAssistantDialog = (params?: {
    mode?: 'general' | 'configure' | 'edit';
    skill?: UserSkillEntry | UserSkillDependencyStatusEntry | null;
    draftContent?: string;
    question?: string;
  }) => {
    const mode = params?.mode || 'general';
    const skill = params?.skill || null;
    const targetValue = skill ? `${skill.source}:${skill.id}` : '';
    if (targetValue) {
      setSkillAssistantTargetValue(targetValue);
    } else if (!skillAssistantTargetValue && skillAssistantTargets.length > 0) {
      setSkillAssistantTargetValue(skillAssistantTargets[0].value);
    }
    setSkillAssistantMode(mode);
    setSkillAssistantDraftContent(params?.draftContent || '');
    setSkillAssistantQuestion(params?.question || '');
    setSkillAssistantAnswer('');
    setSkillAssistantError(null);
    setSkillAssistantFormVersion((prev) => prev + 1);
    setSkillAssistantOpen(true);
  };

  const handleAskSkillAssistant = async () => {
    const accomplish = getAccomplish();
    const modeRaw = (skillAssistantModeInputRef.current?.value || skillAssistantMode || 'general').trim().toLowerCase();
    const mode = (modeRaw === 'configure' || modeRaw === 'edit' ? modeRaw : 'general') as 'general' | 'configure' | 'edit';
    const targetValue = skillAssistantTargetInputRef.current?.value ?? skillAssistantTargetValue;
    const target = targetValue
      ? (skillAssistantTargets.find((entry) => entry.value === targetValue) || null)
      : null;
    const rawQuestion = skillAssistantQuestionInputRef.current?.value ?? skillAssistantQuestion;
    const question = rawQuestion.trim();
    if (!question) {
      setSkillAssistantError('Enter a question for Skill Assistant.');
      return;
    }
    setSkillAssistantLoading(true);
    setSkillAssistantError(null);
    try {
      setSkillAssistantMode(mode);
      setSkillAssistantTargetValue(targetValue);
      setSkillAssistantQuestion(rawQuestion);
      const res = await accomplish.askUserSkillAssistant({
        question,
        skillId: target?.id,
        source: target?.source,
        skillKey: target?.skillKey,
        mode,
        agentId: activeAgentId,
        draftContent: skillAssistantDraftContent || undefined,
      }) as UserSkillAssistantAskResponse;
      setSkillAssistantAnswer((res?.answer || '').trim() || 'No response returned.');
    } catch (err) {
      console.error('Failed to ask skill assistant:', err);
      setSkillAssistantError(err instanceof Error ? err.message : 'Failed to ask Skill Assistant.');
    } finally {
      setSkillAssistantLoading(false);
    }
  };

  const handleInstallUserSkillDep = async (skill: UserSkillDependencyStatusEntry, option: UserSkillInstallOption) => {
    const accomplish = getAccomplish();
    setInstallingUserSkillDep({ skillId: skill.id, installId: option.id });
    setUserSkillsDepsError(null);
    try {
      const result = await accomplish.installUserSkillDependency({
        skillId: skill.id,
        installId: option.id,
        source: skill.source,
        agentId: activeAgentId,
      });
      if (!result.ok) {
        setUserSkillsDepsError(result.message || 'Install failed.');
      } else {
        setStatusMessage(result.message || 'Installed.');
      }
      await refreshUserSkillsDeps();
    } catch (err) {
      console.error('Failed to install skill dependency:', err);
      setUserSkillsDepsError('Failed to run installer.');
    } finally {
      setInstallingUserSkillDep(null);
    }
  };

  const handleDeleteUserSkill = async () => {
    if (!deleteConfirmUserSkill) return;
    const accomplish = getAccomplish();
    setDeletingUserSkill(true);
    setUserSkillsError(null);
    setUserSkillsDepsError(null);
    try {
      const res = await accomplish.deleteUserSkill({
        skillId: deleteConfirmUserSkill.skillId,
        source: deleteConfirmUserSkill.source,
        agentId: activeAgentId,
      });
      if (!res.ok) {
        setUserSkillsError(res.message || 'Failed to delete skill.');
      } else {
        setStatusMessage(res.message || 'Deleted skill.');
      }
      setDeleteConfirmUserSkill(null);
      await refreshUserSkills();
      await refreshUserSkillsDeps();
    } catch (err) {
      console.error('Failed to delete user skill:', err);
      setUserSkillsError(err instanceof Error ? err.message : 'Failed to delete skill.');
    } finally {
      setDeletingUserSkill(false);
    }
  };

  const handleCreateUserSkill = async () => {
    const accomplish = getAccomplish();
    setUserSkillsError(null);
    const formValues = readUserSkillTextFields();
    const skillId = formValues.newSkillId.trim();
    if (!skillId) {
      setUserSkillsError('Skill ID is required.');
      return;
    }
    try {
      setSavingUserSkill(true);
      await accomplish.createUserSkill({
        skillId,
        name: formValues.newSkillName.trim() || undefined,
        description: formValues.newSkillDesc.trim() || undefined,
      });
      setCreatingUserSkill(false);
      syncUserSkillTextFields({
        newSkillId: '',
        newSkillName: '',
        newSkillDesc: '',
      });
      await refreshUserSkills();
      await refreshUserSkillsDeps();
      const created = (userSkillsReport?.skills || []).find((s) => s.id === skillId) || null;
      if (created) {
        await openEditUserSkill(created);
      }
    } catch (err) {
      console.error('Failed to create user skill:', err);
      setUserSkillsError(err instanceof Error ? err.message : 'Failed to create skill.');
    } finally {
      setSavingUserSkill(false);
    }
  };

  const handleSaveUserSkill = async () => {
    if (!editingUserSkill) return;
    const accomplish = getAccomplish();
    setUserSkillsError(null);
    setSavingUserSkill(true);
    try {
      const currentContent = readUserSkillTextFields().editingContent;
      setEditingUserSkillContent(currentContent);
      await accomplish.writeUserSkillFile({
        skillId: editingUserSkill.id,
        relPath: 'SKILL.md',
        content: currentContent,
        source: editingUserSkill.source,
        agentId: activeAgentId,
      });
      await refreshUserSkills();
      await refreshUserSkillsDeps();
      await refreshSkillCuratorHistory();
    } catch (err) {
      console.error('Failed to save user skill:', err);
      setUserSkillsError('Failed to save skill.');
    } finally {
      setSavingUserSkill(false);
    }
  };

  const resetImportZipState = async () => {
    const accomplish = getAccomplish();
    if (importZipSession) {
      try {
        await accomplish.cleanupUserSkillZipSession({ sessionId: importZipSession });
      } catch {
        // ignore
      }
    }
    setImportZipSession(null);
    setImportZipCandidates([]);
    setImportZipSelected(null);
    setImportZipDestId('');
    setImportZipOverwrite(false);
    setImportZipError(null);
    setImportZipInspecting(false);
    setImportZipInstalling(false);
    syncUserSkillTextFields({
      importZipUrl: '',
      importZipDestId: '',
    });
    setImportZipLocalPath(null);
    setImportZipMode('github');
  };

  const handlePickImportZipLocal = async () => {
    const accomplish = getAccomplish();
    setImportZipError(null);
    try {
      const files = await accomplish.selectFiles();
      const zip = files.find((p) => p.toLowerCase().endsWith('.zip')) || files[0] || null;
      if (!zip) return;
      setImportZipLocalPath(zip);
    } catch (err) {
      console.error('Failed to pick ZIP file:', err);
      setImportZipError('Failed to open file picker.');
    }
  };

  const handleInspectImportZip = async () => {
    const accomplish = getAccomplish();
    setImportZipError(null);
    setImportZipInspecting(true);
    try {
      const importUrl = readUserSkillTextFields().importZipUrl.trim();
      setImportZipUrl(importUrl);
      const payload =
        importZipMode === 'local'
          ? (importZipLocalPath ? { source: 'local', filePath: importZipLocalPath, agentId: activeAgentId } : null)
          : (importUrl ? { source: 'github', url: importUrl, agentId: activeAgentId } : null);

      if (!payload) {
        setImportZipError(importZipMode === 'local' ? 'Pick a .zip file.' : 'Enter a GitHub ZIP URL.');
        return;
      }

      const res = (await accomplish.inspectUserSkillZip(payload as any)) as UserSkillZipInspectResponse;
      setImportZipSession(res.sessionId);
      setImportZipCandidates(res.candidates || []);
      const first = (res.candidates || [])[0] || null;
      setImportZipSelected(first);
      syncUserSkillTextFields({ importZipDestId: first?.skillId || '' });
      if (res.message && (!res.candidates || res.candidates.length === 0)) {
        setImportZipError(res.message);
      } else if (res.message) {
        setStatusMessage(res.message);
      }
    } catch (err) {
      console.error('Failed to inspect ZIP:', err);
      setImportZipError(err instanceof Error ? err.message : 'Failed to inspect ZIP.');
    } finally {
      setImportZipInspecting(false);
    }
  };

  const handleInstallImportZip = async () => {
    const accomplish = getAccomplish();
    setImportZipError(null);
    if (!importZipSession || !importZipSelected) {
      setImportZipError('Inspect a ZIP and select a skill first.');
      return;
    }
    const dest = readUserSkillTextFields().importZipDestId.trim();
    if (!dest) {
      setImportZipError('Destination skill ID is required.');
      return;
    }
    setImportZipInstalling(true);
    try {
      const res = (await accomplish.installUserSkillFromZip({
        sessionId: importZipSession,
        relPath: importZipSelected.relPath,
        destSkillId: dest,
        overwrite: importZipOverwrite,
        agentId: activeAgentId,
      } as any)) as UserSkillZipInstallResult;

      if (!res.ok) {
        setImportZipError(res.message || 'Install failed.');
        return;
      }

      setStatusMessage(res.message || 'Installed.');
      await refreshUserSkills();
      await refreshUserSkillsDeps();
      setImportingUserSkillZip(false);
      await resetImportZipState();
    } catch (err) {
      console.error('Failed to install ZIP skill:', err);
      setImportZipError(err instanceof Error ? err.message : 'Install failed.');
    } finally {
      setImportZipInstalling(false);
    }
  };

  const handleInstallSkill = async (skillId: string) => {
    const accomplish = getAccomplish();
    setInstallingSkill(skillId);
    setSkillsError(null);
    try {
      await accomplish.installSkill(skillId);
      await refreshSkills();
    } catch (err) {
      console.error('Failed to install skill:', err);
      setSkillsError('Failed to install skill dependencies.');
    } finally {
      setInstallingSkill(null);
    }
  };

  const handleUninstallSkill = async (skillId: string) => {
    const accomplish = getAccomplish();
    setUninstallingSkill(skillId);
    setSkillsError(null);
    try {
      await accomplish.uninstallSkill(skillId);
      await refreshSkills();
    } catch (err) {
      console.error('Failed to uninstall skill:', err);
      setSkillsError('Failed to uninstall skill dependencies.');
    } finally {
      setUninstallingSkill(null);
    }
  };

  const handleInstallAllSkills = async () => {
    const accomplish = getAccomplish();
    setInstallingAll(true);
    setSkillsError(null);
    try {
      await accomplish.installAllSkills();
      await refreshSkills();
    } catch (err) {
      console.error('Failed to install all skills:', err);
      setSkillsError('Failed to install skill dependencies.');
    } finally {
      setInstallingAll(false);
    }
  };

  const handleRunInBackgroundToggle = async () => {
    const accomplish = getAccomplish();
    const nextValue = !runInBackground;
    setRunInBackgroundState(nextValue);
    setStartupSaving(true);
    try {
      await accomplish.setRunInBackground(nextValue);
    } catch (err) {
      console.error('Failed to save run-in-background setting:', err);
      setRunInBackgroundState(!nextValue);
    } finally {
      setStartupSaving(false);
    }
  };

  const handleLaunchAtLoginToggle = async () => {
    const accomplish = getAccomplish();
    const nextValue = !launchAtLogin;
    setLaunchAtLoginState(nextValue);
    setStartupSaving(true);
    try {
      await accomplish.setLaunchAtLogin(nextValue);
    } catch (err) {
      console.error('Failed to save launch-at-login setting:', err);
      setLaunchAtLoginState(!nextValue);
    } finally {
      setStartupSaving(false);
    }
  };

  const handleMobileNodesToggle = async () => {
    const accomplish = getAccomplish();
    const nextValue = !mobileNodesEnabled;
    setMobileNodesEnabledState(nextValue);
    setNodePairingError(null);
    try {
      await accomplish.setMobileNodesEnabled(nextValue);
      if (nextValue) {
        await refreshNodePairing();
      }
    } catch (err) {
      console.error('Failed to save mobile nodes setting:', err);
      setMobileNodesEnabledState(!nextValue);
      setNodePairingError('Unable to update mobile node setting.');
    }
  };

  const handleMobileNodesMaxPreviewChange = async (value: string) => {
    const accomplish = getAccomplish();
    const parsed = Number.parseInt(value, 10);
    if (!Number.isFinite(parsed)) return;
    const normalized = Math.max(1, Math.min(10, parsed));
    setMobileNodesMaxLivePreviewsState(normalized);
    try {
      const saved = await accomplish.setMobileNodesMaxLivePreviews(normalized);
      setMobileNodesMaxLivePreviewsState(saved);
    } catch (err) {
      console.error('Failed to save max live previews setting:', err);
      setNodePairingError('Unable to update live preview limit.');
    }
  };

  const handleMobileNodesNameBlur = async () => {
    const accomplish = getAccomplish();
    const nextDisplayName = mobileNodesDisplayNameInputRef.current?.value ?? mobileNodesDisplayName;
    setMobileNodesDisplayNameState(nextDisplayName);
    try {
      const saved = await accomplish.setMobileNodesDisplayName(nextDisplayName);
      setMobileNodesDisplayNameState(saved);
      if (mobileNodesDisplayNameInputRef.current) {
        mobileNodesDisplayNameInputRef.current.value = saved;
      }
    } catch (err) {
      console.error('Failed to save mobile nodes name:', err);
      setNodePairingError('Unable to save mobile node name.');
    }
  };

  const handleWebhookBindModeChange = async (mode: 'localhost' | 'all') => {
    const accomplish = getAccomplish();
    const nextMode = mode === 'all' ? 'all' : 'localhost';
    setWebhookBindModeState(nextMode);
    try {
      await accomplish.setWebhookBindMode(nextMode);
    } catch (err) {
      console.error('Failed to save webhook bind mode:', err);
      setWebhookBindModeState(webhookBindMode);
      setGatewayError('Unable to save the gateway bind address.');
    }
  };

  const handleSaveBrowserProfile = async () => {
    const accomplish = getAccomplish();
    const trimmed = (browserProfileInputRef.current?.value ?? browserProfile).trim() || 'default';
    setBrowserProfileSaving(true);
    try {
      const saved = await accomplish.setBrowserProfile(trimmed);
      setBrowserProfileState(saved);
      if (browserProfileInputRef.current) {
        browserProfileInputRef.current.value = saved;
      }
    } catch (err) {
      console.error('Failed to save browser profile:', err);
    } finally {
      setBrowserProfileSaving(false);
    }
  };

  const handleSelectWorkspace = async () => {
    const accomplish = getAccomplish();
    setWorkspaceSaving(true);
    try {
      const folder = await accomplish.selectFolder();
      if (!folder) return;
      const saved = await accomplish.setWorkspaceRoot(folder);
      setWorkspaceRootState(saved);
      await refreshMemoryState();
    } catch (err) {
      console.error('Failed to set workspace root:', err);
    } finally {
      setWorkspaceSaving(false);
    }
  };

  const handleClearWorkspace = async () => {
    const accomplish = getAccomplish();
    setWorkspaceSaving(true);
    try {
      const saved = await accomplish.setWorkspaceRoot(null);
      setWorkspaceRootState(saved);
      await refreshMemoryState();
    } catch (err) {
      console.error('Failed to clear workspace root:', err);
    } finally {
      setWorkspaceSaving(false);
    }
  };

  const handleSaveLongTermMemory = async () => {
    const accomplish = getAccomplish();
    const nextLongTerm = memoryLongTermRef.current?.value ?? memoryLongTerm;
    setMemoryLongTerm(nextLongTerm);
    setMemorySaving(true);
    setMemoryError(null);
    setMemoryStatus(null);
    try {
      await accomplish.saveMemoryFile({ kind: 'long-term', content: nextLongTerm, agentId: activeAgentId });
      setMemoryStatus('Saved MEMORY.md');
      await refreshMemoryState();
    } catch (err) {
      console.error('Failed to save long-term memory:', err);
      setMemoryError('Unable to save MEMORY.md');
    } finally {
      setMemorySaving(false);
    }
  };

  const handleSaveUserMemory = async () => {
    const accomplish = getAccomplish();
    const nextUserMemory = memoryUserRef.current?.value ?? memoryUser;
    setMemoryUser(nextUserMemory);
    setMemorySaving(true);
    setMemoryError(null);
    setMemoryStatus(null);
    try {
      await accomplish.saveMemoryFile({ kind: 'user', content: nextUserMemory, agentId: activeAgentId });
      setMemoryStatus('Saved USER.md');
      await refreshMemoryState();
    } catch (err) {
      console.error('Failed to save user memory:', err);
      setMemoryError('Unable to save USER.md');
    } finally {
      setMemorySaving(false);
    }
  };

  const handleSaveDailyMemory = async () => {
    const accomplish = getAccomplish();
    const nextDaily = memoryDailyRef.current?.value ?? memoryDaily;
    setMemoryDaily(nextDaily);
    setMemorySaving(true);
    setMemoryError(null);
    setMemoryStatus(null);
    try {
      await accomplish.saveMemoryFile({ kind: 'daily', date: memoryDailyDate, content: nextDaily, agentId: activeAgentId });
      if (!memoryDailyFiles.includes(memoryDailyDate)) {
        setMemoryDailyFiles((prev) => [memoryDailyDate, ...prev]);
      }
      setMemoryStatus(`Saved daily memory for ${memoryDailyDate}`);
      await refreshMemoryState();
    } catch (err) {
      console.error('Failed to save daily memory:', err);
      setMemoryError('Unable to save daily memory');
    } finally {
      setMemorySaving(false);
    }
  };

  const handleDailyDateChange = async (nextDate: string) => {
    const accomplish = getAccomplish();
    setMemoryDailyDate(nextDate);
    setMemoryLoading(true);
    setMemoryError(null);
    setMemoryStatus(null);
    try {
      const file = await accomplish.readMemoryFile({ kind: 'daily', date: nextDate, agentId: activeAgentId });
      setMemoryDaily(file.content || '');
      if (memoryDailyRef.current) {
        memoryDailyRef.current.value = file.content || '';
      }
    } catch (err) {
      console.error('Failed to load daily memory:', err);
      setMemoryError('Unable to load daily memory');
    } finally {
      setMemoryLoading(false);
    }
  };

  const handleApplyMemoryChange = async (changeId: string) => {
    const accomplish = getAccomplish();
    setMemorySaving(true);
    setMemoryError(null);
    setMemoryStatus(null);
    try {
      await accomplish.applyMemoryChange(changeId);
      setMemoryStatus('Applied staged memory change.');
      await refreshMemoryState();
    } catch (err) {
      console.error('Failed to apply memory change:', err);
      setMemoryError(err instanceof Error ? err.message : 'Unable to apply memory change');
    } finally {
      setMemorySaving(false);
    }
  };

  const handleRollbackMemoryChange = async (changeId: string) => {
    const accomplish = getAccomplish();
    setMemorySaving(true);
    setMemoryError(null);
    setMemoryStatus(null);
    try {
      await accomplish.rollbackMemoryChange(changeId);
      setMemoryStatus('Rolled back memory change.');
      await refreshMemoryState();
    } catch (err) {
      console.error('Failed to roll back memory change:', err);
      setMemoryError(err instanceof Error ? err.message : 'Unable to roll back memory change');
    } finally {
      setMemorySaving(false);
    }
  };

  const handleSelectMemorySnapshot = async (fileName: string) => {
    const accomplish = getAccomplish();
    setMemorySelectedSnapshotFileName(fileName);
    setMemoryLoading(true);
    setMemoryError(null);
    setMemoryStatus(null);
    try {
      const file = await accomplish.readMemoryFile({ kind: 'snapshot', fileName, agentId: activeAgentId });
      setMemorySnapshotContent(file.content || '');
      if (memorySnapshotRef.current) {
        memorySnapshotRef.current.value = file.content || '';
      }
    } catch (err) {
      console.error('Failed to load memory snapshot:', err);
      setMemoryError('Unable to load session snapshot');
    } finally {
      setMemoryLoading(false);
    }
  };

  const handleSaveMemorySnapshot = async () => {
    if (!memorySelectedSnapshotFileName) return;
    const accomplish = getAccomplish();
    const nextSnapshot = memorySnapshotRef.current?.value ?? memorySnapshotContent;
    setMemorySnapshotContent(nextSnapshot);
    setMemorySaving(true);
    setMemoryError(null);
    setMemoryStatus(null);
    try {
      await accomplish.saveMemoryFile({
        kind: 'snapshot',
        fileName: memorySelectedSnapshotFileName,
        content: nextSnapshot,
        agentId: activeAgentId,
      });
      setMemoryStatus(`Saved ${memorySelectedSnapshotFileName}`);
      await refreshMemoryState();
    } catch (err) {
      console.error('Failed to save memory snapshot:', err);
      setMemoryError('Unable to save session snapshot');
    } finally {
      setMemorySaving(false);
    }
  };

  const handleDeleteMemoryFile = async (
    kind: 'user' | 'long-term' | 'daily' | 'snapshot',
    options: { date?: string; fileName?: string; label: string }
  ) => {
    const confirmed = window.confirm(`Delete ${options.label}? This can be restored from Learning history until that history is pruned.`);
    if (!confirmed) return;
    const accomplish = getAccomplish();
    setMemorySaving(true);
    setMemoryError(null);
    setMemoryStatus(null);
    try {
      await accomplish.deleteMemoryFile({
        kind,
        date: options.date,
        fileName: options.fileName,
        agentId: activeAgentId,
      });
      if (kind === 'snapshot') {
        setMemorySelectedSnapshotFileName('');
        setMemorySnapshotContent('');
        if (memorySnapshotRef.current) {
          memorySnapshotRef.current.value = '';
        }
      }
      setMemoryStatus(`Deleted ${options.label}. Use Learning history to restore it.`);
      await refreshMemoryState();
    } catch (err) {
      console.error('Failed to delete memory file:', err);
      setMemoryError(err instanceof Error ? err.message : 'Unable to delete memory file');
    } finally {
      setMemorySaving(false);
    }
  };

  const handleSearchMemory = async () => {
    const query = memorySearchQuery.trim();
    if (!query) {
      setMemorySearchResults([]);
      return;
    }
    const accomplish = getAccomplish();
    setMemoryLoading(true);
    setMemoryError(null);
    setMemoryStatus(null);
    try {
      const result = await accomplish.searchMemory({ query, agentId: activeAgentId, limit: 50 });
      setMemorySearchResults(result.results || []);
      setMemoryStatus(`${result.results?.length || 0} memory result${result.results?.length === 1 ? '' : 's'} for "${query}"`);
    } catch (err) {
      console.error('Failed to search memory:', err);
      setMemoryError('Unable to search memory');
    } finally {
      setMemoryLoading(false);
    }
  };

  const handleOpenMemoryTask = (taskId: string) => {
    onOpenChange(false);
    window.location.hash = `/execution/${encodeURIComponent(taskId)}`;
  };

  const normalizeGatewayChannel = (value: string): string => {
    const next = value.trim().toLowerCase();
    return next || 'webhook';
  };

  const syncGatewayBindingTextFields = (values: {
    channel?: string;
    accountId?: string;
    peerId?: string;
    guildId?: string;
    teamId?: string;
  }) => {
    if (values.channel !== undefined) {
      setGatewayBindingChannel(values.channel);
      setUncontrolledInputValue(gatewayBindingChannelInputRef, values.channel);
    }
    if (values.accountId !== undefined) {
      setGatewayBindingAccountId(values.accountId);
      setUncontrolledInputValue(gatewayBindingAccountIdInputRef, values.accountId);
    }
    if (values.peerId !== undefined) {
      setGatewayBindingPeerId(values.peerId);
      setUncontrolledInputValue(gatewayBindingPeerIdInputRef, values.peerId);
    }
    if (values.guildId !== undefined) {
      setGatewayBindingGuildId(values.guildId);
      setUncontrolledInputValue(gatewayBindingGuildIdInputRef, values.guildId);
    }
    if (values.teamId !== undefined) {
      setGatewayBindingTeamId(values.teamId);
      setUncontrolledInputValue(gatewayBindingTeamIdInputRef, values.teamId);
    }
  };

  const readGatewayBindingTextFields = () => ({
    channel: gatewayBindingChannelInputRef.current?.value ?? gatewayBindingChannel,
    accountId: gatewayBindingAccountIdInputRef.current?.value ?? gatewayBindingAccountId,
    peerId: gatewayBindingPeerIdInputRef.current?.value ?? gatewayBindingPeerId,
    guildId: gatewayBindingGuildIdInputRef.current?.value ?? gatewayBindingGuildId,
    teamId: gatewayBindingTeamIdInputRef.current?.value ?? gatewayBindingTeamId,
  });

  const resetGatewayBindingEditor = () => {
    setGatewayBindingEditorId(null);
    syncGatewayBindingTextFields({
      channel: 'discord',
      accountId: '',
      peerId: '',
      guildId: '',
      teamId: '',
    });
    setGatewayBindingPeerKind('dm');
  };

  const syncGatewayRpcTextFields = (values: {
    method?: string;
    params?: string;
    token?: string;
    password?: string;
  }) => {
    if (values.method !== undefined) {
      setGatewayRpcMethod(values.method);
      setUncontrolledInputValue(gatewayRpcMethodInputRef, values.method);
    }
    if (values.params !== undefined) {
      setGatewayRpcParams(values.params);
      setUncontrolledInputValue(gatewayRpcParamsInputRef, values.params);
    }
    if (values.token !== undefined) {
      setGatewayRpcToken(values.token);
      setUncontrolledInputValue(gatewayRpcTokenInputRef, values.token);
    }
    if (values.password !== undefined) {
      setGatewayRpcPassword(values.password);
      setUncontrolledInputValue(gatewayRpcPasswordInputRef, values.password);
    }
  };

  const readGatewayRpcTextFields = () => ({
    method: gatewayRpcMethodInputRef.current?.value ?? gatewayRpcMethod,
    params: gatewayRpcParamsInputRef.current?.value ?? gatewayRpcParams,
    token: gatewayRpcTokenInputRef.current?.value ?? gatewayRpcToken,
    password: gatewayRpcPasswordInputRef.current?.value ?? gatewayRpcPassword,
  });

  const syncUserSkillTextFields = (values: {
    newSkillId?: string;
    newSkillName?: string;
    newSkillDesc?: string;
    editingContent?: string;
    configuringJson?: string;
    importZipUrl?: string;
    importZipDestId?: string;
  }) => {
    if (values.newSkillId !== undefined) {
      setNewUserSkillId(values.newSkillId);
      setUncontrolledInputValue(newUserSkillIdInputRef, values.newSkillId);
    }
    if (values.newSkillName !== undefined) {
      setNewUserSkillName(values.newSkillName);
      setUncontrolledInputValue(newUserSkillNameInputRef, values.newSkillName);
    }
    if (values.newSkillDesc !== undefined) {
      setNewUserSkillDesc(values.newSkillDesc);
      setUncontrolledInputValue(newUserSkillDescInputRef, values.newSkillDesc);
    }
    if (values.editingContent !== undefined) {
      setEditingUserSkillContent(values.editingContent);
      setUncontrolledInputValue(editingUserSkillContentRef, values.editingContent);
    }
    if (values.configuringJson !== undefined) {
      setConfiguringUserSkillJson(values.configuringJson);
      setUncontrolledInputValue(configuringUserSkillJsonRef, values.configuringJson);
    }
    if (values.importZipUrl !== undefined) {
      setImportZipUrl(values.importZipUrl);
      setUncontrolledInputValue(importZipUrlInputRef, values.importZipUrl);
    }
    if (values.importZipDestId !== undefined) {
      setImportZipDestId(values.importZipDestId);
      setUncontrolledInputValue(importZipDestIdInputRef, values.importZipDestId);
    }
  };

  const readUserSkillTextFields = () => ({
    newSkillId: newUserSkillIdInputRef.current?.value ?? newUserSkillId,
    newSkillName: newUserSkillNameInputRef.current?.value ?? newUserSkillName,
    newSkillDesc: newUserSkillDescInputRef.current?.value ?? newUserSkillDesc,
    editingContent: editingUserSkillContentRef.current?.value ?? editingUserSkillContent,
    configuringJson: configuringUserSkillJsonRef.current?.value ?? configuringUserSkillJson,
    importZipUrl: importZipUrlInputRef.current?.value ?? importZipUrl,
    importZipDestId: importZipDestIdInputRef.current?.value ?? importZipDestId,
  });

  const syncSkillAssistantModelTextFields = (values: { modelId?: string; baseUrl?: string }) => {
    if (values.modelId !== undefined) {
      setSkillAssistantModelId(values.modelId);
      setUncontrolledInputValue(skillAssistantModelIdInputRef, values.modelId);
    }
    if (values.baseUrl !== undefined) {
      setSkillAssistantModelBaseUrl(values.baseUrl);
      setUncontrolledInputValue(skillAssistantModelBaseUrlInputRef, values.baseUrl);
    }
  };

  const readSkillAssistantModelTextFields = () => ({
    modelId: skillAssistantModelIdInputRef.current?.value ?? skillAssistantModelId,
    baseUrl: skillAssistantModelBaseUrlInputRef.current?.value ?? skillAssistantModelBaseUrl,
  });

  const syncAgentModelTextFields = (values: { modelId?: string; baseUrl?: string }) => {
    if (values.modelId !== undefined) {
      setAgentModelId(values.modelId);
      setUncontrolledInputValue(agentModelIdInputRef, values.modelId);
    }
    if (values.baseUrl !== undefined) {
      setAgentModelBaseUrl(values.baseUrl);
      setUncontrolledInputValue(agentModelBaseUrlInputRef, values.baseUrl);
    }
  };

  const readAgentModelTextFields = () => ({
    modelId: agentModelIdInputRef.current?.value ?? agentModelId,
    baseUrl: agentModelBaseUrlInputRef.current?.value ?? agentModelBaseUrl,
  });

  const syncAgentSubagentTextFields = (values: {
    maxChildren?: string;
    maxDepth?: string;
    allowedAgentIds?: string;
    runTimeoutSeconds?: string;
    defaultModelId?: string;
    defaultModelBaseUrl?: string;
  }) => {
    if (values.maxChildren !== undefined) {
      setAgentSubagentMaxChildren(values.maxChildren);
      setUncontrolledInputValue(agentSubagentMaxChildrenInputRef, values.maxChildren);
    }
    if (values.maxDepth !== undefined) {
      setAgentSubagentMaxDepth(values.maxDepth);
      setUncontrolledInputValue(agentSubagentMaxDepthInputRef, values.maxDepth);
    }
    if (values.allowedAgentIds !== undefined) {
      setAgentSubagentAllowedAgentIds(values.allowedAgentIds);
      setUncontrolledInputValue(agentSubagentAllowedAgentIdsInputRef, values.allowedAgentIds);
    }
    if (values.runTimeoutSeconds !== undefined) {
      setAgentSubagentRunTimeoutSeconds(values.runTimeoutSeconds);
      setUncontrolledInputValue(agentSubagentRunTimeoutSecondsInputRef, values.runTimeoutSeconds);
    }
    if (values.defaultModelId !== undefined) {
      setAgentSubagentDefaultModelId(values.defaultModelId);
      setUncontrolledInputValue(agentSubagentDefaultModelIdInputRef, values.defaultModelId);
    }
    if (values.defaultModelBaseUrl !== undefined) {
      setAgentSubagentDefaultModelBaseUrl(values.defaultModelBaseUrl);
      setUncontrolledInputValue(agentSubagentDefaultModelBaseUrlInputRef, values.defaultModelBaseUrl);
    }
  };

  const readAgentSubagentTextFields = () => ({
    maxChildren: agentSubagentMaxChildrenInputRef.current?.value ?? agentSubagentMaxChildren,
    maxDepth: agentSubagentMaxDepthInputRef.current?.value ?? agentSubagentMaxDepth,
    allowedAgentIds: agentSubagentAllowedAgentIdsInputRef.current?.value ?? agentSubagentAllowedAgentIds,
    runTimeoutSeconds: agentSubagentRunTimeoutSecondsInputRef.current?.value ?? agentSubagentRunTimeoutSeconds,
    defaultModelId: agentSubagentDefaultModelIdInputRef.current?.value ?? agentSubagentDefaultModelId,
    defaultModelBaseUrl: agentSubagentDefaultModelBaseUrlInputRef.current?.value ?? agentSubagentDefaultModelBaseUrl,
  });

  const getFirstModelForProvider = (providerId: ProviderType): string => {
    if (providerId === 'ollama') {
      const firstOllama = ollamaModels[0]?.id || selectedOllamaModel || '';
      if (!firstOllama) return 'ollama/llama3.1:8b';
      return firstOllama.startsWith('ollama/') ? firstOllama : `ollama/${firstOllama}`;
    }
    const providerConfig = modelProviders.find((entry) => entry.id === providerId);
    if (providerConfig?.models?.[0]?.fullId) {
      return providerConfig.models[0].fullId;
    }
    return '';
  };

  const applyAgentModelForm = (model: SelectedModel | null | undefined) => {
    const baseModel = model ?? selectedModel ?? AGENT_FALLBACK_MODEL;
    const providerId = (baseModel.provider || AGENT_FALLBACK_MODEL.provider) as ProviderType;
    const fallbackModelId = getFirstModelForProvider(providerId);
    const providerConfig = modelProviders.find((entry) => entry.id === providerId);
    const modelId = (
      baseModel.model
      || fallbackModelId
      || (providerId === 'custom' ? '' : AGENT_FALLBACK_MODEL.model)
    ).trim();
    setAgentModelProvider(providerId);
    syncAgentModelTextFields({ modelId, baseUrl: baseModel.baseUrl || providerConfig?.baseUrl || '' });
  };

  const applyAgentSubagentDefaultModelForm = (model: SelectedModel | null | undefined) => {
    const baseModel = model ?? selectedModel ?? AGENT_FALLBACK_MODEL;
    const providerId = (baseModel.provider || AGENT_FALLBACK_MODEL.provider) as ProviderType;
    const fallbackModelId = getFirstModelForProvider(providerId);
    const providerConfig = modelProviders.find((entry) => entry.id === providerId);
    const modelId = (
      baseModel.model
      || fallbackModelId
      || (providerId === 'custom' ? '' : AGENT_FALLBACK_MODEL.model)
    ).trim();
    setAgentSubagentDefaultModelProvider(providerId);
    syncAgentSubagentTextFields({ defaultModelId: modelId, defaultModelBaseUrl: baseModel.baseUrl || providerConfig?.baseUrl || '' });
  };

  const normalizeAgentSelectedModel = (): SelectedModel | null => {
    if (!agentModelOverrideEnabled) return null;
    const formValues = readAgentModelTextFields();
    let modelId = formValues.modelId.trim();
    if (!modelId) return null;

    if (agentModelProvider === 'ollama' && !modelId.startsWith('ollama/')) {
      modelId = `ollama/${modelId}`;
    }

    const selected: SelectedModel = {
      provider: agentModelProvider,
      model: modelId,
    };

    const trimmedBaseUrl = formValues.baseUrl.trim();
    const providerConfig = modelProviders.find((entry) => entry.id === agentModelProvider);
    if (trimmedBaseUrl && (agentModelProvider === 'ollama' || agentModelProvider === 'custom' || Boolean(providerConfig?.baseUrl))) {
      selected.baseUrl = trimmedBaseUrl;
    }

    return selected;
  };

  const normalizeAgentSubagentDefaultModel = (): SelectedModel | null => {
    if (!agentSubagentDefaultModelEnabled) return null;
    const formValues = readAgentSubagentTextFields();
    let modelId = formValues.defaultModelId.trim();
    if (!modelId) return null;

    if (agentSubagentDefaultModelProvider === 'ollama' && !modelId.startsWith('ollama/')) {
      modelId = `ollama/${modelId}`;
    }

    const selected: SelectedModel = {
      provider: agentSubagentDefaultModelProvider,
      model: modelId,
    };

    const trimmedBaseUrl = formValues.defaultModelBaseUrl.trim();
    const providerConfig = modelProviders.find((entry) => entry.id === agentSubagentDefaultModelProvider);
    if (
      trimmedBaseUrl
      && (
        agentSubagentDefaultModelProvider === 'ollama'
        || agentSubagentDefaultModelProvider === 'custom'
        || Boolean(providerConfig?.baseUrl)
      )
    ) {
      selected.baseUrl = trimmedBaseUrl;
    }

    return selected;
  };

  const formatSelectedModelLabel = (model: SelectedModel | null | undefined): string => {
    if (!model?.model) {
      return 'Global default';
    }
    if (model.provider === 'ollama') {
      return `Ollama: ${model.model.replace(/^ollama\//, '')}`;
    }
    const knownModel = modelProviders.flatMap((entry) => entry.models).find((entry) => entry.fullId === model.model);
    const providerLabel = getProviderDisplayName(model.provider);
    return knownModel ? `${providerLabel}: ${settingsModelLabel(knownModel)}` : `${providerLabel}: ${model.model}`;
  };

  const handleAgentModelProviderChange = (providerId: ProviderType) => {
    setAgentModelProvider(providerId);
    const currentValues = readAgentModelTextFields();
    const currentModel = currentValues.modelId.trim();
    if (providerId === 'ollama') {
      if (!currentModel || !currentModel.startsWith('ollama/')) {
        syncAgentModelTextFields({ modelId: getFirstModelForProvider('ollama') });
      }
      if (!currentValues.baseUrl.trim()) {
        syncAgentModelTextFields({ baseUrl: (selectedModel?.provider === 'ollama' ? selectedModel.baseUrl : '') || ollamaUrl || '' });
      }
      return;
    }
    const providerConfig = modelProviders.find((entry) => entry.id === providerId);
    const available = providerConfig?.models ?? [];
    if (providerId === 'custom') {
      if (!currentModel) {
        syncAgentModelTextFields({ modelId: '' });
      }
      return;
    }
    const hasCurrent = available.some((entry) => entry.fullId === currentModel);
    syncAgentModelTextFields({
      modelId: hasCurrent ? currentModel : getFirstModelForProvider(providerId),
      baseUrl: providerConfig?.baseUrl || '',
    });
  };

  const handleAgentSubagentDefaultModelProviderChange = (providerId: ProviderType) => {
    setAgentSubagentDefaultModelProvider(providerId);
    const currentValues = readAgentSubagentTextFields();
    const currentModel = currentValues.defaultModelId.trim();
    if (providerId === 'ollama') {
      if (!currentModel || !currentModel.startsWith('ollama/')) {
        syncAgentSubagentTextFields({ defaultModelId: getFirstModelForProvider('ollama') });
      }
      if (!currentValues.defaultModelBaseUrl.trim()) {
        syncAgentSubagentTextFields({ defaultModelBaseUrl: (selectedModel?.provider === 'ollama' ? selectedModel.baseUrl : '') || ollamaUrl || '' });
      }
      return;
    }
    const providerConfig = modelProviders.find((entry) => entry.id === providerId);
    const available = providerConfig?.models ?? [];
    if (providerId === 'custom') {
      if (!currentModel) {
        syncAgentSubagentTextFields({ defaultModelId: '' });
      }
      return;
    }
    const hasCurrent = available.some((entry) => entry.fullId === currentModel);
    syncAgentSubagentTextFields({
      defaultModelId: hasCurrent ? currentModel : getFirstModelForProvider(providerId),
      defaultModelBaseUrl: providerConfig?.baseUrl || '',
    });
  };

  const setAgentBuilderInputValue = <T extends HTMLInputElement | HTMLTextAreaElement>(
    ref: RefObject<T | null>,
    value: string
  ) => {
    if (ref.current) {
      ref.current.value = value;
    }
  };

  const syncAgentBuilderTextFields = (values: {
    name?: string;
    roleName?: string;
    description?: string;
    workspaceRoot?: string;
    systemPrompt?: string;
    modelId?: string;
    modelBaseUrl?: string;
    subagentMaxChildren?: string;
    subagentMaxDepth?: string;
    subagentAllowedAgentIds?: string;
    appearanceAccentColor?: string;
  }) => {
    if (values.name !== undefined) {
      setAgentBuilderName(values.name);
      setAgentBuilderInputValue(agentBuilderNameInputRef, values.name);
    }
    if (values.roleName !== undefined) {
      setAgentBuilderRoleName(values.roleName);
      setAgentBuilderInputValue(agentBuilderRoleNameInputRef, values.roleName);
    }
    if (values.description !== undefined) {
      setAgentBuilderDescription(values.description);
      setAgentBuilderInputValue(agentBuilderDescriptionInputRef, values.description);
    }
    if (values.workspaceRoot !== undefined) {
      setAgentBuilderWorkspaceRoot(values.workspaceRoot);
      setAgentBuilderInputValue(agentBuilderWorkspaceRootInputRef, values.workspaceRoot);
    }
    if (values.systemPrompt !== undefined) {
      setAgentBuilderSystemPrompt(values.systemPrompt);
      setAgentBuilderInputValue(agentBuilderSystemPromptInputRef, values.systemPrompt);
    }
    if (values.modelId !== undefined) {
      setAgentBuilderModelId(values.modelId);
      setAgentBuilderInputValue(agentBuilderModelIdInputRef, values.modelId.replace(/^ollama\//, ''));
    }
    if (values.modelBaseUrl !== undefined) {
      setAgentBuilderModelBaseUrl(values.modelBaseUrl);
      setAgentBuilderInputValue(agentBuilderModelBaseUrlInputRef, values.modelBaseUrl);
    }
    if (values.subagentMaxChildren !== undefined) {
      setAgentBuilderSubagentMaxChildren(values.subagentMaxChildren);
      setAgentBuilderInputValue(agentBuilderSubagentMaxChildrenInputRef, values.subagentMaxChildren);
    }
    if (values.subagentMaxDepth !== undefined) {
      setAgentBuilderSubagentMaxDepth(values.subagentMaxDepth);
      setAgentBuilderInputValue(agentBuilderSubagentMaxDepthInputRef, values.subagentMaxDepth);
    }
    if (values.subagentAllowedAgentIds !== undefined) {
      setAgentBuilderSubagentAllowedAgentIds(values.subagentAllowedAgentIds);
      setAgentBuilderInputValue(agentBuilderSubagentAllowedAgentIdsInputRef, values.subagentAllowedAgentIds);
    }
    if (values.appearanceAccentColor !== undefined) {
      setAgentBuilderAppearanceAccentColor(values.appearanceAccentColor);
      setAgentBuilderInputValue(agentBuilderAppearanceAccentColorInputRef, values.appearanceAccentColor);
    }
  };

  const readAgentBuilderTextFields = () => ({
    name: agentBuilderNameInputRef.current?.value ?? agentBuilderName,
    roleName: agentBuilderRoleNameInputRef.current?.value ?? agentBuilderRoleName,
    description: agentBuilderDescriptionInputRef.current?.value ?? agentBuilderDescription,
    workspaceRoot: agentBuilderWorkspaceRootInputRef.current?.value ?? agentBuilderWorkspaceRoot,
    systemPrompt: agentBuilderSystemPromptInputRef.current?.value ?? agentBuilderSystemPrompt,
    modelId: agentBuilderModelIdInputRef.current?.value ?? agentBuilderModelId,
    modelBaseUrl: agentBuilderModelBaseUrlInputRef.current?.value ?? agentBuilderModelBaseUrl,
    subagentMaxChildren: agentBuilderSubagentMaxChildrenInputRef.current?.value ?? agentBuilderSubagentMaxChildren,
    subagentMaxDepth: agentBuilderSubagentMaxDepthInputRef.current?.value ?? agentBuilderSubagentMaxDepth,
    subagentAllowedAgentIds: agentBuilderSubagentAllowedAgentIdsInputRef.current?.value ?? agentBuilderSubagentAllowedAgentIds,
    appearanceAccentColor: agentBuilderAppearanceAccentColorInputRef.current?.value ?? agentBuilderAppearanceAccentColor,
  });

  const applyAgentBuilderModelForm = (model: SelectedModel | null | undefined) => {
    const baseModel = model ?? selectedModel ?? AGENT_FALLBACK_MODEL;
    const providerId = (baseModel.provider || AGENT_FALLBACK_MODEL.provider) as ProviderType;
    const fallbackModelId = getFirstModelForProvider(providerId);
    const providerConfig = modelProviders.find((entry) => entry.id === providerId);
    const modelId = (
      baseModel.model
      || fallbackModelId
      || (providerId === 'custom' ? '' : AGENT_FALLBACK_MODEL.model)
    ).trim();
    setAgentBuilderModelProvider(providerId);
    syncAgentBuilderTextFields({
      modelId,
      modelBaseUrl: baseModel.baseUrl || providerConfig?.baseUrl || '',
    });
  };

  const normalizeAgentBuilderSelectedModel = (): SelectedModel | null => {
    if (!agentBuilderModelOverrideEnabled) return null;
    const formValues = readAgentBuilderTextFields();
    let modelId = formValues.modelId.trim();
    if (!modelId) return null;

    if (agentBuilderModelProvider === 'ollama' && !modelId.startsWith('ollama/')) {
      modelId = `ollama/${modelId}`;
    }

    const selected: SelectedModel = {
      provider: agentBuilderModelProvider,
      model: modelId,
    };

    const trimmedBaseUrl = formValues.modelBaseUrl.trim();
    const providerConfig = modelProviders.find((entry) => entry.id === agentBuilderModelProvider);
    if (
      trimmedBaseUrl
      && (
        agentBuilderModelProvider === 'ollama'
        || agentBuilderModelProvider === 'custom'
        || Boolean(providerConfig?.baseUrl)
      )
    ) {
      selected.baseUrl = trimmedBaseUrl;
    }

    return selected;
  };

  const getAgentBuilderEffectiveModel = (): SelectedModel | null =>
    agentBuilderModelOverrideEnabled ? normalizeAgentBuilderSelectedModel() : selectedModel;

  const handleAgentBuilderModelProviderChange = (providerId: ProviderType) => {
    setAgentBuilderModelProvider(providerId);
    const formValues = readAgentBuilderTextFields();
    const currentModel = formValues.modelId.trim();
    if (providerId === 'ollama') {
      if (!currentModel || !currentModel.startsWith('ollama/')) {
        syncAgentBuilderTextFields({ modelId: getFirstModelForProvider('ollama') });
      }
      if (!formValues.modelBaseUrl.trim()) {
        syncAgentBuilderTextFields({ modelBaseUrl: (selectedModel?.provider === 'ollama' ? selectedModel.baseUrl : '') || ollamaUrl || '' });
      }
      return;
    }
    const providerConfig = modelProviders.find((entry) => entry.id === providerId);
    const available = providerConfig?.models ?? [];
    if (providerId === 'custom') {
      if (!currentModel) syncAgentBuilderTextFields({ modelId: '' });
      return;
    }
    const hasCurrent = available.some((entry) => entry.fullId === currentModel);
    syncAgentBuilderTextFields({
      modelId: hasCurrent ? currentModel : getFirstModelForProvider(providerId),
      modelBaseUrl: providerConfig?.baseUrl || '',
    });
  };

  const applySkillAssistantModelForm = (model: SelectedModel | null | undefined) => {
    const baseModel = model ?? selectedModel ?? AGENT_FALLBACK_MODEL;
    const providerId = (baseModel.provider || AGENT_FALLBACK_MODEL.provider) as ProviderType;
    const fallbackModelId = getFirstModelForProvider(providerId);
    const providerConfig = modelProviders.find((entry) => entry.id === providerId);
    const modelId = (
      baseModel.model
      || fallbackModelId
      || (providerId === 'custom' ? '' : AGENT_FALLBACK_MODEL.model)
    ).trim();
    setSkillAssistantModelProvider(providerId);
    syncSkillAssistantModelTextFields({ modelId, baseUrl: baseModel.baseUrl || providerConfig?.baseUrl || '' });
  };

  const normalizeSkillAssistantSelectedModel = (): SelectedModel | null => {
    if (!skillAssistantModelOverrideEnabled) return null;
    const formValues = readSkillAssistantModelTextFields();
    let modelId = formValues.modelId.trim();
    if (!modelId) return null;

    if (skillAssistantModelProvider === 'ollama' && !modelId.startsWith('ollama/')) {
      modelId = `ollama/${modelId}`;
    }

    const selected: SelectedModel = {
      provider: skillAssistantModelProvider,
      model: modelId,
    };

    const trimmedBaseUrl = formValues.baseUrl.trim();
    const providerConfig = modelProviders.find((entry) => entry.id === skillAssistantModelProvider);
    if (
      trimmedBaseUrl &&
      (skillAssistantModelProvider === 'ollama' || skillAssistantModelProvider === 'custom' || Boolean(providerConfig?.baseUrl))
    ) {
      selected.baseUrl = trimmedBaseUrl;
    }

    return selected;
  };

  const handleSkillAssistantModelProviderChange = (providerId: ProviderType) => {
    setSkillAssistantModelProvider(providerId);
    const currentValues = readSkillAssistantModelTextFields();
    const currentModel = currentValues.modelId.trim();
    if (providerId === 'ollama') {
      if (!currentModel || !currentModel.startsWith('ollama/')) {
        syncSkillAssistantModelTextFields({ modelId: getFirstModelForProvider('ollama') });
      }
      if (!currentValues.baseUrl.trim()) {
        syncSkillAssistantModelTextFields({ baseUrl: (selectedModel?.provider === 'ollama' ? selectedModel.baseUrl : '') || ollamaUrl || '' });
      }
      return;
    }
    const providerConfig = modelProviders.find((entry) => entry.id === providerId);
    const available = providerConfig?.models ?? [];
    if (providerId === 'custom') {
      if (!currentModel) syncSkillAssistantModelTextFields({ modelId: '' });
      return;
    }
    const hasCurrent = available.some((entry) => entry.fullId === currentModel);
    syncSkillAssistantModelTextFields({
      modelId: hasCurrent ? currentModel : getFirstModelForProvider(providerId),
      baseUrl: providerConfig?.baseUrl || '',
    });
  };

  const handleSaveSkillAssistantModel = async () => {
    const accomplish = getAccomplish();
    setSkillAssistantModelSaving(true);
    setSkillAssistantModelError(null);
    setSkillAssistantModelStatus(null);
    try {
      const formValues = readSkillAssistantModelTextFields();
      syncSkillAssistantModelTextFields(formValues);
      const nextModel = normalizeSkillAssistantSelectedModel();
      if (skillAssistantModelOverrideEnabled && !nextModel) {
        throw new Error('Select a model for Skill Assistant override.');
      }
      await accomplish.setUserSkillAssistantModel(skillAssistantModelOverrideEnabled ? nextModel : null);
      setSavedSkillAssistantModelSnapshot(
        createSkillAssistantModelSnapshot({
          enabled: skillAssistantModelOverrideEnabled,
          provider: skillAssistantModelProvider,
          modelId: formValues.modelId,
          baseUrl: formValues.baseUrl,
        })
      );
      setSkillAssistantModelStatus(skillAssistantModelOverrideEnabled ? 'Skill Assistant model override saved.' : 'Skill Assistant now uses global model.');
    } catch (err) {
      console.error('Failed to save skill assistant model:', err);
      setSkillAssistantModelError(err instanceof Error ? err.message : 'Failed to save Skill Assistant model.');
    } finally {
      setSkillAssistantModelSaving(false);
    }
  };

  const revertSkillAssistantModelChanges = () => {
    try {
      const saved = JSON.parse(savedSkillAssistantModelSnapshot) as {
        enabled?: boolean;
        model?: SelectedModel | null;
      };
      setSkillAssistantModelOverrideEnabled(Boolean(saved.enabled));
      applySkillAssistantModelForm(saved.model ?? selectedModel ?? AGENT_FALLBACK_MODEL);
      setSkillAssistantModelError(null);
      setSkillAssistantModelStatus('Reverted unsaved Skill Assistant model changes.');
    } catch (err) {
      console.error('Failed to revert Skill Assistant model changes:', err);
      setSkillAssistantModelError('Unable to revert Skill Assistant model changes.');
    }
  };

  const parseIntegerSetting = (
    rawValue: string,
    fallback: number,
    min: number,
    max: number,
    fieldLabel: string
  ): number => {
    const normalized = rawValue.trim();
    if (!normalized) return fallback;
    const parsed = Number.parseInt(normalized, 10);
    if (!Number.isFinite(parsed)) {
      throw new Error(`${fieldLabel} must be a number.`);
    }
    if (parsed < min || parsed > max) {
      throw new Error(`${fieldLabel} must be between ${min} and ${max}.`);
    }
    return parsed;
  };

  const parseTimeOfDaySetting = (rawValue: string, fieldLabel: string, fallback: string): string => {
    const normalized = rawValue.trim() || fallback;
    if (!/^([01]\d|2[0-3]):([0-5]\d)$/.test(normalized)) {
      throw new Error(`${fieldLabel} must be in HH:MM format.`);
    }
    return normalized;
  };

  const parseTimeZoneSetting = (rawValue: string, fieldLabel: string, fallback: string): string => {
    const normalized = rawValue.trim() || fallback;
    if (normalized.toLowerCase() === 'system') {
      return AGENT_HEARTBEAT_DEFAULT_TIME_ZONE;
    }
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: normalized }).format(new Date());
      return normalized;
    } catch {
      throw new Error(`${fieldLabel} must be "system" or a valid IANA timezone.`);
    }
  };

  const resetAgentForm = () => {
    setCreatingAgentProfile(false);
    setAgentFormId(null);
    setAgentName('');
    setAgentRoleName('');
    setAgentDescription('');
    setAgentAvatar(undefined);
    setAgentAvatarColor(undefined);
    setAgentAvatarImageDataUrl(undefined);
    setAgentAvatarFrame('none');
    setAgentAppearanceAccentColor('');
    setAgentAnswerStyle('balanced');
    setAgentChatBackgroundId(DEFAULT_CHAT_BACKGROUND_ID);
    setAgentShowAvatarOnAnswers(true);
    setAgentPresenceAnimation('none');
    setAgentReactionMode('minimal');
    setAgentWorkspaceRoot('');
    setAgentSystemPrompt('');
    setAgentModelOverrideEnabled(false);
    applyAgentModelForm(selectedModel ?? AGENT_FALLBACK_MODEL);
    setAgentLoopEnabled(false);
    setAgentLoopMaxIterations(String(AGENT_LOOP_DEFAULT_MAX_ITERATIONS));
    setAgentLoopTimeoutSeconds(String(AGENT_LOOP_DEFAULT_TIMEOUT_SECONDS));
    setAgentHeartbeatEnabled(false);
    setAgentHeartbeatScheduleMode('interval');
    setAgentHeartbeatIntervalMinutes(String(AGENT_HEARTBEAT_DEFAULT_INTERVAL_MINUTES));
    setAgentHeartbeatDailyTime(AGENT_HEARTBEAT_DEFAULT_DAILY_TIME);
    setAgentHeartbeatTimeZone(AGENT_HEARTBEAT_DEFAULT_TIME_ZONE);
    setAgentHeartbeatWindowEnabled(false);
    setAgentHeartbeatWindowStartTime(AGENT_HEARTBEAT_DEFAULT_WINDOW_START_TIME);
    setAgentHeartbeatWindowEndTime(AGENT_HEARTBEAT_DEFAULT_WINDOW_END_TIME);
    setAgentHeartbeatPrompt(AGENT_HEARTBEAT_DEFAULT_PROMPT);
    setAgentAlwaysOnEnabled(false);
    setAgentWorkboardDispatchEnabled(false);
    setAgentWorkboardDispatchProjectIds([]);
    setAgentToolsetIds([...AGENT_BUILDER_DEFAULT_TOOLSET_IDS]);
    setAgentDeferredToolDiscoveryEnabled(false);
    setAgentSkillAutomationMode('automatic');
    setAgentMemoryWriteMode('automatic');
    setAgentChatRecallMode('full');
    setAgentMemoryNotificationsEnabled(true);
    setAgentSubagentsEnabled(false);
    syncAgentSubagentTextFields({
      maxChildren: '3',
      maxDepth: '1',
      allowedAgentIds: '',
      runTimeoutSeconds: '1200',
    });
    setAgentSubagentAutoRelayCompletions(true);
    setAgentSubagentDefaultMode('run');
    setChildModelMode('child');
    applyAgentSubagentDefaultModelForm(selectedModel ?? AGENT_FALLBACK_MODEL);
    setAgentSubagentInheritWorkingDirectory(true);
    setAgentSubagentInheritAttachedFiles(true);
    setAgentSubagentInheritPrivacyMode(true);
    setAgentPermissionProfileEnabled(false);
    setAgentPermissionFileAllowWorkspaceWritesWithoutPrompt(true);
    setAgentPermissionFileAllowTaskScopedAllowAll(true);
    setAgentPermissionFileDefaultDecision('prompt');
    setAgentPermissionRuntimeDefaultToolDecision('prompt');
    setAgentPermissionRuntimeDefaultQuestionDecision('prompt');
    setAgentPermissionAllowedToolNames('');
    setAgentPermissionBlockedToolNames('');
    if (agentPermissionAllowedToolNamesRef.current) {
      agentPermissionAllowedToolNamesRef.current.value = '';
    }
    if (agentPermissionBlockedToolNamesRef.current) {
      agentPermissionBlockedToolNamesRef.current.value = '';
    }
    setSavedAgentPermissionProfileSnapshot(
      createAgentPermissionProfileSnapshot({
        enabled: false,
        fileAllowWorkspaceWritesWithoutPrompt: true,
        fileAllowTaskScopedAllowAll: true,
        fileDefaultDecision: 'prompt',
        runtimeDefaultToolDecision: 'prompt',
        runtimeDefaultQuestionDecision: 'prompt',
        allowedToolNamesText: '',
        blockedToolNamesText: '',
      })
    );
    setAgentError(null);
    setAgentFormVersion((prev) => prev + 1);
  };

  const handleEditAgent = (agent: AgentProfile) => {
    setAgentFormId(agent.id);
    setAgentName(agent.name);
    setAgentRoleName(agent.roleName || '');
    setAgentDescription(agent.description || '');
    setAgentAvatar(agent.avatar);
    setAgentAvatarColor(agent.avatarColor);
    setAgentAvatarImageDataUrl(agent.avatarImageDataUrl);
    setAgentAvatarFrame(agent.appearance?.avatarFrame || 'none');
    setAgentAppearanceAccentColor(agent.appearance?.accentColor || '');
    setAgentAnswerStyle(agent.appearance?.answerStyle || 'balanced');
    setAgentChatBackgroundId(agent.appearance?.chatBackgroundId || DEFAULT_CHAT_BACKGROUND_ID);
    setAgentShowAvatarOnAnswers(agent.appearance?.showAvatarOnAnswers !== false);
    setAgentPresenceAnimation(agent.appearance?.presenceAnimation || 'none');
    setAgentReactionMode(
      agent.appearance?.reactionMode === 'off'
        || agent.appearance?.reactionMode === 'standard'
        || agent.appearance?.reactionMode === 'playful'
        || agent.appearance?.reactionMode === 'minimal'
        ? agent.appearance.reactionMode
        : 'minimal'
    );
    setAgentWorkspaceRoot(agent.workspaceRoot || '');
    setAgentSystemPrompt(agent.systemPromptAppend || '');
    setAgentModelOverrideEnabled(Boolean(agent.selectedModel));
    applyAgentModelForm(agent.selectedModel ?? selectedModel ?? AGENT_FALLBACK_MODEL);
    setAgentLoopEnabled(Boolean(agent.agenticLoopEnabled));
    setAgentLoopMaxIterations(String(agent.agenticLoopMaxIterations ?? AGENT_LOOP_DEFAULT_MAX_ITERATIONS));
    setAgentLoopTimeoutSeconds(String(Math.max(15, Math.round((agent.agenticLoopTimeoutMs ?? (AGENT_LOOP_DEFAULT_TIMEOUT_SECONDS * 1000)) / 1000))));
    setAgentHeartbeatEnabled(Boolean(agent.heartbeatEnabled));
    setAgentHeartbeatScheduleMode(agent.heartbeatScheduleMode === 'daily' ? 'daily' : 'interval');
    setAgentHeartbeatIntervalMinutes(String(
      agent.heartbeatIntervalMinutes
      ?? Math.max(1, Math.round((agent.heartbeatIntervalSeconds ?? (AGENT_HEARTBEAT_DEFAULT_INTERVAL_MINUTES * 60)) / 60))
    ));
    setAgentHeartbeatDailyTime(agent.heartbeatDailyTime || AGENT_HEARTBEAT_DEFAULT_DAILY_TIME);
    setAgentHeartbeatTimeZone(agent.heartbeatTimeZone || AGENT_HEARTBEAT_DEFAULT_TIME_ZONE);
    setAgentHeartbeatWindowEnabled(Boolean(agent.heartbeatWindowEnabled));
    setAgentHeartbeatWindowStartTime(agent.heartbeatWindowStartTime || AGENT_HEARTBEAT_DEFAULT_WINDOW_START_TIME);
    setAgentHeartbeatWindowEndTime(agent.heartbeatWindowEndTime || AGENT_HEARTBEAT_DEFAULT_WINDOW_END_TIME);
    setAgentHeartbeatPrompt(agent.heartbeatPrompt || AGENT_HEARTBEAT_DEFAULT_PROMPT);
    setAgentAlwaysOnEnabled(agent.alwaysOnEnabled === true);
    setAgentWorkboardDispatchEnabled(agent.alwaysOnWorkboardDispatchEnabled === true);
    setAgentWorkboardDispatchProjectIds([...(agent.alwaysOnWorkboardProjectIds || [])]);
    setAgentToolsetIds([...(agent.toolsetIds ?? AGENT_BUILDER_DEFAULT_TOOLSET_IDS)]);
    setAgentDeferredToolDiscoveryEnabled(agent.deferredToolDiscoveryEnabled === true);
    const resolvedSkillMode =
      agent.skillAutomationMode === 'automatic' || agent.skillAutomationMode === 'approval' || agent.skillAutomationMode === 'off'
        ? agent.skillAutomationMode
        : agent.autoSkillEnabled
          ? (agent.autoSkillAutoPromoteLowRisk ? 'automatic' : 'approval')
          : 'off';
    setAgentSkillAutomationMode(resolvedSkillMode);
    setAgentMemoryWriteMode(
      agent.memoryWriteMode === 'automatic' || agent.memoryWriteMode === 'approval' || agent.memoryWriteMode === 'off'
        ? agent.memoryWriteMode
        : 'automatic'
    );
    setAgentChatRecallMode(agent.chatRecallMode ?? 'full');
    setAgentMemoryNotificationsEnabled(agent.memoryNotificationsEnabled ?? true);
    setAgentSubagentsEnabled(Boolean(agent.subagentsEnabled));
    syncAgentSubagentTextFields({
      maxChildren: String(agent.subagentMaxChildren ?? 3),
      maxDepth: String(agent.subagentMaxDepth ?? 1),
      allowedAgentIds: (agent.subagentAllowedAgentIds || []).join(', '),
      runTimeoutSeconds: String(Math.max(15, Math.round((agent.subagentRunTimeoutMs ?? (20 * 60 * 1000)) / 1000))),
    });
    setAgentSubagentAutoRelayCompletions(agent.subagentAutoRelayCompletions ?? true);
    setAgentSubagentDefaultMode(agent.subagentDefaultMode === 'session' ? 'session' : 'run');
    setChildModelMode(agent.subagentUseParentModel ? 'parent' : agent.subagentDefaultModel ? 'fixed' : 'child');
    applyAgentSubagentDefaultModelForm(agent.subagentDefaultModel ?? selectedModel ?? AGENT_FALLBACK_MODEL);
    setAgentSubagentInheritWorkingDirectory(agent.subagentInheritWorkingDirectory ?? true);
    setAgentSubagentInheritAttachedFiles(agent.subagentInheritAttachedFiles ?? true);
    setAgentSubagentInheritPrivacyMode(agent.subagentInheritPrivacyMode ?? true);
    setAgentPermissionProfileEnabled(Boolean(agent.permissionProfile?.enabled));
    setAgentPermissionFileAllowWorkspaceWritesWithoutPrompt(
      agent.permissionProfile?.file?.allowWorkspaceWritesWithoutPrompt ?? true
    );
    setAgentPermissionFileAllowTaskScopedAllowAll(
      agent.permissionProfile?.file?.allowTaskScopedAllowAll ?? true
    );
    setAgentPermissionFileDefaultDecision(agent.permissionProfile?.file?.defaultDecision ?? 'prompt');
    setAgentPermissionRuntimeDefaultToolDecision(agent.permissionProfile?.runtime?.defaultToolDecision ?? 'prompt');
    setAgentPermissionRuntimeDefaultQuestionDecision(agent.permissionProfile?.runtime?.defaultQuestionDecision ?? 'prompt');
    const agentAllowedToolNamesText = formatAllowlist(agent.permissionProfile?.runtime?.allowedToolNames || []);
    const agentBlockedToolNamesText = formatAllowlist(agent.permissionProfile?.runtime?.blockedToolNames || []);
    setAgentPermissionAllowedToolNames(agentAllowedToolNamesText);
    setAgentPermissionBlockedToolNames(agentBlockedToolNamesText);
    if (agentPermissionAllowedToolNamesRef.current) {
      agentPermissionAllowedToolNamesRef.current.value = agentAllowedToolNamesText;
    }
    if (agentPermissionBlockedToolNamesRef.current) {
      agentPermissionBlockedToolNamesRef.current.value = agentBlockedToolNamesText;
    }
    setSavedAgentPermissionProfileSnapshot(
      createAgentPermissionProfileSnapshot({
        enabled: Boolean(agent.permissionProfile?.enabled),
        fileAllowWorkspaceWritesWithoutPrompt:
          agent.permissionProfile?.file?.allowWorkspaceWritesWithoutPrompt ?? true,
        fileAllowTaskScopedAllowAll:
          agent.permissionProfile?.file?.allowTaskScopedAllowAll ?? true,
        fileDefaultDecision: agent.permissionProfile?.file?.defaultDecision ?? 'prompt',
        runtimeDefaultToolDecision: agent.permissionProfile?.runtime?.defaultToolDecision ?? 'prompt',
        runtimeDefaultQuestionDecision: agent.permissionProfile?.runtime?.defaultQuestionDecision ?? 'prompt',
        allowedToolNamesText: agentAllowedToolNamesText,
        blockedToolNamesText: agentBlockedToolNamesText,
      })
    );
    setAgentError(null);
    setAgentFormVersion((prev) => prev + 1);
  };

  const handleAgentAvatarImageDataUrlChange = async (imageDataUrl: string | undefined) => {
    setAgentAvatarImageDataUrl(imageDataUrl);
    if (!agentFormId) return;

    const existing = agents.find((agent) => agent.id === agentFormId);
    if (!existing) return;

    setAgentError(null);
    try {
      await upsertAgent({
        id: existing.id,
        name: existing.name,
        roleName: existing.roleName,
        description: existing.description,
        avatar: agentAvatar ?? existing.avatar,
        avatarColor: agentAvatarColor ?? existing.avatarColor,
        avatarImageDataUrl: imageDataUrl || undefined,
        workspaceRoot: existing.workspaceRoot,
        systemPromptAppend: existing.systemPromptAppend,
      });
    } catch (err) {
      setAgentError(err instanceof Error ? err.message : 'Unable to save avatar image.');
    }
  };

  const revertAgentPermissionProfileChanges = () => {
    try {
      const saved = JSON.parse(savedAgentPermissionProfileSnapshot) as {
        enabled?: boolean;
        file?: {
          allowWorkspaceWritesWithoutPrompt?: boolean;
          allowTaskScopedAllowAll?: boolean;
          defaultDecision?: PermissionPolicyAction;
        };
        runtime?: {
          defaultToolDecision?: PermissionPolicyAction;
          defaultQuestionDecision?: PermissionPolicyAction;
          allowedToolNames?: string[];
          blockedToolNames?: string[];
        };
      };
      setAgentPermissionProfileEnabled(Boolean(saved.enabled));
      setAgentPermissionFileAllowWorkspaceWritesWithoutPrompt(
        saved.file?.allowWorkspaceWritesWithoutPrompt ?? true
      );
      setAgentPermissionFileAllowTaskScopedAllowAll(
        saved.file?.allowTaskScopedAllowAll ?? true
      );
      setAgentPermissionFileDefaultDecision(saved.file?.defaultDecision ?? 'prompt');
      setAgentPermissionRuntimeDefaultToolDecision(saved.runtime?.defaultToolDecision ?? 'prompt');
      setAgentPermissionRuntimeDefaultQuestionDecision(saved.runtime?.defaultQuestionDecision ?? 'prompt');
      const agentAllowedToolNamesText = formatAllowlist(saved.runtime?.allowedToolNames || []);
      const agentBlockedToolNamesText = formatAllowlist(saved.runtime?.blockedToolNames || []);
      setAgentPermissionAllowedToolNames(agentAllowedToolNamesText);
      setAgentPermissionBlockedToolNames(agentBlockedToolNamesText);
      if (agentPermissionAllowedToolNamesRef.current) {
        agentPermissionAllowedToolNamesRef.current.value = agentAllowedToolNamesText;
      }
      if (agentPermissionBlockedToolNamesRef.current) {
        agentPermissionBlockedToolNamesRef.current.value = agentBlockedToolNamesText;
      }
      setAgentError(null);
    } catch (err) {
      console.error('Failed to revert agent permission profile changes:', err);
      setAgentError('Unable to revert permission profile changes.');
    }
  };

  const handleSelectAgentWorkspace = async () => {
    const accomplish = getAccomplish();
    try {
      const folder = await accomplish.selectFolder();
      if (folder) {
        setAgentWorkspaceRoot(folder);
        if (agentWorkspaceInputRef.current) {
          agentWorkspaceInputRef.current.value = folder;
        }
      }
    } catch (err) {
      console.error('Failed to select agent workspace:', err);
    }
  };

  const handleSaveAgent = async () => {
    const trimmedName = (agentNameInputRef.current?.value ?? agentName).trim();
    if (!trimmedName) {
      setAgentError('Agent name is required.');
      return;
    }
    setAgentName(trimmedName);
    const roleNameValue = (agentRoleNameInputRef.current?.value ?? agentRoleName).trim();
    const descriptionValue = (agentDescriptionInputRef.current?.value ?? agentDescription).trim();
    const workspaceValue = (agentWorkspaceInputRef.current?.value ?? agentWorkspaceRoot).trim();
    const systemPromptValue = (agentSystemPromptInputRef.current?.value ?? agentSystemPrompt).trim();
    let loopMaxIterationsValue = AGENT_LOOP_DEFAULT_MAX_ITERATIONS;
    let loopTimeoutSecondsValue = AGENT_LOOP_DEFAULT_TIMEOUT_SECONDS;
    let heartbeatIntervalMinutesValue = AGENT_HEARTBEAT_DEFAULT_INTERVAL_MINUTES;
    let heartbeatDailyTimeValue = AGENT_HEARTBEAT_DEFAULT_DAILY_TIME;
    let heartbeatTimeZoneValue = AGENT_HEARTBEAT_DEFAULT_TIME_ZONE;
    let heartbeatWindowStartValue = AGENT_HEARTBEAT_DEFAULT_WINDOW_START_TIME;
    let heartbeatWindowEndValue = AGENT_HEARTBEAT_DEFAULT_WINDOW_END_TIME;
    let subagentMaxChildrenValue = 3;
    let subagentMaxDepthValue = 1;
    let subagentRunTimeoutSecondsValue = 1200;
    const subagentFormValues = readAgentSubagentTextFields();
    try {
      loopMaxIterationsValue = parseIntegerSetting(
        agentLoopMaxIterationsInputRef.current?.value ?? agentLoopMaxIterations,
        AGENT_LOOP_DEFAULT_MAX_ITERATIONS,
        1,
        20,
        'Loop max iterations'
      );
      loopTimeoutSecondsValue = parseIntegerSetting(
        agentLoopTimeoutInputRef.current?.value ?? agentLoopTimeoutSeconds,
        AGENT_LOOP_DEFAULT_TIMEOUT_SECONDS,
        15,
        3600,
        'Loop timeout (seconds)'
      );
      heartbeatIntervalMinutesValue = parseIntegerSetting(
        agentHeartbeatIntervalInputRef.current?.value ?? agentHeartbeatIntervalMinutes,
        AGENT_HEARTBEAT_DEFAULT_INTERVAL_MINUTES,
        1,
        1_440,
        'Heartbeat interval (minutes)'
      );
      heartbeatDailyTimeValue = parseTimeOfDaySetting(
        agentHeartbeatDailyTimeInputRef.current?.value ?? agentHeartbeatDailyTime,
        'Heartbeat daily time',
        AGENT_HEARTBEAT_DEFAULT_DAILY_TIME
      );
      heartbeatTimeZoneValue = parseTimeZoneSetting(
        agentHeartbeatTimeZoneInputRef.current?.value ?? agentHeartbeatTimeZone,
        'Heartbeat time zone',
        AGENT_HEARTBEAT_DEFAULT_TIME_ZONE
      );
      heartbeatWindowStartValue = parseTimeOfDaySetting(
        agentHeartbeatWindowStartInputRef.current?.value ?? agentHeartbeatWindowStartTime,
        'Heartbeat window start',
        AGENT_HEARTBEAT_DEFAULT_WINDOW_START_TIME
      );
      heartbeatWindowEndValue = parseTimeOfDaySetting(
        agentHeartbeatWindowEndInputRef.current?.value ?? agentHeartbeatWindowEndTime,
        'Heartbeat window end',
        AGENT_HEARTBEAT_DEFAULT_WINDOW_END_TIME
      );
      subagentMaxChildrenValue = parseIntegerSetting(
        subagentFormValues.maxChildren,
        3,
        1,
        12,
        'Subagent max children'
      );
      subagentMaxDepthValue = parseIntegerSetting(
        subagentFormValues.maxDepth,
        1,
        1,
        4,
        'Subagent max depth'
      );
      subagentRunTimeoutSecondsValue = parseIntegerSetting(
        subagentFormValues.runTimeoutSeconds,
        1200,
        15,
        3600,
        'Subagent timeout (seconds)'
      );
    } catch (error) {
      setAgentError(error instanceof Error ? error.message : 'Invalid numeric agent settings.');
      return;
    }
    const heartbeatPromptValue = (agentHeartbeatPromptInputRef.current?.value ?? agentHeartbeatPrompt).trim();
    setAgentRoleName(roleNameValue);
    setAgentDescription(descriptionValue);
    setAgentWorkspaceRoot(workspaceValue);
    setAgentSystemPrompt(systemPromptValue);
    setAgentLoopMaxIterations(String(loopMaxIterationsValue));
    setAgentLoopTimeoutSeconds(String(loopTimeoutSecondsValue));
    setAgentHeartbeatIntervalMinutes(String(heartbeatIntervalMinutesValue));
    setAgentHeartbeatDailyTime(heartbeatDailyTimeValue);
    setAgentHeartbeatTimeZone(heartbeatTimeZoneValue);
    setAgentHeartbeatWindowStartTime(heartbeatWindowStartValue);
    setAgentHeartbeatWindowEndTime(heartbeatWindowEndValue);
    setAgentHeartbeatPrompt(heartbeatPromptValue || AGENT_HEARTBEAT_DEFAULT_PROMPT);
    syncAgentSubagentTextFields({
      maxChildren: String(subagentMaxChildrenValue),
      maxDepth: String(subagentMaxDepthValue),
      allowedAgentIds: subagentFormValues.allowedAgentIds,
      runTimeoutSeconds: String(subagentRunTimeoutSecondsValue),
    });
    const heartbeatEnabledForSave = agentLoopEnabled ? agentHeartbeatEnabled : false;
    if (!agentLoopEnabled && agentHeartbeatEnabled) {
      setAgentHeartbeatEnabled(false);
    }
    const agentModelValues = readAgentModelTextFields();
    syncAgentModelTextFields(agentModelValues);
    const subagentModelValues = readAgentSubagentTextFields();
    syncAgentSubagentTextFields({
      defaultModelId: subagentModelValues.defaultModelId,
      defaultModelBaseUrl: subagentModelValues.defaultModelBaseUrl,
    });
    const selectedModelOverride = normalizeAgentSelectedModel();
    const subagentDefaultModel = normalizeAgentSubagentDefaultModel();
    if (agentModelOverrideEnabled && !selectedModelOverride) {
      setAgentError('Model is required when agent override is enabled.');
      return;
    }
    if (agentSubagentDefaultModelEnabled && !subagentDefaultModel) {
      setAgentError('Default subagent model is required when subagent model override is enabled.');
      return;
    }
    const subagentAllowedAgentIds = subagentFormValues.allowedAgentIds
      .split(/[\s,]+/)
      .map((value) => value.trim().toLowerCase())
      .filter(Boolean);
    const agentAllowedToolNamesText = agentPermissionAllowedToolNamesRef.current?.value ?? agentPermissionAllowedToolNames;
    const agentBlockedToolNamesText = agentPermissionBlockedToolNamesRef.current?.value ?? agentPermissionBlockedToolNames;
    setAgentPermissionAllowedToolNames(agentAllowedToolNamesText);
    setAgentPermissionBlockedToolNames(agentBlockedToolNamesText);
    const appearanceAccentColorValue = (agentAppearanceAccentColorInputRef.current?.value ?? agentAppearanceAccentColor).trim();
    const agentAvatarFrameValue = agentAvatarFrameInputRef.current?.value ?? agentAvatarFrame;
    const agentAnswerStyleValue = agentAnswerStyleInputRef.current?.value ?? agentAnswerStyle;
    const agentChatBackgroundIdValue = agentChatBackgroundId;
    const agentPresenceAnimationValue = agentPresenceAnimationInputRef.current?.value ?? agentPresenceAnimation;
    const agentReactionModeValue = (agentReactionModeInputRef.current?.value ?? agentReactionMode) as AgentReactionModeOption;
    const agentShowAvatarOnAnswersValue = agentShowAvatarOnAnswersInputRef.current?.checked ?? agentShowAvatarOnAnswers;
    setAgentAvatarFrame(agentAvatarFrameValue);
    setAgentAppearanceAccentColor(appearanceAccentColorValue);
    setAgentAnswerStyle(agentAnswerStyleValue);
    setAgentChatBackgroundId(agentChatBackgroundIdValue);
    setAgentPresenceAnimation(agentPresenceAnimationValue);
    setAgentReactionMode(agentReactionModeValue);
    setAgentShowAvatarOnAnswers(agentShowAvatarOnAnswersValue);
    const appearance = {
      avatarFrame: agentAvatarFrameValue !== 'none' ? agentAvatarFrameValue : undefined,
      accentColor: appearanceAccentColorValue || undefined,
      answerStyle: agentAnswerStyleValue !== 'balanced' ? agentAnswerStyleValue : undefined,
      chatRichAnswers: agents.find(a=>a.id===agentFormId)?.appearance?.chatRichAnswers,
      buildRichAnswers: agents.find(a=>a.id===agentFormId)?.appearance?.buildRichAnswers,
      chatBackgroundId: agentChatBackgroundIdValue !== DEFAULT_CHAT_BACKGROUND_ID ? agentChatBackgroundIdValue : undefined,
      showAvatarOnAnswers: agentShowAvatarOnAnswersValue ? undefined : false,
      presenceAnimation: agentPresenceAnimationValue !== 'none' ? agentPresenceAnimationValue : undefined,
      reactionMode: agentReactionModeValue !== 'minimal' ? agentReactionModeValue : undefined,
    };
    const agentAppearance = Object.values(appearance).some((entry) => entry !== undefined)
      ? appearance
      : null;
    const permissionProfile = agentPermissionProfileEnabled
      ? {
        enabled: true,
        file: {
          allowWorkspaceWritesWithoutPrompt: agentPermissionFileAllowWorkspaceWritesWithoutPrompt,
          allowTaskScopedAllowAll: agentPermissionFileAllowTaskScopedAllowAll,
          defaultDecision: agentPermissionFileDefaultDecision,
        },
        runtime: {
          defaultToolDecision: agentPermissionRuntimeDefaultToolDecision,
          defaultQuestionDecision: agentPermissionRuntimeDefaultQuestionDecision,
          allowedToolNames: parseAllowlist(agentAllowedToolNamesText),
          blockedToolNames: parseAllowlist(agentBlockedToolNamesText),
        },
      }
      : null;
    setAgentSaving(true);
    setAgentError(null);
    try {
      const savedAgent = await upsertAgent({
        id: agentFormId || undefined,
        name: trimmedName,
        roleName: roleNameValue || undefined,
        description: descriptionValue || undefined,
        avatar: agentAvatar || undefined,
        avatarColor: agentAvatarColor || undefined,
        avatarImageDataUrl: agentAvatarImageDataUrl || undefined,
        appearance: agentAppearance,
        workspaceRoot: workspaceValue || undefined,
        systemPromptAppend: systemPromptValue || undefined,
        selectedModel: selectedModelOverride,
        agenticLoopEnabled: agentLoopEnabled,
        agenticLoopMaxIterations: loopMaxIterationsValue,
        agenticLoopTimeoutMs: loopTimeoutSecondsValue * 1000,
        heartbeatEnabled: heartbeatEnabledForSave,
        heartbeatScheduleMode: agentHeartbeatScheduleMode,
        heartbeatIntervalMinutes: heartbeatIntervalMinutesValue,
        heartbeatIntervalSeconds: heartbeatIntervalMinutesValue * 60,
        heartbeatDailyTime: heartbeatDailyTimeValue,
        heartbeatTimeZone: heartbeatTimeZoneValue,
        heartbeatWindowEnabled: agentHeartbeatWindowEnabled,
        heartbeatWindowStartTime: heartbeatWindowStartValue,
        heartbeatWindowEndTime: heartbeatWindowEndValue,
        heartbeatPrompt: (heartbeatPromptValue || AGENT_HEARTBEAT_DEFAULT_PROMPT),
        alwaysOnEnabled: agentAlwaysOnEnabled,
        alwaysOnWorkboardDispatchEnabled: agentWorkboardDispatchEnabled,
        alwaysOnWorkboardProjectIds: agentWorkboardDispatchProjectIds,
        toolsetIds: agentToolsetIds,
        deferredToolDiscoveryEnabled: agentDeferredToolDiscoveryEnabled,
        autoSkillEnabled: agentSkillAutomationMode !== 'off',
        autoSkillAutoPromoteLowRisk: agentSkillAutomationMode === 'automatic',
        skillAutomationMode: agentSkillAutomationMode,
        chatRecallMode: agentChatRecallMode,
        memoryWriteMode: agentMemoryWriteMode,
        memoryNotificationsEnabled: agentMemoryNotificationsEnabled,
        subagentsEnabled: agentSubagentsEnabled,
        subagentMaxChildren: subagentMaxChildrenValue,
        subagentMaxDepth: subagentMaxDepthValue,
        subagentAllowedAgentIds,
        subagentAutoRelayCompletions: agentSubagentAutoRelayCompletions,
        subagentUseParentModel: childModelMode === 'parent',
        subagentDefaultModel,
        subagentRunTimeoutMs: subagentRunTimeoutSecondsValue * 1000,
        subagentDefaultMode: agentSubagentDefaultMode,
        subagentInheritWorkingDirectory: agentSubagentInheritWorkingDirectory,
        subagentInheritAttachedFiles: agentSubagentInheritAttachedFiles,
        subagentInheritPrivacyMode: agentSubagentInheritPrivacyMode,
        permissionProfile,
      });
      await refreshAlwaysOnStatus();
      await refreshPermissionPolicyOpenCodePreview(agentFormId || activeAgentId || undefined);
      selectWorkspaceAgent(savedAgent.id);
      resetAgentForm();
    } catch (err) {
      setAgentError(err instanceof Error ? err.message : 'Unable to save agent.');
    } finally {
      setAgentSaving(false);
    }
  };

  const handleDeleteAgent = async (agentId: string) => {
    setAgentError(null);
    try {
      await deleteAgent(agentId);
    } catch (err) {
      setAgentError(err instanceof Error ? err.message : 'Unable to delete agent.');
    }
  };

  const handleSetActiveAgent = async (agentId: string) => {
    setAgentError(null);
    try {
      await setActiveAgent(agentId);
      await refreshSchedules();
    } catch (err) {
      setAgentError(err instanceof Error ? err.message : 'Unable to set active agent.');
    }
  };

  const handleSetDefaultAgent = async (agentId: string) => {
    setAgentError(null);
    try {
      await setDefaultAgent(agentId);
    } catch (err) {
      setAgentError(err instanceof Error ? err.message : 'Unable to set default agent.');
    }
  };

  const handleToggleAgentAlwaysOn = async (agent: AgentProfile, enabled: boolean) => {
    setAgentError(null);
    try {
      const accomplish = getAccomplish();
      await accomplish.setAgentAlwaysOn(agent.id, enabled);
      await loadAgents();
      await refreshAlwaysOnStatus();
    } catch (err) {
      setAgentError(err instanceof Error ? err.message : 'Unable to update always-on status.');
    }
  };

  const handleToggleAgentDeferredToolDiscovery = async (agent: AgentProfile, enabled: boolean) => {
    setAgentError(null);
    try {
      await upsertAgent(createAgentDeferredToolDiscoveryUpdate(agent, enabled));
      if (agentFormId === agent.id) {
        setAgentDeferredToolDiscoveryEnabled(enabled);
      }
      await loadAgents();
    } catch (err) {
      setAgentError(err instanceof Error ? err.message : 'Unable to update on-demand tool discovery.');
    }
  };

  const handleRunChatToolCompatibilityCheck = async (agent: AgentProfile) => {
    setCompatibilityAgentId(agent.id);
    setChatToolCompatibilityResult(null);
    const model = agent.id === agentFormId
      ? (agentModelOverrideEnabled ? normalizeAgentSelectedModel() : selectedModel)
      : (agent.selectedModel ?? selectedModel);
    const deferredToolDiscoveryEnabled = agent.id === agentFormId
      ? agentDeferredToolDiscoveryEnabled
      : agent.deferredToolDiscoveryEnabled === true;

    if (agent.id === agentFormId && agentModelOverrideEnabled && !model) {
      setChatToolCompatibilityError('Select a model before running the compatibility check.');
      return;
    }

    setChatToolCompatibilityRunningAgentId(agent.id);
    setChatToolCompatibilityError(null);
    try {
      const accomplish = getAccomplish();
      const result = await accomplish.runChatToolCompatibilityCheck({
        agentId: agent.id,
        model,
        deferredToolDiscoveryEnabled,
      });
      setChatToolCompatibilityResult(result);
    } catch (err) {
      setChatToolCompatibilityError(err instanceof Error ? err.message : 'Unable to run Chat tool compatibility check.');
    } finally {
      setChatToolCompatibilityRunningAgentId(null);
    }
  };

  const resetAgentBuilderDraft = (options?: { preserveStatus?: boolean }) => {
    setAgentBuilderStepIndex(0);
    setAgentBuilderCloneSourceId('');
    syncAgentBuilderTextFields({
      name: '',
      roleName: '',
      description: '',
      workspaceRoot: '',
      systemPrompt: '',
      subagentMaxChildren: '3',
      subagentMaxDepth: '1',
      subagentAllowedAgentIds: '',
      appearanceAccentColor: '',
    });
    setAgentBuilderModelOverrideEnabled(false);
    applyAgentBuilderModelForm(selectedModel ?? AGENT_FALLBACK_MODEL);
    setAgentBuilderToolsetIds([...AGENT_BUILDER_DEFAULT_TOOLSET_IDS]);
    setAgentBuilderDeferredToolDiscoveryEnabled(false);
    setAgentBuilderSkillAutomationMode('automatic');
    setAgentBuilderMemoryWriteMode('automatic');
    setAgentBuilderChatRecallMode('full');
    setAgentBuilderMemoryNotificationsEnabled(true);
    setAgentBuilderLoopEnabled(false);
    setAgentBuilderAlwaysOnEnabled(false);
    setAgentBuilderSubagentsEnabled(false);
    setBuilderUseParentModel(false);
    setAgentBuilderAvatar(undefined);
    setAgentBuilderAvatarColor(undefined);
    setAgentBuilderAvatarImageDataUrl(undefined);
    setAgentBuilderAvatarFrame('none');
    setAgentBuilderAnswerStyle('balanced');
    setAgentBuilderChatBackgroundId(DEFAULT_CHAT_BACKGROUND_ID);
    setAgentBuilderShowAvatarOnAnswers(true);
    setAgentBuilderPresenceAnimation('none');
    setAgentBuilderReactionMode('minimal');
    setAgentBuilderError(null);
    setAgentBuilderReadinessResult(null);
    setAgentBuilderReadinessError(null);
    if (!options?.preserveStatus) {
      setAgentBuilderStatus(null);
    }
  };

  const applyAgentBuilderCloneSource = (agent: AgentProfile) => {
    setAgentBuilderCloneSourceId(agent.id);
    setAgentBuilderStepIndex(0);
    syncAgentBuilderTextFields({
      name: `${agent.name} copy`,
      roleName: agent.roleName || '',
      description: agent.description || '',
      workspaceRoot: agent.workspaceRoot || '',
      systemPrompt: agent.systemPromptAppend || '',
      subagentMaxChildren: String(agent.subagentMaxChildren ?? 3),
      subagentMaxDepth: String(agent.subagentMaxDepth ?? 1),
      subagentAllowedAgentIds: (agent.subagentAllowedAgentIds || []).join(', '),
      appearanceAccentColor: agent.appearance?.accentColor || '',
    });
    setAgentBuilderModelOverrideEnabled(Boolean(agent.selectedModel));
    applyAgentBuilderModelForm(agent.selectedModel ?? selectedModel ?? AGENT_FALLBACK_MODEL);
    setAgentBuilderToolsetIds(
      Array.isArray(agent.toolsetIds)
        ? [...agent.toolsetIds]
        : [...AGENT_BUILDER_DEFAULT_TOOLSET_IDS]
    );
    setAgentBuilderDeferredToolDiscoveryEnabled(agent.deferredToolDiscoveryEnabled === true);
    const resolvedSkillMode =
      agent.skillAutomationMode === 'automatic' || agent.skillAutomationMode === 'approval' || agent.skillAutomationMode === 'off'
        ? agent.skillAutomationMode
        : agent.autoSkillEnabled
          ? (agent.autoSkillAutoPromoteLowRisk ? 'automatic' : 'approval')
          : 'off';
    setAgentBuilderSkillAutomationMode(resolvedSkillMode);
    setAgentBuilderMemoryWriteMode(
      agent.memoryWriteMode === 'automatic' || agent.memoryWriteMode === 'approval' || agent.memoryWriteMode === 'off'
        ? agent.memoryWriteMode
        : 'automatic'
    );
    setAgentBuilderChatRecallMode(agent.chatRecallMode ?? 'full');
    setAgentBuilderMemoryNotificationsEnabled(agent.memoryNotificationsEnabled ?? true);
    setAgentBuilderLoopEnabled(Boolean(agent.agenticLoopEnabled));
    setAgentBuilderAlwaysOnEnabled(agent.alwaysOnEnabled === true);
    setAgentBuilderSubagentsEnabled(Boolean(agent.subagentsEnabled));
    setBuilderUseParentModel(Boolean(agent.subagentUseParentModel));
    setAgentBuilderAvatar(agent.avatar);
    setAgentBuilderAvatarColor(agent.avatarColor);
    setAgentBuilderAvatarImageDataUrl(agent.avatarImageDataUrl);
    setAgentBuilderAvatarFrame(agent.appearance?.avatarFrame || 'none');
    setAgentBuilderAnswerStyle(agent.appearance?.answerStyle || 'balanced');
    setAgentBuilderChatBackgroundId(agent.appearance?.chatBackgroundId || DEFAULT_CHAT_BACKGROUND_ID);
    setAgentBuilderShowAvatarOnAnswers(agent.appearance?.showAvatarOnAnswers !== false);
    setAgentBuilderPresenceAnimation(agent.appearance?.presenceAnimation || 'none');
    setAgentBuilderReactionMode(
      agent.appearance?.reactionMode === 'off'
        || agent.appearance?.reactionMode === 'standard'
        || agent.appearance?.reactionMode === 'playful'
        || agent.appearance?.reactionMode === 'minimal'
        ? agent.appearance.reactionMode
        : 'minimal'
    );
    setAgentBuilderStatus(`Loaded ${agent.name} as the starting point.`);
    setAgentBuilderError(null);
    setAgentBuilderReadinessResult(null);
    setAgentBuilderReadinessError(null);
  };

  const handleAgentBuilderCloneSourceChange = (agentId: string) => {
    if (!agentId) {
      resetAgentBuilderDraft();
      return;
    }
    const source = agents.find((agent) => agent.id === agentId);
    if (!source) {
      setAgentBuilderError('Unable to find that agent.');
      return;
    }
    applyAgentBuilderCloneSource(source);
  };

  const handleSelectAgentBuilderWorkspace = async () => {
    const accomplish = getAccomplish();
    try {
      const folder = await accomplish.selectFolder();
      if (folder) {
        syncAgentBuilderTextFields({ workspaceRoot: folder });
      }
    } catch (err) {
      console.error('Failed to select agent builder workspace:', err);
      setAgentBuilderError('Unable to select workspace folder.');
    }
  };

  const createAgentBuilderAppearance = () => {
    const formValues = readAgentBuilderTextFields();
    const appearance = {
      avatarFrame: agentBuilderAvatarFrame !== 'none' ? agentBuilderAvatarFrame : undefined,
      accentColor: formValues.appearanceAccentColor.trim() || undefined,
      answerStyle: agentBuilderAnswerStyle !== 'balanced' ? agentBuilderAnswerStyle : undefined,
      chatBackgroundId: agentBuilderChatBackgroundId !== DEFAULT_CHAT_BACKGROUND_ID ? agentBuilderChatBackgroundId : undefined,
      showAvatarOnAnswers: agentBuilderShowAvatarOnAnswers ? undefined : false,
      presenceAnimation: agentBuilderPresenceAnimation !== 'none' ? agentBuilderPresenceAnimation : undefined,
      reactionMode: agentBuilderReactionMode !== 'minimal' ? agentBuilderReactionMode : undefined,
    };
    return Object.values(appearance).some((entry) => entry !== undefined)
      ? appearance
      : null;
  };

  const handleSaveAgentBuilder = async () => {
    const formValues = readAgentBuilderTextFields();
    const trimmedName = formValues.name.trim();
    if (!trimmedName) {
      setAgentBuilderError('Agent name is required.');
      setAgentBuilderStepIndex(0);
      return;
    }

    const selectedModelOverride = normalizeAgentBuilderSelectedModel();
    if (agentBuilderModelOverrideEnabled && !selectedModelOverride) {
      setAgentBuilderError('Model is required when agent override is enabled.');
      setAgentBuilderStepIndex(1);
      return;
    }

    let subagentMaxChildrenValue = 3;
    let subagentMaxDepthValue = 1;
    try {
      subagentMaxChildrenValue = parseIntegerSetting(
        formValues.subagentMaxChildren,
        3,
        1,
        12,
        'Subagent max children'
      );
      subagentMaxDepthValue = parseIntegerSetting(
        formValues.subagentMaxDepth,
        1,
        1,
        4,
        'Subagent max depth'
      );
    } catch (error) {
      setAgentBuilderError(error instanceof Error ? error.message : 'Invalid subagent settings.');
      setAgentBuilderStepIndex(5);
      return;
    }

    const sourceAgent = agentBuilderCloneSourceId
      ? agents.find((agent) => agent.id === agentBuilderCloneSourceId)
      : null;
    const subagentAllowedAgentIds = formValues.subagentAllowedAgentIds
      .split(/[\s,]+/)
      .map((value) => value.trim().toLowerCase())
      .filter(Boolean);
    const config: AgentConfig = {
      name: trimmedName,
      roleName: formValues.roleName.trim() || undefined,
      description: formValues.description.trim() || undefined,
      avatar: agentBuilderAvatar || undefined,
      avatarColor: agentBuilderAvatarColor || undefined,
      avatarImageDataUrl: agentBuilderAvatarImageDataUrl || undefined,
      appearance: createAgentBuilderAppearance(),
      workspaceRoot: formValues.workspaceRoot.trim() || undefined,
      systemPromptAppend: formValues.systemPrompt.trim() || undefined,
      selectedModel: selectedModelOverride,
      toolsetIds: agentBuilderToolsetIds,
      deferredToolDiscoveryEnabled: agentBuilderDeferredToolDiscoveryEnabled,
      agenticLoopEnabled: agentBuilderLoopEnabled,
      agenticLoopMaxIterations: sourceAgent?.agenticLoopMaxIterations ?? AGENT_LOOP_DEFAULT_MAX_ITERATIONS,
      agenticLoopTimeoutMs: sourceAgent?.agenticLoopTimeoutMs ?? (AGENT_LOOP_DEFAULT_TIMEOUT_SECONDS * 1000),
      heartbeatEnabled: sourceAgent?.heartbeatEnabled ?? false,
      heartbeatScheduleMode: sourceAgent?.heartbeatScheduleMode ?? 'interval',
      heartbeatIntervalMinutes: sourceAgent?.heartbeatIntervalMinutes ?? AGENT_HEARTBEAT_DEFAULT_INTERVAL_MINUTES,
      heartbeatIntervalSeconds: sourceAgent?.heartbeatIntervalSeconds ?? (AGENT_HEARTBEAT_DEFAULT_INTERVAL_MINUTES * 60),
      heartbeatDailyTime: sourceAgent?.heartbeatDailyTime ?? AGENT_HEARTBEAT_DEFAULT_DAILY_TIME,
      heartbeatTimeZone: sourceAgent?.heartbeatTimeZone ?? AGENT_HEARTBEAT_DEFAULT_TIME_ZONE,
      heartbeatWindowEnabled: sourceAgent?.heartbeatWindowEnabled ?? false,
      heartbeatWindowStartTime: sourceAgent?.heartbeatWindowStartTime ?? AGENT_HEARTBEAT_DEFAULT_WINDOW_START_TIME,
      heartbeatWindowEndTime: sourceAgent?.heartbeatWindowEndTime ?? AGENT_HEARTBEAT_DEFAULT_WINDOW_END_TIME,
      heartbeatPrompt: sourceAgent?.heartbeatPrompt ?? AGENT_HEARTBEAT_DEFAULT_PROMPT,
      alwaysOnEnabled: agentBuilderAlwaysOnEnabled,
      autoSkillEnabled: agentBuilderSkillAutomationMode !== 'off',
      autoSkillAutoPromoteLowRisk: agentBuilderSkillAutomationMode === 'automatic',
      skillAutomationMode: agentBuilderSkillAutomationMode,
      chatRecallMode: agentBuilderChatRecallMode,
      memoryWriteMode: agentBuilderMemoryWriteMode,
      memoryNotificationsEnabled: agentBuilderMemoryNotificationsEnabled,
      subagentsEnabled: agentBuilderSubagentsEnabled,
      subagentMaxChildren: subagentMaxChildrenValue,
      subagentMaxDepth: subagentMaxDepthValue,
      subagentAllowedAgentIds,
      subagentAutoRelayCompletions: sourceAgent?.subagentAutoRelayCompletions ?? true,
      subagentUseParentModel: builderUseParentModel,
      subagentDefaultModel: builderUseParentModel ? null : sourceAgent?.subagentDefaultModel ?? null,
      subagentRunTimeoutMs: sourceAgent?.subagentRunTimeoutMs ?? (20 * 60 * 1000),
      subagentDefaultMode: sourceAgent?.subagentDefaultMode ?? 'run',
      subagentInheritWorkingDirectory: sourceAgent?.subagentInheritWorkingDirectory ?? true,
      subagentInheritAttachedFiles: sourceAgent?.subagentInheritAttachedFiles ?? true,
      subagentInheritPrivacyMode: sourceAgent?.subagentInheritPrivacyMode ?? true,
      ...(sourceAgent?.permissionProfile ? { permissionProfile: sourceAgent.permissionProfile } : {}),
    };

    setAgentBuilderSaving(true);
    setAgentBuilderError(null);
    setAgentBuilderStatus(null);
    try {
      const savedAgent = await upsertAgent(config);
      await refreshAlwaysOnStatus();
      selectWorkspaceAgent(savedAgent.id);
      setAgentBuilderExpanded(false);
      setAgentBuilderStatus(`${savedAgent.name} created. It is available in the agent list.`);
      resetAgentBuilderDraft({ preserveStatus: true });
    } catch (err) {
      setAgentBuilderError(err instanceof Error ? err.message : 'Unable to create agent.');
    } finally {
      setAgentBuilderSaving(false);
    }
  };

  const handleRunAgentBuilderReadinessCheck = async () => {
    const model = getAgentBuilderEffectiveModel();
    if (agentBuilderModelOverrideEnabled && !model) {
      setAgentBuilderReadinessError('Select a model before running the compatibility check.');
      return;
    }

    setAgentBuilderReadinessRunning(true);
    setAgentBuilderReadinessResult(null);
    setAgentBuilderReadinessError(null);
    try {
      const accomplish = getAccomplish();
      const result = await accomplish.runChatToolCompatibilityCheck({
        agentId: 'agent-builder-draft',
        model,
        deferredToolDiscoveryEnabled: agentBuilderDeferredToolDiscoveryEnabled,
      });
      setAgentBuilderReadinessResult(result);
    } catch (err) {
      setAgentBuilderReadinessError(err instanceof Error ? err.message : 'Unable to run Chat tool compatibility check.');
    } finally {
      setAgentBuilderReadinessRunning(false);
    }
  };

  const refreshSchedules = async (silent = false) => {
    const accomplish = getAccomplish();
    if (!silent) setLoadingSchedules(true);
    try {
      const scheduleList = await accomplish.listSchedules();
      const next = Array.isArray(scheduleList) ? scheduleList as ScheduledTask[] : [];
      setSchedules(previous => silent && JSON.stringify(previous) === JSON.stringify(next) ? previous : next);
      if (!silent) setScheduleError(null);
    } catch (err) {
      console.error('Failed to load schedules:', err);
      setScheduleError('Unable to load schedules.');
    } finally {
      if (!silent) setLoadingSchedules(false);
    }
  };

  const setUncontrolledInputValue = <T extends HTMLInputElement | HTMLTextAreaElement>(
    ref: RefObject<T | null>,
    value: string
  ) => {
    if (ref.current) {
      ref.current.value = value;
    }
  };

  const syncScheduleFormValues = (values: {
    name?: string;
    cron?: string;
    prompt?: string;
    timezone?: string;
    workingDirectory?: string;
    sessionId?: string;
    draftText?: string;
  }) => {
    if (values.name !== undefined) {
      setScheduleName(values.name);
      setUncontrolledInputValue(scheduleNameInputRef, values.name);
    }
    if (values.cron !== undefined) {
      setScheduleCron(values.cron);
      setUncontrolledInputValue(scheduleCronInputRef, values.cron);
    }
    if (values.prompt !== undefined) {
      setSchedulePrompt(values.prompt);
      setUncontrolledInputValue(schedulePromptInputRef, values.prompt);
    }
    if (values.timezone !== undefined) {
      setScheduleTimezone(values.timezone);
      setUncontrolledInputValue(scheduleTimezoneInputRef, values.timezone);
    }
    if (values.workingDirectory !== undefined) {
      setScheduleWorkingDirectory(values.workingDirectory);
      setUncontrolledInputValue(scheduleWorkingDirectoryInputRef, values.workingDirectory);
    }
    if (values.sessionId !== undefined) {
      setScheduleSessionId(values.sessionId);
      setUncontrolledInputValue(scheduleSessionIdInputRef, values.sessionId);
    }
    if (values.draftText !== undefined) {
      setAutomationDraftText(values.draftText);
      setUncontrolledInputValue(automationDraftTextRef, values.draftText);
    }
  };

  const readScheduleFormValues = () => ({
    name: scheduleNameInputRef.current?.value ?? scheduleName,
    cron: scheduleCronInputRef.current?.value ?? scheduleCron,
    prompt: schedulePromptInputRef.current?.value ?? schedulePrompt,
    timezone: scheduleTimezoneInputRef.current?.value ?? scheduleTimezone,
    workingDirectory: scheduleWorkingDirectoryInputRef.current?.value ?? scheduleWorkingDirectory,
    sessionId: scheduleSessionIdInputRef.current?.value ?? scheduleSessionId,
    draftText: automationDraftTextRef.current?.value ?? automationDraftText,
  });

  const handleScheduleTemplate = (template: Pick<ScheduleConfig, 'name' | 'cron' | 'prompt'>) => {
    const form = readScheduleFormValues();
    const replacing = editingScheduleId || form.name.trim() || form.prompt.trim() || form.draftText.trim()
      || form.cron !== '0 9 * * 1-5' || form.sessionId.trim() || scheduleReuseSession || automationDraftResult;
    if (replacing && !window.confirm('Replace this schedule draft with the template? Your saved schedules will stay unchanged.')) return false;
    setEditingScheduleId(null);
    setScheduleReuseSession(false);
    setAutomationDraftResult(null);
    setScheduleError(null);
    syncScheduleFormValues({
      name: template.name, prompt: template.prompt, cron: template.cron,
      workingDirectory: form.workingDirectory, timezone: form.timezone, sessionId: '', draftText: '',
    });
    return true;
  };

  const handleDraftAutomationFromText = async () => {
    const formValues = readScheduleFormValues();
    const text = formValues.draftText.trim();
    if (!text) {
      setScheduleError('Describe the automation you want to draft.');
      return;
    }
    const accomplish = getAccomplish();
    setAutomationDraftLoading(true);
    setScheduleError(null);
    try {
      const timezone = formValues.timezone.trim()
        || Intl.DateTimeFormat().resolvedOptions().timeZone
        || undefined;
      const draft = await accomplish.draftAutomationFromText({
        text,
        agentId: activeAgentId || undefined,
        timezone,
      });
      setAutomationDraftResult(draft);
    } catch (err) {
      console.error('Failed to draft automation:', err);
      setScheduleError('Unable to draft automation from that description.');
    } finally {
      setAutomationDraftLoading(false);
    }
  };

  const applyAutomationDraftToForm = () => {
    if (!automationDraftResult) return;
    const schedule = automationDraftResult.schedule;
    const formValues = readScheduleFormValues();
    setEditingScheduleId(null);
    syncScheduleFormValues({
      name: schedule.name,
      prompt: schedule.prompt,
      cron: schedule.cron,
      timezone: schedule.timezone || '',
      workingDirectory: schedule.workingDirectory || formValues.workingDirectory,
      sessionId: schedule.sessionId || '',
    });
    setScheduleReuseSession(Boolean(schedule.reuseSession));
    setAutomationDraftResult(null);
    setAdvancedSchedule(true);
  };

  const saveAutomationDraft = async () => {
    if (!automationDraftResult) return;
    const accomplish = getAccomplish();
    setAutomationDraftSaving(true);
    setScheduleError(null);
    try {
      const schedule = automationDraftResult.schedule;
      const formValues = readScheduleFormValues();
      await accomplish.upsertSchedule({
        ...schedule,
        agentId: schedule.agentId || activeAgentId || undefined,
        timezone: schedule.timezone || formValues.timezone.trim() || undefined,
        workingDirectory: schedule.workingDirectory || formValues.workingDirectory.trim() || undefined,
      });
      syncScheduleFormValues({ draftText: '' });
      setAutomationDraftResult(null);
      await refreshSchedules();
    } catch (err) {
      console.error('Failed to save automation draft:', err);
      setScheduleError('Unable to save automation draft.');
    } finally {
      setAutomationDraftSaving(false);
    }
  };

  const resetScheduleForm = () => {
    setAdvancedSchedule(false);
    setEditingScheduleId(null);
    syncScheduleFormValues({
      name: '',
      cron: '0 9 * * 1-5',
      prompt: '',
      timezone: '',
      workingDirectory: '',
      sessionId: '',
    });
    setScheduleReuseSession(false);
  };

  const handleEditSchedule = (schedule: ScheduledTask) => {
    setAutomationDraftResult(null);
    setEditingScheduleId(schedule.id);
    syncScheduleFormValues({
      name: schedule.name || '',
      cron: schedule.cron || '0 9 * * 1-5',
      prompt: schedule.prompt || '',
      timezone: schedule.timezone || '',
      workingDirectory: schedule.workingDirectory || '',
      sessionId: schedule.sessionId || '',
    });
    setScheduleReuseSession(Boolean(schedule.reuseSession));
    setScheduleError(null);
  };

  const handleCreateSchedule = async () => {
    const accomplish = getAccomplish();
    const formValues = readScheduleFormValues();
    if (!formValues.prompt.trim()) {
      setScheduleError('Schedule prompt is required.');
      return;
    }
    if (!formValues.cron.trim()) {
      setScheduleError('Cron expression is required.');
      return;
    }
    setSavingSchedule(true);
    setScheduleError(null);
    const payload: ScheduleConfig = {
      name: formValues.name.trim() || 'Scheduled task',
      prompt: formValues.prompt.trim(),
      cron: formValues.cron.trim(),
      timezone: formValues.timezone.trim() || undefined,
      workingDirectory: formValues.workingDirectory.trim() || undefined,
      agentId: activeAgentId || undefined,
      reuseSession: scheduleReuseSession,
      sessionId: formValues.sessionId.trim() || undefined,
      enabled: schedules.find(item => item.id === editingScheduleId)?.enabled ?? true,
    };
    try {
      await accomplish.upsertSchedule(payload, editingScheduleId || undefined);
      resetScheduleForm();
      setAutomationDraftResult(null);
      await refreshSchedules();
    } catch (err) {
      console.error('Failed to save schedule:', err);
      setScheduleError('Unable to save schedule.');
    } finally {
      setSavingSchedule(false);
    }
  };

  const handleSelectScheduleFolder = async () => {
    const accomplish = getAccomplish();
    try {
      const folder = await accomplish.selectFolder();
      if (folder) {
        syncScheduleFormValues({ workingDirectory: folder });
      }
    } catch (err) {
      console.error('Failed to select schedule folder:', err);
    }
  };

  const handleToggleSchedule = async (scheduleId: string, enabled: boolean) => {
    const accomplish = getAccomplish();
    try {
      await accomplish.toggleSchedule(scheduleId, enabled);
      await refreshSchedules();
    } catch (err) {
      console.error('Failed to toggle schedule:', err);
      setScheduleError('Unable to update schedule.');
    }
  };

  const handleDeleteSchedule = async (scheduleId: string) => {
    const accomplish = getAccomplish();
    try {
      await accomplish.deleteSchedule(scheduleId);
      if (editingScheduleId === scheduleId) resetScheduleForm();
      await refreshSchedules();
    } catch (err) {
      console.error('Failed to delete schedule:', err);
      setScheduleError('Unable to delete schedule.');
    }
  };

  const handleRunScheduleNow = async (scheduleId: string) => {
    const accomplish = getAccomplish();
    try {
      await accomplish.runScheduleNow(scheduleId);
      await refreshSchedules();
    } catch (err) {
      console.error('Failed to run schedule:', err);
      setScheduleError('Unable to run schedule.');
    }
  };

  const refreshNodePairing = async () => {
    const accomplish = getAccomplish();
    if (!mobileNodesEnabled) {
      setNodePairing({ pending: [], paired: [] });
      setNodePairingError(null);
      return;
    }
    setNodePairingLoading(true);
    setNodePairingError(null);
    try {
      const list = await accomplish.listNodePairing();
      setNodePairing(list as NodePairingList);
    } catch (err) {
      setNodePairingError(err instanceof Error ? err.message : 'Unable to load node pairing requests.');
    } finally {
      setNodePairingLoading(false);
    }
  };

  const handleCopyNodePairingValue = async (value: string, key: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setNodePairingCopied(key);
      setTimeout(() => setNodePairingCopied(null), 1500);
    } catch (err) {
      console.warn('Failed to copy node value:', err);
    }
  };

  const handleApproveNodePairing = async (requestId: string) => {
    const accomplish = getAccomplish();
    setNodePairingApproving(requestId);
    setNodePairingError(null);
    try {
      const result = await accomplish.approveNodePairing(requestId);
      if (!result?.node) {
        setNodePairingError('Unable to approve pairing request.');
      }
      await refreshNodePairing();
    } catch (err) {
      setNodePairingError(err instanceof Error ? err.message : 'Unable to approve pairing request.');
    } finally {
      setNodePairingApproving(null);
    }
  };

  const handleRejectNodePairing = async (requestId: string) => {
    const accomplish = getAccomplish();
    setNodePairingRejecting(requestId);
    setNodePairingError(null);
    try {
      await accomplish.rejectNodePairing(requestId);
      await refreshNodePairing();
    } catch (err) {
      setNodePairingError(err instanceof Error ? err.message : 'Unable to reject pairing request.');
    } finally {
      setNodePairingRejecting(null);
    }
  };

  const requestSnapshotInternal = async (
    nodeId: string,
    options: { silent?: boolean; target?: 'snapshot' | 'live' } = {}
  ) => {
    const accomplish = getAccomplish();
    const silent = Boolean(options.silent);
    const target = options.target ?? 'snapshot';
    if (!silent) {
      setNodeSnapshotLoading(nodeId);
      setNodePairingError(null);
    }
    try {
      const result = await accomplish.requestNodeCameraSnapshot(nodeId, target);
      if (!result?.ok) {
        if (!silent) {
          const errorText = result?.error ? String(result.error) : 'Unable to fetch snapshot.';
          setNodePairingError(errorText);
        }
        if (target === 'live') {
          const current = livePreviewFailureCountsRef.current[nodeId] ?? 0;
          const next = current + 1;
          livePreviewFailureCountsRef.current[nodeId] = next;
          if (next >= 3) {
            stopLivePreview(nodeId);
            setNodePairingError('Camera stopped on companion. Live preview paused.');
          }
        }
        return;
      }
      const payload = result?.payload as { mime?: string; dataBase64?: string } | undefined;
      if (!payload?.mime || !payload?.dataBase64) {
        if (!silent) {
          setNodePairingError('Snapshot payload was missing image data.');
        }
        if (target === 'live') {
          const current = livePreviewFailureCountsRef.current[nodeId] ?? 0;
          const next = current + 1;
          livePreviewFailureCountsRef.current[nodeId] = next;
          if (next >= 3) {
            stopLivePreview(nodeId);
            setNodePairingError('Camera stopped on companion. Live preview paused.');
          }
        }
        return;
      }
      const dataUrl = `data:${payload.mime};base64,${payload.dataBase64}`;
      if (target === 'live') {
        livePreviewFailureCountsRef.current[nodeId] = 0;
        setNodeLiveFrames((prev) => ({ ...prev, [nodeId]: dataUrl }));
      } else {
        setNodeSnapshots((prev) => ({ ...prev, [nodeId]: dataUrl }));
      }
    } catch (err) {
      if (!silent) {
        setNodePairingError(err instanceof Error ? err.message : 'Unable to fetch snapshot.');
      }
    } finally {
      if (!silent) {
        setNodeSnapshotLoading(null);
      }
    }
  };

  const handleRequestNodeSnapshot = async (nodeId: string) => {
    await requestSnapshotInternal(nodeId, { target: 'snapshot' });
  };

  const startLivePreview = async (nodeId: string) => {
    if (!mobileNodesEnabled) return;
    if (livePreviewNodes.size >= mobileNodesMaxLivePreviews && !livePreviewNodes.has(nodeId)) {
      setNodePairingError(`Max is ${mobileNodesMaxLivePreviews} live previews. Increase the limit in settings.`);
      return;
    }
    if (livePreviewTimersRef.current.has(nodeId)) return;
    setLivePreviewNodes((prev) => {
      const next = new Set(prev);
      next.add(nodeId);
      return next;
    });
    livePreviewFailureCountsRef.current[nodeId] = 0;
    await requestSnapshotInternal(nodeId, { target: 'live' });
    const timer = setInterval(() => {
      void requestSnapshotInternal(nodeId, { silent: true, target: 'live' });
    }, 2000);
    livePreviewTimersRef.current.set(nodeId, timer);
  };

  const stopLivePreview = (nodeId: string) => {
    const timer = livePreviewTimersRef.current.get(nodeId);
    if (timer) {
      clearInterval(timer);
      livePreviewTimersRef.current.delete(nodeId);
    }
    delete livePreviewFailureCountsRef.current[nodeId];
    setLivePreviewNodes((prev) => {
      const next = new Set(prev);
      next.delete(nodeId);
      return next;
    });
  };

  const buildBufferedUrl = (nodeId: string, kind: 'mic' | 'screen') => {
    const buffersRef = kind === 'mic' ? nodeMicBuffersRef : nodeScreenBuffersRef;
    const urlStateSetter = kind === 'mic' ? setNodeMicBufferUrls : setNodeScreenBufferUrls;
    const buffer = buffersRef.current[nodeId] ?? [];
    if (buffer.length === 0) return;
    const chunks = buffer.map((entry) => Uint8Array.from(atob(entry.dataBase64), (c) => c.charCodeAt(0)));
    const mime = buffer[buffer.length - 1]?.mime || (kind === 'mic' ? 'audio/webm' : 'video/webm');
    const blob = new Blob(chunks, { type: mime });
    const nextUrl = URL.createObjectURL(blob);
    urlStateSetter((prev) => {
      const current = prev[nodeId];
      if (current) {
        URL.revokeObjectURL(current);
      }
      return { ...prev, [nodeId]: nextUrl };
    });
  };

  const resetScreenMedia = (nodeId: string) => {
    const existing = nodeScreenMediaRef.current[nodeId];
    if (existing) {
      try {
        if (existing.mediaSource.readyState === 'open') {
          existing.mediaSource.endOfStream();
        }
      } catch {
        // ignore
      }
    }
    setNodeScreenStreamUrls((prev) => {
      const current = prev[nodeId];
      if (current) {
        URL.revokeObjectURL(current);
      }
      const next = { ...prev };
      delete next[nodeId];
      return next;
    });
    delete nodeScreenMediaRef.current[nodeId];
    delete nodeScreenLastReceivedRef.current[nodeId];
  };

  const ensureScreenMedia = (nodeId: string, mime: string) => {
    const existing = nodeScreenMediaRef.current[nodeId];
    if (existing && existing.mime === mime) return existing;
    if (existing) resetScreenMedia(nodeId);
    if (typeof MediaSource === 'undefined' || !MediaSource.isTypeSupported(mime)) {
      return null;
    }
    const mediaSource = new MediaSource();
    const entry: (typeof nodeScreenMediaRef.current)[string] = {
      mediaSource,
      sourceBuffer: null,
      queue: [] as Uint8Array[],
      mime,
      lastPrunedAt: 0,
      prunePending: false,
    };
    nodeScreenMediaRef.current[nodeId] = entry;
    const url = URL.createObjectURL(mediaSource);
    setNodeScreenStreamUrls((prev) => ({ ...prev, [nodeId]: url }));
    mediaSource.addEventListener('sourceopen', () => {
      try {
        const sourceBuffer = mediaSource.addSourceBuffer(mime);
        sourceBuffer.mode = 'segments';
        entry.sourceBuffer = sourceBuffer;
        const flush = () => {
          const buffer = entry.sourceBuffer;
          if (!buffer || buffer.updating) return;
          const chunk = entry.queue.shift();
          if (!chunk) return;
          try {
            const copy = new Uint8Array(chunk.byteLength);
            copy.set(chunk);
            entry.sourceBuffer?.appendBuffer(copy.buffer);
          } catch (err) {
            console.warn('Screen stream append failed', err);
          }
        };
        sourceBuffer.addEventListener('updateend', () => {
          if (entry.prunePending) {
            entry.prunePending = false;
            tryPruneScreenBuffer(entry);
          }
          flush();
        });
        flush();
      } catch (err) {
        console.warn('Unable to create screen SourceBuffer', err);
      }
    });
    return entry;
  };

  const appendScreenChunk = (nodeId: string, latest: { mime: string; dataBase64: string; receivedAtMs: number }) => {
    const last = nodeScreenLastReceivedRef.current[nodeId] ?? 0;
    if (latest.receivedAtMs <= last) return;
    nodeScreenLastReceivedRef.current[nodeId] = latest.receivedAtMs;
    const mime = latest.mime || 'video/webm';
    const entry = ensureScreenMedia(nodeId, mime);
    if (!entry) return;
    if (entry.mediaSource.readyState === 'closed') {
      resetScreenMedia(nodeId);
      return;
    }
    const chunk = Uint8Array.from(atob(latest.dataBase64), (c) => c.charCodeAt(0));
    entry.queue.push(chunk);
    if (entry.sourceBuffer && !entry.sourceBuffer.updating) {
      const nextChunk = entry.queue.shift();
      if (nextChunk) {
        try {
          const copy = new Uint8Array(nextChunk.byteLength);
          copy.set(nextChunk);
          entry.sourceBuffer.appendBuffer(copy.buffer);
        } catch (err) {
          console.warn('Screen stream append failed', err);
        }
      }
    }
    if (entry.sourceBuffer && entry.mediaSource.readyState === 'open') {
      const now = Date.now();
      if (now - entry.lastPrunedAt > 5000) {
        entry.lastPrunedAt = now;
        if (entry.sourceBuffer.updating) {
          entry.prunePending = true;
        } else {
          tryPruneScreenBuffer(entry);
        }
      }
    }
  };

  const tryPruneScreenBuffer = (entry: {
    sourceBuffer: SourceBuffer | null;
    lastPrunedAt: number;
  }) => {
    if (!entry.sourceBuffer || entry.sourceBuffer.updating) return;
    try {
      const buffered = entry.sourceBuffer.buffered;
      if (buffered.length > 0) {
        const keepFrom = Math.max(0, buffered.end(buffered.length - 1) - 25);
        for (let i = 0; i < buffered.length; i += 1) {
          const start = buffered.start(i);
          const end = buffered.end(i);
          if (end <= keepFrom) {
            entry.sourceBuffer.remove(start, end);
          } else if (start < keepFrom) {
            entry.sourceBuffer.remove(start, keepFrom);
          }
        }
      }
    } catch (err) {
      console.warn('Screen stream prune failed', err);
    }
  };

  const pollNodeStream = async (nodeId: string, kind: 'mic' | 'screen') => {
    const accomplish = getAccomplish();
    try {
      const result = await accomplish.getLatestNodeStreamChunk(nodeId, kind);
      const latest = result?.latest as { mime: string; dataBase64: string; receivedAtMs: number } | null;
      if (!latest?.mime || !latest.dataBase64) {
        if (kind === 'screen' && nodeScreenStreams[nodeId]) {
          const last = nodeScreenLastReceivedRef.current[nodeId] ?? 0;
          if (last && Date.now() - last > 12000) {
            setNodeScreenStreams((prev) => {
              const next = { ...prev };
              delete next[nodeId];
              return next;
            });
            resetScreenMedia(nodeId);
            stopStreamPolling(nodeId, 'screen');
          }
        }
        return;
      }
      const dataUrl = `data:${latest.mime};base64,${latest.dataBase64}`;
      if (kind === 'mic') {
        setNodeMicChunks((prev) => ({ ...prev, [nodeId]: { dataUrl, receivedAtMs: latest.receivedAtMs } }));
        const buffer = nodeMicBuffersRef.current[nodeId] ?? [];
        buffer.push({ mime: latest.mime, dataBase64: latest.dataBase64 });
        if (buffer.length > 8 && buffer.length > 1) {
          buffer.splice(1, buffer.length - 8);
        }
        nodeMicBuffersRef.current[nodeId] = buffer;
        const key = `mic:${nodeId}`;
        const last = nodeBufferedUpdateRef.current[key] ?? 0;
        if (Date.now() - last > 3000) {
          nodeBufferedUpdateRef.current[key] = Date.now();
          buildBufferedUrl(nodeId, 'mic');
        }
      } else {
        setNodeScreenChunks((prev) => ({ ...prev, [nodeId]: { dataUrl, receivedAtMs: latest.receivedAtMs } }));
        appendScreenChunk(nodeId, latest);
        const buffer = nodeScreenBuffersRef.current[nodeId] ?? [];
        buffer.push({ mime: latest.mime, dataBase64: latest.dataBase64 });
        if (buffer.length > 6 && buffer.length > 1) {
          buffer.splice(1, buffer.length - 6);
        }
        nodeScreenBuffersRef.current[nodeId] = buffer;
        const key = `screen:${nodeId}`;
        const last = nodeBufferedUpdateRef.current[key] ?? 0;
        if (Date.now() - last > 5000) {
          nodeBufferedUpdateRef.current[key] = Date.now();
          buildBufferedUrl(nodeId, 'screen');
        }
      }
    } catch (err) {
      console.warn('Failed to poll node stream', err);
    }
  };

  const startStreamPolling = (nodeId: string, kind: 'mic' | 'screen') => {
    const key = `${kind}:${nodeId}`;
    if (streamPollTimersRef.current.has(key)) return;
    void pollNodeStream(nodeId, kind);
    const timer = setInterval(() => {
      void pollNodeStream(nodeId, kind);
    }, 2000);
    streamPollTimersRef.current.set(key, timer);
  };

  const stopStreamPolling = (nodeId: string, kind: 'mic' | 'screen') => {
    const key = `${kind}:${nodeId}`;
    const timer = streamPollTimersRef.current.get(key);
    if (timer) {
      clearInterval(timer);
      streamPollTimersRef.current.delete(key);
    }
  };

  const handleStartMicStream = async (nodeId: string) => {
    const accomplish = getAccomplish();
    setNodePairingError(null);
    try {
      const result = await accomplish.startNodeMicStream(nodeId, 1500);
      if (result?.result && !result.result.ok) {
        throw new Error(result.result.error || 'Mic stream failed.');
      }
      if (result?.streamId) {
        setNodeMicStreams((prev) => ({ ...prev, [nodeId]: result.streamId }));
        startStreamPolling(nodeId, 'mic');
      }
    } catch (err) {
      setNodePairingError(formatNodeCommandError(err, 'start mic stream'));
    }
  };

  const handleStopMicStream = async (nodeId: string) => {
    const accomplish = getAccomplish();
    setNodePairingError(null);
    try {
      await accomplish.stopNodeMicStream(nodeId, nodeMicStreams[nodeId]);
    } catch (err) {
      setNodePairingError(formatNodeCommandError(err, 'stop mic stream'));
    } finally {
      setNodeMicStreams((prev) => {
        const next = { ...prev };
        delete next[nodeId];
        return next;
      });
      stopStreamPolling(nodeId, 'mic');
    }
  };

  const handleStartScreenStream = async (nodeId: string) => {
    const accomplish = getAccomplish();
    setNodePairingError(null);
    try {
      const result = await accomplish.startNodeScreenStream(nodeId, 1500);
      if (result?.result && !result.result.ok) {
        throw new Error(result.result.error || 'Screen stream failed.');
      }
      if (result?.streamId) {
        setNodeScreenStreams((prev) => ({ ...prev, [nodeId]: result.streamId }));
        startStreamPolling(nodeId, 'screen');
      }
    } catch (err) {
      setNodePairingError(formatNodeCommandError(err, 'start screen stream'));
    }
  };

  const handleStopScreenStream = async (nodeId: string) => {
    const accomplish = getAccomplish();
    setNodePairingError(null);
    try {
      await accomplish.stopNodeScreenStream(nodeId, nodeScreenStreams[nodeId]);
    } catch (err) {
      setNodePairingError(formatNodeCommandError(err, 'stop screen stream'));
    } finally {
      setNodeScreenStreams((prev) => {
        const next = { ...prev };
        delete next[nodeId];
        return next;
      });
      resetScreenMedia(nodeId);
      stopStreamPolling(nodeId, 'screen');
    }
  };

  const handleRemovePairedNode = async (nodeId: string) => {
    const accomplish = getAccomplish();
    setNodePairingError(null);
    try {
      await accomplish.removePairedNode(nodeId);
      setNodeSnapshots((prev) => {
        const next = { ...prev };
        delete next[nodeId];
        return next;
      });
      setNodeLiveFrames((prev) => {
        const next = { ...prev };
        delete next[nodeId];
        return next;
      });
      setNodeMicChunks((prev) => {
        const next = { ...prev };
        delete next[nodeId];
        return next;
      });
      setNodeScreenChunks((prev) => {
        const next = { ...prev };
        delete next[nodeId];
        return next;
      });
      setNodeMicStreams((prev) => {
        const next = { ...prev };
        delete next[nodeId];
        return next;
      });
      setNodeScreenStreams((prev) => {
        const next = { ...prev };
        delete next[nodeId];
        return next;
      });
      setNodeMicBufferUrls((prev) => {
        const next = { ...prev };
        const url = next[nodeId];
        if (url) URL.revokeObjectURL(url);
        delete next[nodeId];
        return next;
      });
      setNodeScreenBufferUrls((prev) => {
        const next = { ...prev };
        const url = next[nodeId];
        if (url) URL.revokeObjectURL(url);
        delete next[nodeId];
        return next;
      });
      delete nodeMicBuffersRef.current[nodeId];
      delete nodeScreenBuffersRef.current[nodeId];
      resetScreenMedia(nodeId);
      stopLivePreview(nodeId);
      stopStreamPolling(nodeId, 'mic');
      stopStreamPolling(nodeId, 'screen');
      await refreshNodePairing();
    } catch (err) {
      setNodePairingError(err instanceof Error ? err.message : 'Unable to remove paired node.');
    }
  };

  const handleUpdatePairedNodeName = async (
    nodeId: string,
    overrides?: { displayName?: string | null; badgeColor?: string | null; badgeIcon?: string | null }
  ) => {
    const accomplish = getAccomplish();
    setNodePairingError(null);
    const existingNode = nodePairing?.paired?.find((node) => node.nodeId === nodeId);
    const hasNameEdit = Object.prototype.hasOwnProperty.call(nodeNameEdits, nodeId);
    const refDisplayName = nodeNameInputRefs.current[nodeId]?.value;
    const hasColorEdit = Object.prototype.hasOwnProperty.call(nodeBadgeColorEdits, nodeId);
    const hasIconEdit = Object.prototype.hasOwnProperty.call(nodeBadgeIconEdits, nodeId);
    const displayNameSource =
      overrides?.displayName ??
      (typeof refDisplayName === 'string'
        ? refDisplayName
        : null) ??
      (hasNameEdit ? nodeNameEdits[nodeId] : existingNode?.displayName ?? '');
    const badgeColorSource =
      overrides?.badgeColor ??
      (hasColorEdit ? nodeBadgeColorEdits[nodeId] : existingNode?.badgeColor ?? '');
    const badgeIconSource =
      overrides?.badgeIcon ??
      (hasIconEdit ? nodeBadgeIconEdits[nodeId] : existingNode?.badgeIcon ?? '');
    const displayName = (displayNameSource ?? '').toString().trim();
    const badgeColor = (badgeColorSource ?? '').toString().trim();
    const badgeIcon = (badgeIconSource ?? '').toString().trim();
    setNodeNameSaving(nodeId);
    try {
      await accomplish.updatePairedNodeName(
        nodeId,
        displayName || null,
        badgeColor || null,
        badgeIcon || null
      );
      await refreshNodePairing();
    } catch (err) {
      setNodePairingError(err instanceof Error ? err.message : 'Unable to update node name.');
    } finally {
      setNodeNameSaving(null);
    }
  };

  const handleUpdatePairedNodeAiAccess = async (nodeId: string, allowed: boolean) => {
    const accomplish = getAccomplish();
    setNodePairingError(null);
    setNodeNameSaving(nodeId);
    try {
      await accomplish.updatePairedNodeAiAccess(nodeId, allowed);
      await refreshNodePairing();
    } catch (err) {
      setNodePairingError(err instanceof Error ? err.message : 'Unable to update AI access.');
    } finally {
      setNodeNameSaving(null);
    }
  };

  const handleSaveSnapshot = (nodeId: string) => {
    const dataUrl = nodeSnapshots[nodeId];
    if (!dataUrl) return;
    const link = document.createElement('a');
    link.href = dataUrl;
    link.download = `opendeskmate-snapshot-${nodeId}-${Date.now()}.jpg`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleSaveAudio = async (nodeId: string) => {
    const bufferUrl = nodeMicBufferUrls[nodeId];
    if (!bufferUrl) return;

    setAudioSavingNode(nodeId);
    try {
      const response = await fetch(bufferUrl);
      const webmBlob = await response.blob();

      const { convertWebmToMp3 } = await import('@/lib/audio-convert');
      const mp3Blob = await convertWebmToMp3(webmBlob);

      const url = URL.createObjectURL(mp3Blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `opendeskmate-mic-${nodeId}-${Date.now()}.mp3`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    } catch (err) {
      console.warn('Failed to save audio as MP3:', err);
      const link = document.createElement('a');
      link.href = bufferUrl;
      link.download = `opendeskmate-mic-${nodeId}-${Date.now()}.webm`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } finally {
      setAudioSavingNode(null);
    }
  };

  const handleCopySnapshot = async (nodeId: string) => {
    const dataUrl = nodeSnapshots[nodeId];
    if (!dataUrl) return;
    try {
      await navigator.clipboard.writeText(dataUrl);
      setNodePairingCopied(`${nodeId}-snapshot`);
      setTimeout(() => setNodePairingCopied(null), 1500);
    } catch (err) {
      console.warn('Failed to copy snapshot:', err);
    }
  };

  const handleAttachSnapshot = async (nodeId: string) => {
    const dataUrl = nodeSnapshots[nodeId];
    if (!dataUrl) return;
    const accomplish = getAccomplish();
    try {
      const result = await accomplish.saveDataUrlToFile(dataUrl, `snapshot-${nodeId}`);
      if (result?.filePath) {
        addAttachedFiles([result.filePath]);
        setNodePairingCopied(`${nodeId}-attached`);
        setTimeout(() => setNodePairingCopied(null), 1500);
      }
    } catch (err) {
      console.warn('Failed to attach snapshot:', err);
      setNodePairingError('Unable to attach snapshot to prompt.');
    }
  };

  const handleClearSnapshot = (nodeId: string) => {
    setNodeSnapshots((prev) => {
      const next = { ...prev };
      delete next[nodeId];
      return next;
    });
  };

  useEffect(() => {
    if (!open || !mobileNodesEnabled) {
      livePreviewTimersRef.current.forEach((timer) => clearInterval(timer));
      livePreviewTimersRef.current.clear();
      setLivePreviewNodes(new Set());
      setNodeLiveFrames({});
    }
    return () => {
      livePreviewTimersRef.current.forEach((timer) => clearInterval(timer));
      livePreviewTimersRef.current.clear();
      setLivePreviewNodes(new Set());
    };
  }, [open, mobileNodesEnabled]);

  // Checking Web connectivity must not overwrite a partially edited gateway form.
  const refreshGatewayOverview = async () => {
    setGatewayStatusLoading(true);
    try {
      const info = await getAccomplish().getGatewayConfig();
      setGatewayStatus(info?.status ?? null);
      return true;
    } catch {
      setGatewayStatus(null);
      setGatewayError('Unable to check the gateway status.');
      return false;
    } finally {
      setGatewayStatusLoading(false);
    }
  };

  const saveGatewayPort = async (port: number) => {
    if (gatewayAutoSaveTimerRef.current) {
      clearTimeout(gatewayAutoSaveTimerRef.current);
      gatewayAutoSaveTimerRef.current = null;
    }
    try {
      await getAccomplish().setGatewayConfig({ ...gatewayConfigRef.current, port });
    } finally {
      await refreshGatewayStatus();
    }
  };

  const refreshGatewayStatus = async () => {
    const accomplish = getAccomplish();
    setGatewayStatusLoading(true);
    setGatewayError(null);
    try {
      const info = await accomplish.getGatewayConfig();
      const config = info.config as GatewayConfig;
      setGatewayConfigReady(Boolean(config));
      setGatewayStatus((info.status as GatewayRuntimeStatus) || null);
      if (config) {
        setGatewayAuthModeInstant(config.authMode);
        setGatewayAllowTailscaleInstant(config.allowTailscale);
        setGatewayTailscaleModeInstant(config.tailscaleMode);
        setGatewayTailscaleResetOnExitInstant(Boolean(config.tailscaleResetOnExit));
        setGatewayRecordConnectorDiscoveryInstant(config.recordConnectorDiscovery !== false);
        setGatewayRpcAuthMode(config.authMode);
        gatewayLastSavedRef.current = JSON.stringify({
          authMode: config.authMode,
          allowTailscale: config.allowTailscale,
          tailscaleMode: config.tailscaleMode,
          tailscaleResetOnExit: Boolean(config.tailscaleResetOnExit),
          recordConnectorDiscovery: config.recordConnectorDiscovery !== false,
        });
      }
      const status = info.status as GatewayRuntimeStatus | undefined;
      setGatewayTokenSet(Boolean(status?.tokenSet));
      setGatewayPasswordSet(Boolean(status?.passwordSet));
    } catch (err) {
      setGatewayError(err instanceof Error ? err.message : 'Unable to load gateway settings.');
    } finally {
      setGatewayStatusLoading(false);
    }
  };

  const handleSaveGatewayConfig = async (silent = false) => {
    const accomplish = getAccomplish();
    if (!silent) {
      setGatewaySaving(true);
      setGatewayError(null);
    }
    try {
      const payload: GatewayConfig = {
        authMode: gatewayConfigRef.current.authMode,
        allowTailscale: gatewayConfigRef.current.allowTailscale,
        tailscaleMode: gatewayConfigRef.current.tailscaleMode,
        tailscaleResetOnExit: gatewayConfigRef.current.tailscaleResetOnExit,
        recordConnectorDiscovery: gatewayConfigRef.current.recordConnectorDiscovery,
      };

      const nextKey = JSON.stringify(payload);
      if (nextKey === gatewayLastSavedRef.current) {
        return;
      }
      await accomplish.setGatewayConfig(payload);
      gatewayLastSavedRef.current = nextKey;
      await refreshGatewayStatus();
    } catch (err) {
      await refreshGatewayStatus();
      setGatewayError(err instanceof Error ? err.message : 'Unable to save gateway settings.');
    } finally {
      if (!silent) {
        setGatewaySaving(false);
      }
    }
  };

  const handleSaveGatewayToken = async () => {
    const accomplish = getAccomplish();
    const tokenInput = gatewayTokenInputRef.current?.value ?? gatewayTokenInput;
    const token = tokenInput.trim();
    if (!token) {
      setGatewayError('Enter a token before saving.');
      return;
    }
    setGatewayTokenSaving(true);
    setGatewayError(null);
    try {
      await accomplish.setGatewayToken(token);
      setGatewayTokenInput(tokenInput);
      setGatewayTokenSet(true);
      await refreshGatewayStatus();
    } catch (err) {
      setGatewayError(err instanceof Error ? err.message : 'Unable to save gateway token.');
    } finally {
      setGatewayTokenSaving(false);
    }
  };

  const handleGenerateGatewayToken = async () => {
    const accomplish = getAccomplish();
    setGatewayTokenSaving(true);
    setGatewayError(null);
    try {
      const result = await accomplish.generateGatewayToken();
      if (result?.token) {
        setGatewayTokenInput(result.token);
        if (gatewayTokenInputRef.current) {
          gatewayTokenInputRef.current.value = result.token;
        }
        setGatewayTokenSet(true);
        await navigator.clipboard.writeText(result.token);
        setGatewayCopied('token');
        setTimeout(() => setGatewayCopied(null), 1500);
      }
      await refreshGatewayStatus();
    } catch (err) {
      setGatewayError(err instanceof Error ? err.message : 'Unable to generate gateway token.');
    } finally {
      setGatewayTokenSaving(false);
    }
  };

  const handleClearGatewayToken = async () => {
    const accomplish = getAccomplish();
    setGatewayTokenSaving(true);
    setGatewayError(null);
    try {
      await accomplish.clearGatewayToken();
      setGatewayTokenInput('');
      if (gatewayTokenInputRef.current) {
        gatewayTokenInputRef.current.value = '';
      }
      setGatewayTokenSet(false);
      await refreshGatewayStatus();
    } catch (err) {
      setGatewayError(err instanceof Error ? err.message : 'Unable to clear gateway token.');
    } finally {
      setGatewayTokenSaving(false);
    }
  };

  const handleSaveGatewayPassword = async () => {
    const accomplish = getAccomplish();
    const passwordInput = gatewayPasswordInputRef.current?.value ?? gatewayPasswordInput;
    const password = passwordInput.trim();
    if (!password) {
      setGatewayError('Enter a password before saving.');
      return;
    }
    setGatewayPasswordSaving(true);
    setGatewayError(null);
    try {
      await accomplish.setGatewayPassword(password);
      setGatewayPasswordInput(passwordInput);
      setGatewayPasswordSet(true);
      await refreshGatewayStatus();
    } catch (err) {
      setGatewayError(err instanceof Error ? err.message : 'Unable to save gateway password.');
    } finally {
      setGatewayPasswordSaving(false);
    }
  };

  const handleGenerateGatewayPassword = async () => {
    const accomplish = getAccomplish();
    setGatewayPasswordSaving(true);
    setGatewayError(null);
    try {
      const result = await accomplish.generateGatewayPassword();
      if (result?.password) {
        setGatewayPasswordInput(result.password);
        if (gatewayPasswordInputRef.current) {
          gatewayPasswordInputRef.current.value = result.password;
        }
        setGatewayPasswordSet(true);
        await navigator.clipboard.writeText(result.password);
        setGatewayCopied('password');
        setTimeout(() => setGatewayCopied(null), 1500);
      }
      await refreshGatewayStatus();
    } catch (err) {
      setGatewayError(err instanceof Error ? err.message : 'Unable to generate gateway password.');
    } finally {
      setGatewayPasswordSaving(false);
    }
  };

  const handleClearGatewayPassword = async () => {
    const accomplish = getAccomplish();
    setGatewayPasswordSaving(true);
    setGatewayError(null);
    try {
      await accomplish.clearGatewayPassword();
      setGatewayPasswordInput('');
      if (gatewayPasswordInputRef.current) {
        gatewayPasswordInputRef.current.value = '';
      }
      setGatewayPasswordSet(false);
      await refreshGatewayStatus();
    } catch (err) {
      setGatewayError(err instanceof Error ? err.message : 'Unable to clear gateway password.');
    } finally {
      setGatewayPasswordSaving(false);
    }
  };

  const handleCopyGatewayValue = async (value?: string | null, key?: string) => {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      if (key) {
        setGatewayCopied(key);
        setTimeout(() => setGatewayCopied(null), 1500);
      }
    } catch (err) {
      console.warn('Failed to copy gateway value', err);
    }
  };

  const handleCopyGatewayToken = async () => {
    const token = (gatewayTokenInputRef.current?.value ?? gatewayTokenInput).trim();
    if (!token) {
      setGatewayError('No token in the field to copy. Stored tokens cannot be read back automatically.');
      return;
    }
    setGatewayError(null);
    await handleCopyGatewayValue(token, 'token-copy');
  };

  const handleOpenGatewayUrl = async (url?: string | null) => {
    if (!url) return;
    const accomplish = getAccomplish();
    try {
      await accomplish.openExternal(url);
    } catch (err) {
      console.warn('Failed to open gateway URL', err);
    }
  };

  const refreshGatewayBindings = async () => {
    const accomplish = getAccomplish();
    setGatewayBindingsLoading(true);
    setGatewayBindingsError(null);
    try {
      const list = await accomplish.listGatewayBindings();
      setGatewayBindings(Array.isArray(list) ? list : []);
    } catch (err) {
      console.error('Failed to refresh gateway bindings:', err);
      setGatewayBindingsError('Unable to refresh route bindings.');
    } finally {
      setGatewayBindingsLoading(false);
    }
  };

  const refreshGatewaySessions = async (agentId?: string) => {
    const accomplish = getAccomplish();
    setGatewaySessionsLoading(true);
    setGatewaySessionsError(null);
    try {
      const nextAgentId = (agentId ?? gatewaySessionFilterAgentId).trim() || undefined;
      const list = await accomplish.listGatewaySessions(nextAgentId);
      setGatewaySessions(Array.isArray(list) ? list : []);
    } catch (err) {
      console.error('Failed to refresh gateway sessions:', err);
      setGatewaySessionsError('Unable to refresh gateway sessions.');
    } finally {
      setGatewaySessionsLoading(false);
    }
  };

  const refreshGatewayRuns = async (agentId?: string) => {
    const accomplish = getAccomplish();
    setGatewayRunsLoading(true);
    setGatewayRunsError(null);
    try {
      const nextAgentId = (agentId ?? gatewayRunFilterAgentId).trim() || undefined;
      const list = await accomplish.listGatewayRuns(nextAgentId);
      setGatewayRuns(Array.isArray(list) ? list : []);
    } catch (err) {
      console.error('Failed to refresh gateway runs:', err);
      setGatewayRunsError('Unable to refresh gateway runs.');
    } finally {
      setGatewayRunsLoading(false);
    }
  };

  const handleEditGatewayBinding = (binding: GatewayRouteBinding) => {
    setGatewayBindingEditorId(binding.id);
    setGatewayBindingAgentId(binding.agentId || activeAgentId || defaultAgentId || 'main');
    setGatewayBindingPeerKind(binding.match.peer?.kind || 'dm');
    syncGatewayBindingTextFields({
      channel: binding.match.channel || 'discord',
      accountId: binding.match.accountId || '',
      peerId: binding.match.peer?.id || '',
      guildId: binding.match.guildId || '',
      teamId: binding.match.teamId || '',
    });
  };

  const handleSaveGatewayBinding = async () => {
    const accomplish = getAccomplish();
    setGatewayBindingsSaving(true);
    setGatewayBindingsError(null);
    try {
      const formValues = readGatewayBindingTextFields();
      const channel = normalizeGatewayChannel(formValues.channel);
      const agentId = gatewayBindingAgentId.trim() || activeAgentId || defaultAgentId || 'main';
      if (!agentId) {
        throw new Error('Agent is required.');
      }
      const binding: GatewayRouteBinding = {
        id: gatewayBindingEditorId || '',
        agentId,
        match: {
          channel,
        },
      };
      const accountId = formValues.accountId.trim();
      if (accountId) {
        binding.match.accountId = accountId;
      }
      const peerId = formValues.peerId.trim();
      if (peerId) {
        binding.match.peer = {
          kind: gatewayBindingPeerKind,
          id: peerId,
        };
      }
      const guildId = formValues.guildId.trim();
      if (guildId) {
        binding.match.guildId = guildId;
      }
      const teamId = formValues.teamId.trim();
      if (teamId) {
        binding.match.teamId = teamId;
      }
      await accomplish.upsertGatewayBinding(binding);
      await refreshGatewayBindings();
      resetGatewayBindingEditor();
    } catch (err) {
      console.error('Failed to save gateway binding:', err);
      setGatewayBindingsError(err instanceof Error ? err.message : 'Unable to save binding.');
    } finally {
      setGatewayBindingsSaving(false);
    }
  };

  const handleDeleteGatewayBinding = async (bindingId: string) => {
    const accomplish = getAccomplish();
    setGatewayBindingsSaving(true);
    setGatewayBindingsError(null);
    try {
      await accomplish.removeGatewayBinding(bindingId);
      if (gatewayBindingEditorId === bindingId) {
        resetGatewayBindingEditor();
      }
      await refreshGatewayBindings();
    } catch (err) {
      console.error('Failed to delete gateway binding:', err);
      setGatewayBindingsError('Unable to delete binding.');
    } finally {
      setGatewayBindingsSaving(false);
    }
  };

  const handleDeleteGatewaySession = async (sessionKey: string) => {
    const accomplish = getAccomplish();
    setGatewaySessionDeletingKey(sessionKey);
    setGatewaySessionsError(null);
    try {
      await accomplish.deleteGatewaySession(sessionKey);
      await refreshGatewaySessions();
    } catch (err) {
      console.error('Failed to delete gateway session:', err);
      setGatewaySessionsError('Unable to delete session.');
    } finally {
      setGatewaySessionDeletingKey(null);
    }
  };

  const handleLookupGatewayRun = async () => {
    const accomplish = getAccomplish();
    const runId = (gatewayRunLookupIdInputRef.current?.value ?? gatewayRunLookupId).trim();
    setGatewayRunLookupId(runId);
    if (!runId) {
      setGatewayRunLookup(null);
      return;
    }
    setGatewayRunLookupLoading(true);
    setGatewayRunsError(null);
    try {
      const run = await accomplish.getGatewayRun(runId);
      setGatewayRunLookup(run || null);
    } catch (err) {
      console.error('Failed to get gateway run:', err);
      setGatewayRunsError('Unable to fetch run.');
    } finally {
      setGatewayRunLookupLoading(false);
    }
  };

  const applyGatewayRpcPreset = (method: string, params: Record<string, unknown>) => {
    syncGatewayRpcTextFields({ method, params: JSON.stringify(params, null, 2) });
  };

  const handleRunGatewayRpc = async () => {
    const rpcValues = readGatewayRpcTextFields();
    const method = rpcValues.method.trim();
    syncGatewayRpcTextFields({ method: rpcValues.method, params: rpcValues.params, token: rpcValues.token, password: rpcValues.password });
    if (!method) {
      setGatewayRpcError('Method is required.');
      return;
    }

    let params: Record<string, unknown>;
    try {
      const raw = rpcValues.params.trim();
      if (!raw) {
        params = {};
      } else {
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          throw new Error('Params must be a JSON object.');
        }
        params = parsed as Record<string, unknown>;
      }
    } catch (err) {
      setGatewayRpcError(err instanceof Error ? err.message : 'Invalid JSON params.');
      return;
    }

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };

    if (gatewayRpcAuthMode === 'token') {
      const token = rpcValues.token.trim() || (gatewayTokenInputRef.current?.value ?? gatewayTokenInput).trim();
      if (!token) {
        setGatewayRpcError('Token auth selected but no token provided.');
        return;
      }
      headers.Authorization = `Bearer ${token}`;
    } else if (gatewayRpcAuthMode === 'password') {
      const password = rpcValues.password.trim() || (gatewayPasswordInputRef.current?.value ?? gatewayPasswordInput).trim();
      if (!password) {
        setGatewayRpcError('Password auth selected but no password provided.');
        return;
      }
      headers.Authorization = `Basic ${btoa(`gateway:${password}`)}`;
    }

    setGatewayRpcLoading(true);
    setGatewayRpcError(null);
    try {
      const response = await fetch(`${localGatewayUrl}/gateway/rpc`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: `settings-${Date.now()}`,
          method,
          params,
        }),
      });
      const rawText = await response.text();
      try {
        const parsed = rawText ? JSON.parse(rawText) : {};
        setGatewayRpcResponse(JSON.stringify(parsed, null, 2));
      } catch {
        setGatewayRpcResponse(rawText);
      }
      if (!response.ok) {
        setGatewayRpcError(`HTTP ${response.status}`);
      }
    } catch (err) {
      console.error('Failed to run gateway rpc:', err);
      setGatewayRpcError(err instanceof Error ? err.message : 'Gateway RPC call failed.');
    } finally {
      setGatewayRpcLoading(false);
    }
  };

  const handleBuildDiffEnforcementModeChange = async (mode: BuildDiffEnforcementMode) => {
    const accomplish = getAccomplish();
    const previous = buildDiffEnforcementMode;
    setBuildDiffEnforcementMode(mode);
    setBuildDiffEnforcementSaving(true);
    try {
      await accomplish.setBuildDiffEnforcementMode(mode);
    } catch (err) {
      console.error('Failed to save Build Mode diff enforcement mode:', err);
      setBuildDiffEnforcementMode(previous);
    } finally {
      setBuildDiffEnforcementSaving(false);
    }
  };

  const allowTailscaleToggleDisabled = gatewayTailscaleMode !== 'serve' || gatewayAuthMode === 'password';
  const localGatewayUrl =
    gatewayStatus?.localUrl || automationInfo?.localUrl || automationInfo?.webhookUrl || 'http://127.0.0.1:18888';
  const localWebhookUrl = automationInfo?.localUrl || automationInfo?.webhookUrl || '';
  const lanWebhookUrls = automationInfo?.lanUrls ?? [];
  const publicWebhookUrl = gatewayStatus ? gatewayStatus.tailscaleUrl : automationInfo?.publicUrl ?? null;
  const publicOAuthBaseUrl = publicWebhookUrl;
  const oauthCallbackPath = '/api/opendeskmate/callback';
  const oauthPublicCallbackUrl = publicOAuthBaseUrl
    ? `${publicOAuthBaseUrl.replace(/\/+$/, '')}${oauthCallbackPath}`
    : '';

  const runDoctorChecks = async () => {
    const accomplish = getAccomplish();
    setDoctorRunning(true);

    try {
      const [model, apiKeys, ollamaConfig, skills] = await Promise.all([
        accomplish.getSelectedModel(),
        accomplish.getAllApiKeys(),
        accomplish.getOllamaConfig(),
        accomplish.getSkillsStatus(),
      ]);

      const hasApiKey = Object.values(apiKeys).some((entry) => entry.exists);
      const usingOllama = model?.provider === 'ollama' || !!ollamaConfig?.enabled;

      const checks: DoctorCheck[] = [];

      if (model?.model) {
        checks.push({
          id: 'model',
          title: 'Model selection',
          status: 'ok',
          message: `${model.model} is selected.`,
        });
      } else {
        checks.push({
          id: 'model',
          title: 'Model selection',
          status: 'error',
          message: 'No model selected yet.',
        });
      }

      if (usingOllama) {
        if (ollamaConfig?.baseUrl) {
          const result = await accomplish.testOllamaConnection(ollamaConfig.baseUrl);
          checks.push({
            id: 'ollama',
            title: 'Ollama connection',
            status: result.success ? 'ok' : 'warning',
            message: result.success
              ? `Connected to ${ollamaConfig.baseUrl}`
              : result.error || 'Unable to connect to Ollama.',
          });
        } else {
          checks.push({
            id: 'ollama',
            title: 'Ollama connection',
            status: 'warning',
            message: 'Ollama is selected but no server URL is configured.',
          });
        }
      } else {
        checks.push({
          id: 'api-keys',
          title: 'API keys',
          status: hasApiKey ? 'ok' : 'warning',
          message: hasApiKey ? 'At least one API key is configured.' : 'No API keys saved yet.',
        });
      }

      const requiredMissing = REQUIRED_SKILLS.filter((skillId) => {
        const entry = skills.find((skill) => skill.id === skillId);
        return !entry?.installed;
      });

      checks.push({
        id: 'skills',
        title: 'Core skills',
        status: requiredMissing.length === 0 ? 'ok' : 'warning',
        message: requiredMissing.length === 0
          ? 'Core skills are installed.'
          : `Missing: ${requiredMissing.join(', ')}`,
      });

      setDoctorChecks(checks);
    } catch (err) {
      console.error('Doctor checks failed:', err);
      setDoctorChecks([
        {
          id: 'doctor-error',
          title: 'Diagnostics',
          status: 'error',
          message: 'Unable to run diagnostics.',
        },
      ]);
    } finally {
      setDoctorRunning(false);
    }
  };

  const formatBytes = (bytes: number): string => {
    const gb = bytes / (1024 * 1024 * 1024);
    return `${gb.toFixed(1)} GB`;
  };

  const scheduleFallbackWorkspace = activeAgent?.workspaceRoot || workspaceRoot || null;

  const badgeIconMap = NODE_BADGE_ICONS.reduce<Record<string, (typeof NODE_BADGE_ICONS)[number]['Icon']>>(
    (acc, item) => {
      acc[item.id] = item.Icon;
      return acc;
    },
    {}
  );

  const resolveBadgeColor = (nodeId: string, fallback?: string) =>
    nodeBadgeColorEdits[nodeId] ?? fallback ?? '';

  const resolveBadgeIcon = (nodeId: string, fallback?: string) =>
    nodeBadgeIconEdits[nodeId] ?? fallback ?? 'monitor';

  const getReadableTextColor = (hex: string) => {
    const normalized = hex.replace('#', '');
    if (normalized.length !== 6) return '#0f172a';
    const r = parseInt(normalized.slice(0, 2), 16);
    const g = parseInt(normalized.slice(2, 4), 16);
    const b = parseInt(normalized.slice(4, 6), 16);
    const luminance = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
    return luminance > 0.5 ? '#0f172a' : '#ffffff';
  };

  const describeNodeLastSeen = (lastConnectedAtMs?: number | null) => {
    if (!lastConnectedAtMs) return 'Never connected';
    const deltaMs = Date.now() - lastConnectedAtMs;
    if (deltaMs < 20_000) return 'Online now';
    if (deltaMs < 60_000) return `Seen ${Math.round(deltaMs / 1000)}s ago`;
    if (deltaMs < 60 * 60 * 1000) return `Seen ${Math.round(deltaMs / 60000)}m ago`;
    return `Seen ${Math.round(deltaMs / (60 * 60 * 1000))}h ago`;
  };

  const formatNodeCommandError = (err: unknown, action: string) => {
    if (err instanceof Error && err.message.includes('timed out')) {
      return `Timed out waiting for ${action}. Make sure the companion page is open and authorized (Access token required if enabled).`;
    }
    return err instanceof Error ? err.message : `Unable to ${action}.`;
  };

  const agentBuilderCurrentStep = AGENT_BUILDER_STEPS[agentBuilderStepIndex] ?? AGENT_BUILDER_STEPS[0];
  const agentBuilderEffectiveModel = getAgentBuilderEffectiveModel();
  const agentBuilderEffectiveProvider = agentBuilderEffectiveModel?.provider ?? '';
  const agentBuilderProviderConfig = agentBuilderEffectiveProvider
    ? modelProviders.find((entry) => entry.id === agentBuilderEffectiveProvider)
    : null;
  const agentBuilderProviderRequiresKey = Boolean(
    agentBuilderProviderConfig?.requiresApiKey && agentBuilderEffectiveProvider !== 'ollama'
  );
  const agentBuilderProviderKeyStatus = agentBuilderEffectiveProvider
    ? apiKeyStatus?.[agentBuilderEffectiveProvider]
    : undefined;
  const agentBuilderProviderReadiness = (() => {
    if (!agentBuilderEffectiveModel?.model) {
      return {
        status: 'warning' as const,
        label: 'Model missing',
        detail: 'Choose a global model or enable an agent-specific model override.',
      };
    }
    if (agentBuilderEffectiveProvider === 'ollama') {
      const hasLocalModel = ollamaConnected || ollamaModels.length > 0;
      return {
        status: hasLocalModel ? ('ok' as const) : ('warning' as const),
        label: hasLocalModel ? 'Ollama model available' : 'Ollama not verified',
        detail: hasLocalModel
          ? `Local model route: ${formatSelectedModelLabel(agentBuilderEffectiveModel)}.`
          : 'No new check is run here. Use the Ollama test in Model settings if this route needs verification.',
      };
    }
    if (agentBuilderProviderRequiresKey) {
      if (apiKeyStatus === null) {
        return {
          status: 'info' as const,
          label: 'API key status loading',
          detail: `Waiting for saved ${getProviderDisplayName(agentBuilderEffectiveProvider)} key status.`,
        };
      }
      return {
        status: agentBuilderProviderKeyStatus?.exists ? ('ok' as const) : ('warning' as const),
        label: agentBuilderProviderKeyStatus?.exists ? 'API key saved' : 'API key missing',
        detail: agentBuilderProviderKeyStatus?.exists
          ? `${getProviderDisplayName(agentBuilderEffectiveProvider)} has a saved key.`
          : `${getProviderDisplayName(agentBuilderEffectiveProvider)} requires a saved API key before this agent can run.`,
      };
    }
    return {
      status: 'ok' as const,
      label: 'Provider configured',
      detail: `${getProviderDisplayName(agentBuilderEffectiveProvider)} does not require a saved key in this configuration.`,
    };
  })();
  const agentBuilderSelectedToolsetLabels = agentBuilderToolsetIds
    .map((toolsetId) => AGENT_BUILDER_TOOLSET_OPTIONS.find((option) => option.id === toolsetId)?.label ?? toolsetId);
  const agentBuilderCloneSource = agentBuilderCloneSourceId
    ? agents.find((agent) => agent.id === agentBuilderCloneSourceId)
    : null;
  const agentBuilderGatewayConnectorSummaries = gatewayConnectorExtensions
    .filter((entry) => entry.config.enabled || entry.secretSet || entry.config.agentId)
    .map((entry) => {
      const status = gatewayConnectorRuntimeStatusById.get(entry.runtimeKey);
      const boundAgentName = entry.config.agentId
        ? agents.find((agent) => agent.id === entry.config.agentId)?.name ?? entry.config.agentId
        : agents.find((agent) => agent.id === defaultAgentId)?.name ?? 'Default agent';
      return {
        key: `gateway-${entry.runtimeKey}`,
        name: entry.config.name || entry.definition.name,
        enabled: entry.config.enabled,
        boundAgentName,
        running: status?.running === true,
        configured: status?.configured ?? entry.secretSet,
        lastError: status?.lastError,
      };
    });
  const agentBuilderAppConnectorSummaries = appConnectorExtensions
    .filter((entry) => entry.config.enabled || entry.secretSet || entry.config.agentId)
    .map((entry) => {
      const status = appConnectorRuntimeStatusById.get(entry.runtimeKey);
      const owner = entry.config.agentId || defaultAgentId;
      const boundAgentName = agents.find((agent) => agent.id === owner)?.name ?? owner;
      return {
        key: `app-${entry.runtimeKey}`,
        name: entry.config.name || entry.definition.name,
        enabled: entry.config.enabled,
        boundAgentName,
        running: status?.running === true,
        configured: status?.configured ?? entry.secretSet,
        lastError: status?.lastError,
      };
    });
  const agentBuilderConnectorSummaries = [
    ...agentBuilderGatewayConnectorSummaries,
    ...agentBuilderAppConnectorSummaries,
  ];
  const agentBuilderReadinessItems = [
    {
      id: 'purpose',
      status: agentBuilderName.trim() ? ('ok' as const) : ('warning' as const),
      title: 'Purpose',
      detail: agentBuilderName.trim()
        ? `${agentBuilderName.trim()}${agentBuilderRoleName.trim() ? ` (${agentBuilderRoleName.trim()})` : ''}`
        : 'Agent name is required before saving.',
    },
    {
      id: 'provider',
      status: agentBuilderProviderReadiness.status,
      title: agentBuilderProviderReadiness.label,
      detail: agentBuilderProviderReadiness.detail,
    },
    {
      id: 'tools',
      status: agentBuilderToolsetIds.length > 0 ? ('ok' as const) : ('warning' as const),
      title: 'Toolsets',
      detail: agentBuilderToolsetIds.length > 0
        ? `${agentBuilderSelectedToolsetLabels.join(', ')}. ${agentBuilderDeferredToolDiscoveryEnabled ? 'On-demand discovery enabled.' : 'Full mode from task start.'}`
        : 'No formal toolsets selected.',
    },
    {
      id: 'learning',
      status: agentBuilderMemoryWriteMode === 'off' && agentBuilderSkillAutomationMode === 'off' ? ('info' as const) : ('ok' as const),
      title: 'Learning',
      detail: `Memory ${agentBuilderMemoryWriteMode}; skill learning ${agentBuilderSkillAutomationMode}.`,
    },
    {
      id: 'connectors',
      status: agentBuilderConnectorSummaries.length === 0
        ? ('info' as const)
        : agentBuilderAlwaysOnEnabled
          ? ('ok' as const)
          : ('warning' as const),
      title: 'Connector readiness',
      detail: agentBuilderConnectorSummaries.length === 0
        ? 'No configured connector bindings are visible in Settings.'
        : agentBuilderAlwaysOnEnabled
          ? `${agentBuilderConnectorSummaries.filter((entry) => entry.running).length}/${agentBuilderConnectorSummaries.length} configured connectors currently report running.`
          : 'Always-on is off; connector delivery for this agent stays paused until enabled.',
    },
    {
      id: 'chat-tools',
      status: agentBuilderReadinessResult
        ? (agentBuilderReadinessResult.safeToEnable ? ('ok' as const) : ('warning' as const))
        : ('info' as const),
      title: 'Chat tool compatibility',
      detail: agentBuilderReadinessResult
        ? agentBuilderReadinessResult.recommendation
        : 'Run the compatibility check to reuse the existing Chat tool coverage proof.',
    },
  ];
  const getAgentBuilderReadinessBadgeClass = (status: 'ok' | 'warning' | 'info') => {
    if (status === 'ok') return 'bg-success/10 text-success';
    if (status === 'warning') return 'bg-warning/10 text-warning';
    return 'bg-muted text-muted-foreground';
  };

  const usageProviders = remoteModelProviders.map((entry) => ({ id: entry.id, name: entry.name }));
  const getUsageInputMissCost = (row?: UsagePricingSettings['providers'][number] | null) =>
    typeof row?.inputMissCostPer1m === 'number'
      ? row.inputMissCostPer1m
      : (typeof row?.inputCostPer1m === 'number' ? row.inputCostPer1m : null);
  const updateUsagePricing = (updater: (prev: UsagePricingSettings) => UsagePricingSettings) => {
    setUsagePricingError(null);
    setPricingDirty(true);
    setUsagePricing((prev) => {
      const base: UsagePricingSettings =
        prev ?? { currency: 'USD', updatedAt: new Date().toISOString(), providers: [] };
      return updater(base);
    });
  };

  const handleSaveUsagePricing = async () => {
    if (!usagePricing) return;
    setUsagePricingSaving(true);
    setUsagePricingError(null);
    try {
      const saved = await getAccomplish().setUsagePricing({
        ...usagePricing,
        updatedAt: new Date().toISOString(),
      });
      setUsagePricing(saved);
      setPricingSavedAt(saved.updatedAt);
      setPricingDirty(false);
    } catch (err) {
      console.error('Failed to save usage pricing:', err);
      setUsagePricingError('Unable to save pricing settings.');
    } finally {
      setUsagePricingSaving(false);
    }
  };

  const openAutoFillPicker = () => {
    // Default selections: provider defaults + models used
    const next = new Set<string>();
    for (const p of usageProviders) {
      next.add(`${p.id}:default`);
      const models = usageModelsUsed?.[p.id] ?? [];
      for (const m of models) next.add(`${p.id}:${m}`);
    }
    setUsageAutofillTargets(next);
    setUsageAutofillResult(null);
    setUsageAutofillOverwrite(false);
    setUsageAutofillStep('pick');
    setUsageAutofillOpen(true);
  };

  const handleAutoFillUsagePricing = async () => {
    setUsageAutofillLoading(true);
    setUsagePricingError(null);
    try {
      const targets = usageAutofillTargets.size > 0
        ? Array.from(usageAutofillTargets.values()).map((t) => {
          const [provider, ...parts] = t.split(':');
            const model = parts.join(':');
          return { provider, model: model === 'default' ? null : model };
        })
        : [];
      const result = await getAccomplish().autoFillUsagePricingWithAI({
        currency: (usagePricing?.currency ?? 'USD') as any,
        targets: targets as any,
      });
      setUsageAutofillResult(result);
      setUsageAutofillStep('preview');
    } catch (err) {
      console.error('Failed to auto-fill pricing:', err);
      setUsagePricingError('Unable to auto-fill pricing.');
    } finally {
      setUsageAutofillLoading(false);
    }
  };

  const applyUsageAutofill = () => {
    if (!usageAutofillResult) return;
    updateUsagePricing((prev) => {
      // Do not change currency unless the user already set it (we send current currency in request).
      const nextCurrency = prev.currency;

      const suggestions = usageAutofillResult.providers ?? [];
      const nextProviders = prev.providers.slice();

      for (const s of suggestions) {
        const provider = s.provider;
        const model = s.model ?? null;
        const effectiveFrom = s.effectiveFrom ?? null;
        const idx = nextProviders.findIndex((r) =>
          r.provider === provider &&
          (r.model ?? null) === model &&
          (r.effectiveFrom ?? null) === effectiveFrom
        );

        if (idx === -1) {
          nextProviders.push(s);
          continue;
        }

        if (usageAutofillOverwrite) {
          nextProviders[idx] = s;
          continue;
        }

        const existing = nextProviders[idx];
        nextProviders[idx] = {
          ...existing,
          inputHitCostPer1m: existing.inputHitCostPer1m ?? s.inputHitCostPer1m,
          inputMissCostPer1m: getUsageInputMissCost(existing) ?? s.inputMissCostPer1m,
          outputCostPer1m: existing.outputCostPer1m ?? s.outputCostPer1m,
          // keep existing effectiveFrom (same key), and preserve manual source if present
          pricingSource: existing.pricingSource,
          pricingUpdatedAt: existing.pricingUpdatedAt,
          createdAt: existing.createdAt,
          model: existing.model ?? s.model ?? null,
        };
      }

      return {
        ...prev,
        currency: nextCurrency,
        providers: nextProviders,
        updatedAt: new Date().toISOString(),
      };
    });
    setUsageAutofillOpen(false);
  };

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(
        SETTINGS_SECTION_EXPANDED_STORAGE_KEY,
        JSON.stringify(expandedSettingsSections)
      );
    } catch {
      // Ignore storage failures; settings still work for the current session.
    }
  }, [expandedSettingsSections]);

  const getSettingsSectionSummary = (heading: string): string | null => {
    if (!availableSectionSummaries.has(heading)
        && heading !== 'Doctor' && heading !== 'Saved Prompts & Recipes') return null;
    switch (heading) {
      case 'Model & API settings':
      case 'Model': {
        const modelLabel = selectedModel
          ? `${getProviderDisplayName(selectedModel.provider)} / ${selectedModel.model}`
          : 'No default model selected';
        return `${modelLabel} • ${agentSpeedMode} mode • ${savedKeys.length} API key${savedKeys.length === 1 ? '' : 's'} • ${customModelProviders.length} custom provider${customModelProviders.length === 1 ? '' : 's'}`;
      }
      case 'Bring Your Own Model/API Key':
        return `${savedKeys.length} API key${savedKeys.length === 1 ? '' : 's'} • ${customModelProviders.length} custom provider${customModelProviders.length === 1 ? '' : 's'}`;
      case 'Skills': {
        const installedCount = skillsStatus.filter((skill) => skill.installed).length;
        const totalCount = skillsStatus.length;
        const userSkillCount = userSkillsReport?.skills?.length ?? 0;
        return `${installedCount}/${totalCount} bundled skills installed • ${userSkillCount} user skill${userSkillCount === 1 ? '' : 's'}`;
      }
      case 'Plugins': {
        const totalCount = pluginRegistryState?.plugins?.length ?? 0;
        const enabledCount = pluginRegistryState?.plugins?.filter((plugin) => plugin.valid && plugin.enabled).length ?? 0;
        return `${enabledCount}/${totalCount} enabled • ${pluginRegistryState?.roots?.managed ? 'managed root ready' : 'managed root unavailable'}`;
      }
      case 'Automations':
        return `${schedules.length} schedule${schedules.length === 1 ? '' : 's'} • Webhooks and run history`;
      case 'OpenDeskMate Web':
        return 'Browser links, paired devices and access history';
      case 'Gateway & Security':
        return 'Network, authentication and security log';
      case 'Messaging Connector Extensions': {
        const secretCount = gatewayConnectorExtensions.filter((entry) => entry.secretSet).length;
        return `${gatewayConnectorEnabledCount}/${gatewayConnectorExtensions.length} enabled • ${secretCount} credential${secretCount === 1 ? '' : 's'} set`;
      }
      case 'App Connector Extensions': {
        const verified = appConnectorRuntimeStatuses.filter((status) => status.health === 'verified').length;
        return `${appConnectorEnabledCount}/${appConnectorExtensions.length} enabled • ${verified} verified`;
      }
      case 'Voice Wake + Talk Mode': {
        return voiceWakeConfig ? [voiceWakeConfig.enabled ? 'Voice wake on' : 'Voice wake off', voiceWakeConfig.sttEngine === 'web-speech' ? 'Web Speech' : 'Local Whisper'].join(' · ') : 'Wake words and dictation';
      }
      case 'Mobile node companions (pilot)': {
        const pairedCount = nodePairing?.paired?.length ?? 0;
        const pendingCount = nodePairing?.pending?.length ?? 0;
        return `${mobileNodesEnabled ? 'Enabled' : 'Disabled'} • ${pairedCount} paired • ${pendingCount} pending`;
      }
      case 'Agents': {
        const defaultAgentName = agents.find((agent) => agent.id === defaultAgentId)?.name ?? 'None';
        return `${agents.length} agent${agents.length === 1 ? '' : 's'} • Active: ${activeAgent?.name || 'None'} • Default: ${defaultAgentName}`;
      }
      case 'Startup': {
        const enabledToggles = [runInBackground, launchAtLogin].filter(Boolean).length;
        return `${enabledToggles} startup toggle${enabledToggles === 1 ? '' : 's'} enabled`;
      }
      case 'Build Mode Safety':
        return buildDiffEnforcementMode === 'auto-apply'
          ? 'Full Auto-Apply (no approval)'
          : buildDiffEnforcementMode === 'preview-only'
            ? 'Preview Only (no approval)'
            : 'Approval Mode (safe)';
      case 'Execution Profiles': {
        const activeCount = executionProfiles.filter((profile) => !profile.archived).length;
        const defaultProfile = executionProfiles.find((profile) => profile.id === executionProfilesDefaultId);
        return `${activeCount} active profile${activeCount === 1 ? '' : 's'} • Default: ${defaultProfile?.name || 'Local Windows'}`;
      }
      case 'Workspace Defaults':
        return workspaceRoot || 'No global workspace default set';
      case 'Memory (User Context)': {
        const userChars = memoryUser.trim().length;
        const longTermChars = memoryLongTerm.trim().length;
        const dailyChars = memoryDaily.trim().length;
        return `${userChars} user chars • ${longTermChars} long-term chars • ${dailyChars} daily chars • ${memorySnapshots.length} snapshot${memorySnapshots.length === 1 ? '' : 's'}`;
      }
      case 'API usage estimate':
      case 'Usage estimate': {
        const rowCount = usagePricing?.providers?.length ?? 0;
        return `${rowCount} pricing row${rowCount === 1 ? '' : 's'} • ${(usagePricing?.currency || 'USD').toUpperCase()}`;
      }
      case 'Saved Prompts & Recipes':
        return 'Create reusable prompts or start with a built-in recipe.';
      case 'Browser Profile':
        return browserProfile === 'default' ? 'Using default profile' : `Profile: ${browserProfile}`;
      case 'Permission Policy':
        return `${permissionPolicyAllowWorkspaceWritesWithoutPrompt ? 'Workspace writes auto-allow' : 'Workspace writes follow policy'} • tool default ${permissionPolicyRuntimeDefaultToolDecision} • ${permissionPolicyAuditEntries.length} audit entr${permissionPolicyAuditEntries.length === 1 ? 'y' : 'ies'}`;
      case 'Developer':
        return debugMode ? 'Debug mode enabled' : 'Debug mode disabled';
      case 'Doctor': {
        const okCount = doctorChecks.filter((check) => check.status === 'ok').length;
        const warningCount = doctorChecks.filter((check) => check.status === 'warning').length;
        const errorCount = doctorChecks.filter((check) => check.status === 'error').length;
        if (doctorChecks.length === 0) return 'No checks run yet';
        return `${okCount} ok • ${warningCount} warning${warningCount === 1 ? '' : 's'} • ${errorCount} error${errorCount === 1 ? '' : 's'}`;
      }
      case 'About':
        return `Version ${appVersion || 'loading...'} • ${appPlatform || 'platform unknown'}`;
      default:
        return null;
    }
  };

  const basicSettingsSectionHeadings = new Set([
    'Automations',
    'OpenDeskMate Web',
    'Gateway & Security',
    'Model & API settings',
    'Agents',
    'Execution Profiles',
    'Workspace Defaults',
    'Interaction appearance',
    'API usage estimate',
    'Saved Prompts & Recipes',
    'Doctor',
    'About',
  ]);
  const isSettingsSectionExpandedByHeading = (heading: string): boolean =>
    (settingsNavigationMode === 'category' && (
      selectedSettingsSectionId === getSettingsSectionKey(heading)
      || heading === 'Model & API settings'
      || Boolean(deferredSettingsSectionQuery.trim())
    ))
    || heading === 'About'
    || (settingsMode === 'basic' && basicSettingsSectionHeadings.has(heading))
    || Boolean(expandedSettingsSections[getSettingsSectionKey(heading)]);

  const renderCollapsibleSettingsSections = (children: ReactNode): ReactNode => {
    const items = Children.toArray(children).flatMap((child) => {
      if (isValidElement<{ children?: ReactNode }>(child) && child.type === Fragment) {
        return Children.toArray(child.props.children);
      }
      return [child];
    });

    const sections: Array<{
      key: string;
      sectionId: string;
      heading: ReactElement;
      headingText: string;
      sectionClass: string;
      content: ReactNode[];
      summary: string | null;
    }> = [];

    for (const [index, child] of items.entries()) {
      if (!isValidElement<{ children?: ReactNode; className?: string }>(child)) {
        continue;
      }

      const sectionChildren = Children.toArray(child.props.children);
      const headingIndex = sectionChildren.findIndex(
        (entry) => isValidElement(entry) && entry.type === 'h2'
      );
      if (headingIndex < 0) {
        continue;
      }

      const headingNode = sectionChildren[headingIndex];
      if (!isValidElement<{ className?: string; children?: ReactNode }>(headingNode)) {
        continue;
      }

      const headingText = extractNodeText(headingNode.props.children).replace(/\s+/g, ' ').trim();
      if (!headingText) {
        continue;
      }

      const sectionId = getSettingsSectionKey(headingText);
      const originalHeadingClass =
        typeof headingNode.props.className === 'string' ? headingNode.props.className : '';
      const normalizedHeadingClass = originalHeadingClass
        .replace(/\bmb-\d+\b/g, '')
        .replace(/\s+/g, ' ')
        .trim();
      const headingClass = [normalizedHeadingClass, 'm-0 text-[15px] font-semibold tracking-wide text-foreground']
        .filter(Boolean)
        .join(' ');
      const heading = cloneElement(headingNode as ReactElement<{ className?: string }>, {
        className: headingClass,
      });
      const sectionClass =
        typeof child.props.className === 'string' && child.props.className.trim().length > 0
          ? child.props.className
          : '';
      const summary = getSettingsSectionSummary(headingText);

      sections.push({
        key: String(child.key ?? sectionId),
        sectionId,
        heading,
        headingText,
        sectionClass,
        content: sectionChildren.filter((_, childIndex) => childIndex !== headingIndex),
        summary,
      });
    }

    const visibleModeSections = settingsMode === 'basic' && !deferredSettingsSectionQuery.trim()
      ? sections.filter((section) => basicSettingsSectionHeadings.has(section.headingText))
      : sections;
    const allSectionIds = visibleModeSections.map((section) => section.sectionId);
    const isNonCollapsibleSection = (section: { headingText: string }) => section.headingText === 'About';
    const normalizedQuery = deferredSettingsSectionQuery.trim().toLowerCase();
    const filteredSections = normalizedQuery
      ? visibleModeSections.filter((section) => {
          const keywords = SETTINGS_SECTION_SEARCH_KEYWORDS[section.headingText] || [];
          const haystack = `${section.headingText} ${section.summary || ''} ${keywords.join(' ')}`.toLowerCase();
          return haystack.includes(normalizedQuery);
        })
      : visibleModeSections;
    const allExpanded =
      visibleModeSections.length > 0
      && visibleModeSections.every((section) => (
        isNonCollapsibleSection(section) || isSettingsSectionExpandedByHeading(section.headingText)
      ));
    const currentActiveSettingsSectionId = settingsNavigationMode === 'category' ? selectedSettingsSectionId : activeSettingsSectionIdRef.current;
    const effectiveActiveSectionId =
      currentActiveSettingsSectionId && filteredSections.some((section) => section.sectionId === currentActiveSettingsSectionId)
        ? currentActiveSettingsSectionId
        : filteredSections[0]?.sectionId ?? '';
    const setupChecklistItems = [
      { label: 'Model/API', done: Boolean(selectedModel && savedKeys.length > 0) },
      { label: 'Workspace', done: Boolean(workspaceRoot) },
      { label: 'Skills', done: skillsStatus.length === 0 || skillsStatus.some((skill) => skill.installed) },
      { label: 'Pricing', done: Boolean((usagePricing?.providers?.length ?? 0) > 0) },
      { label: 'First agent', done: agents.length > 0 },
      { label: 'Doctor', done: doctorChecks.length > 0 && doctorChecks.every((check) => check.status !== 'error') },
    ];
    const scrollToSettingsSection = (sectionId: string) => {
      if (!sectionId) return;
      setSelectedSettingsSectionId(sectionId);
      setExpandedSettingsSections(previous => ({ ...previous, [sectionId]: true }));
      markSettingsMenuSectionActive(sectionId);
      if (settingsNavigationMode === 'category') {
        settingsContentScrollRef.current?.scrollTo({ top: 0 });
        return;
      }

      const scrollNow = () => {
        const container = settingsContentScrollRef.current;
        const target = settingsSectionRefs.current[sectionId];
        if (!container || !target) return;
        if (settingsScrollRafRef.current !== null) {
          window.cancelAnimationFrame(settingsScrollRafRef.current);
          settingsScrollRafRef.current = null;
        }
        const containerRect = container.getBoundingClientRect();
        const targetRect = target.getBoundingClientRect();
        const targetTop = container.scrollTop + targetRect.top - containerRect.top - 12;
        const maxTop = Math.max(0, container.scrollHeight - container.clientHeight);
        container.scrollTop = Math.max(0, Math.min(targetTop, maxTop));
      };

      scrollNow();
      expandSettingsSectionSoon(sectionId);
    };

    return (
      <div className="flex h-full min-h-0 flex-col">
        <div className="flex shrink-0 items-center justify-between gap-4 border-b border-border bg-background/95 px-5 py-3">
          <div className="min-w-0">
            <DialogTitle className="text-lg">Settings</DialogTitle>
            <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <span>{settingsMode === 'basic' ? 'Basic mode' : 'Advanced mode'}</span>
              <span aria-hidden="true">•</span>
              <span>
                {settingsNavigationMode === 'category' ? 'Browse' : 'Showing'} {filteredSections.length} of {visibleModeSections.length} section{visibleModeSections.length === 1 ? '' : 's'}
              </span>
            </div>
          </div>
          <Button type="button" variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            Close
          </Button>
        </div>

        <div className="grid min-h-0 flex-1 grid-cols-[300px_minmax(0,1fr)] overflow-hidden">
          <aside className="flex min-h-0 flex-col border-r border-border bg-muted/20">
            <div className="space-y-3 border-b border-border p-3">
              <div className="rounded-lg border border-border/70 bg-background/70 p-1">
                <div className="grid grid-cols-2 gap-1">
                  {(['basic', 'advanced'] as const).map((mode) => {
                    const active = settingsMode === mode;
                    return (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => setSettingsMode(mode)}
                        aria-pressed={active}
                        className={`rounded-md px-3 py-2 text-xs font-semibold transition-colors ${
                          active
                            ? 'bg-primary text-primary-foreground shadow-sm'
                            : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                        }`}
                      >
                        {mode === 'basic' ? 'Basic' : 'Advanced'}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                <input
                  type="text"
                  value={settingsSectionQuery}
                  onChange={(e) => setSettingsSectionQuery(e.target.value)}
                  placeholder="Search settings..."
                  className="w-full rounded-md border border-input bg-background py-2 pl-8 pr-3 text-sm"
                />
              </div>

              <div className="flex gap-2" aria-label="Settings layout">
                <Button size="sm" variant={settingsNavigationMode === 'category' ? 'default' : 'outline'} aria-pressed={settingsNavigationMode === 'category'} onClick={() => setSettingsNavigationMode('category')}>By category</Button>
                <Button size="sm" variant={settingsNavigationMode === 'all' ? 'default' : 'outline'} aria-pressed={settingsNavigationMode === 'all'} onClick={() => setSettingsNavigationMode('all')}>All sections</Button>
              </div>
              <div className={settingsNavigationMode === 'all' ? 'flex items-center gap-2' : 'hidden'}>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="flex-1"
                  onClick={() =>
                    setExpandedSettingsSections(
                      Object.fromEntries(allSectionIds.map((sectionId) => [sectionId, true]))
                    )
                  }
                  disabled={allSectionIds.length === 0 || allExpanded}
                >
                  Expand all
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="flex-1"
                  onClick={() => setExpandedSettingsSections({})}
                  disabled={allSectionIds.length === 0 || !Object.values(expandedSettingsSections).some(Boolean)}
                >
                  Collapse all
                </Button>
              </div>
            </div>

            {settingsMode === 'basic' ? (
              <details className="border-b border-border p-3">
                <summary className="cursor-pointer text-sm font-medium">Setup checklist · {setupChecklistItems.filter(item => item.done).length}/{setupChecklistItems.length}</summary>
                <div className="grid gap-1.5">
                  {setupChecklistItems.map((item) => (
                    <div key={item.label} className="flex items-center gap-2 rounded-md border border-border/60 bg-background/60 px-2.5 py-1.5 text-xs">
                      {item.done ? (
                        <CheckCircle2 className="h-3.5 w-3.5 text-success" />
                      ) : (
                        <AlertCircle className="h-3.5 w-3.5 text-warning" />
                      )}
                      <span className={item.done ? 'text-foreground' : 'text-muted-foreground'}>{item.label}</span>
                    </div>
                  ))}
                </div>
              </details>
            ) : null}

            <nav className="min-h-0 flex-1 overflow-y-auto p-2" aria-label="Settings sections">
              {filteredSections.length === 0 ? (
                <div className="rounded-lg border border-dashed border-border/70 px-3 py-4 text-xs text-muted-foreground">
                  No sections match &quot;{settingsSectionQuery.trim()}&quot;.
                </div>
              ) : (
                <div className="space-y-1">
                  {filteredSections.map((section) => {
                    const active = section.sectionId === effectiveActiveSectionId;
                    const sectionVisual = SETTINGS_SECTION_VISUALS[section.headingText] ?? DEFAULT_SETTINGS_SECTION_VISUAL;
                    const SectionIcon = sectionVisual.Icon;
                    return (
                      <button
                        key={section.sectionId}
                        ref={(element) => {
                          settingsMenuItemRefs.current[section.sectionId] = element;
                        }}
                        type="button"
                        data-active={active ? 'true' : 'false'}
                        aria-current={active ? 'true' : undefined}
                        onClick={() => scrollToSettingsSection(section.sectionId)}
                        className="group relative w-full rounded-lg border border-border/35 bg-background/45 py-2 pl-4 pr-3 text-left text-foreground/85 hover:border-primary/35 hover:bg-background/80 hover:text-foreground data-[active=true]:border-primary/55 data-[active=true]:bg-primary/12 data-[active=true]:text-foreground data-[active=true]:shadow-sm"
                      >
                        <span
                          className="absolute left-1.5 top-2 bottom-2 w-1 rounded-full bg-border group-hover:bg-primary/60 group-data-[active=true]:bg-primary"
                          aria-hidden="true"
                        />
                        <div className="flex min-w-0 items-center gap-2">
                          <span
                            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-border/70 bg-muted/40 text-muted-foreground group-hover:text-foreground group-data-[active=true]:border-primary/45 group-data-[active=true]:bg-primary/15 group-data-[active=true]:text-primary"
                            aria-hidden="true"
                          >
                            <SectionIcon className="h-3.5 w-3.5" />
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-[13px] font-semibold tracking-wide">{section.headingText}</div>
                            {section.summary && (
                              <div className="mt-0.5 truncate text-[11px] leading-4 text-muted-foreground group-hover:text-muted-foreground/95">
                                {section.summary}
                              </div>
                            )}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </nav>
          </aside>

          <div
            ref={settingsContentScrollRef}
            onScroll={handleSettingsContentScroll}
            className="min-h-0 overflow-y-auto bg-background/20 px-5 py-4"
          >
            <div className="mx-auto max-w-6xl space-y-5 pb-8">
              {filteredSections.length === 0 && (
                <div className="rounded-xl border border-dashed border-border/70 px-4 py-5 text-sm text-muted-foreground">
                  No settings sections match &quot;{settingsSectionQuery.trim()}&quot;.
                </div>
              )}

              {filteredSections.map((section) => {
                const isForcedExpanded = settingsNavigationMode === 'category' || isNonCollapsibleSection(section);
                const isExpanded =
                  isForcedExpanded
                  || isSettingsSectionExpandedByHeading(section.headingText)
                  || Boolean(normalizedQuery && filteredSections.length === 1 && filteredSections[0]?.sectionId === section.sectionId);
                const sectionVisual = SETTINGS_SECTION_VISUALS[section.headingText] ?? DEFAULT_SETTINGS_SECTION_VISUAL;
                const SectionIcon = sectionVisual.Icon;

                return (
                  <section
                    hidden={settingsNavigationMode === 'category' && section.sectionId !== effectiveActiveSectionId}
                    id={section.sectionId}
                    ref={(element) => {
                      settingsSectionRefs.current[section.sectionId] = element;
                    }}
                    key={section.key}
                    className={[section.headingText === 'Permission Policy' ? 'overflow-clip' : 'overflow-hidden', 'rounded-lg border border-border bg-card', section.sectionClass]
                      .filter(Boolean)
                      .join(' ')}
                  >
                    <div
                      className={[
                        'relative flex items-start justify-between gap-3 border-b border-border/80 px-4 py-3.5',
                        sectionVisual.headerClass,
                      ].join(' ')}
                    >
                      <span className={['absolute left-0 top-0 bottom-0 w-1.5', sectionVisual.accentClass].join(' ')} aria-hidden="true" />
                      <div className="flex min-w-0 items-start gap-3 pl-1">
                        <div
                          className={[
                            'mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border',
                            sectionVisual.iconClass,
                          ].join(' ')}
                          aria-hidden="true"
                        >
                          <SectionIcon className="h-4 w-4" />
                        </div>
                        <div className="min-w-0">
                          {section.heading}
                          {section.summary && (
                            <p className="mt-1 truncate text-xs text-muted-foreground">
                              {section.headingText === 'Model & API settings' ? 'Choose a default model and manage your connections.'
                                : section.headingText === 'Permission Policy' ? 'Choose when agents can act and when they need to ask.'
                                : section.headingText === 'Messaging Connector Extensions' ? 'Connect messaging apps and choose which agents handle incoming messages.'
                                : section.headingText === 'Skills' ? 'Manage the playbooks your agents use.'
                                : section.summary}
                            </p>
                          )}
                        </div>
                      </div>
                      {section.headingText === 'Skills' && isExpanded && (
                        <SkillActions onImport={() => setImportingUserSkillZip(true)} onNew={() => setCreatingUserSkill(true)} />
                      )}
                      {!isForcedExpanded && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            setExpandedSettingsSections((prev) => ({
                              ...prev,
                              [section.sectionId]: !prev[section.sectionId],
                            }))
                          }
                          className="shrink-0"
                          aria-expanded={isExpanded}
                        >
                          {isExpanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                          <span className="ml-1">{isExpanded ? 'Collapse' : 'Expand'}</span>
                        </Button>
                      )}
                    </div>
                    {isExpanded && (
                      <SettingsSectionContent
                        active={settingsNavigationMode === 'all' || section.sectionId === effectiveActiveSectionId}
                        heading={section.headingText}
                        load={loadSettingsSection}
                      >
                        {section.content}
                      </SettingsSectionContent>
                    )}
                  </section>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        hideCloseButton
        className="h-[calc(100vh-24px)] w-[calc(100vw-24px)] max-w-[1600px] overflow-hidden overflow-x-hidden p-0 flex flex-col"
      >
        {renderCollapsibleSettingsSections(
          <>
          <section>
            <h2 className="mb-4 text-base font-medium text-foreground">Interaction appearance</h2>
            <ExperienceSettings />
          </section>
          <section>
            <h2 className="mb-4 text-base font-medium text-foreground">
              Model & API settings
              <InfoTip text="Choose a default model from a subscription, API provider or local Ollama server." />
            </h2>
            <SettingsPanel render={() => (
            <>
            <div>
              <div className="mb-4 flex gap-4 border-b border-border" role="group" aria-label="Model source">
                {(['cloud', 'local'] as const).map(tab => {
                  const Icon = tab === 'cloud' ? Cloud : Server;
                  return (
                    <ButtonTip key={tab} text={tab === 'cloud' ? 'Use a subscription or cloud API.' : 'Use models running on Ollama.'}>
                      <button type="button" aria-pressed={activeTab === tab} onClick={() => setActiveTab(tab)}
                        className="flex items-center gap-2 border-b-2 border-transparent px-2 pb-3 text-sm font-medium text-muted-foreground hover:text-foreground aria-pressed:border-sky-500 aria-pressed:text-foreground">
                        <Icon className="h-4 w-4" />{tab === 'cloud' ? 'Cloud Providers' : 'Local Models'}
                      </button>
                    </ButtonTip>
                  );
                })}
              </div>

              {activeTab === 'cloud' ? (
                <div className="rounded-xl border border-border bg-muted/25 p-4">
                  <div className="grid items-end gap-4 min-[1100px]:grid-cols-[minmax(0,1.5fr)_minmax(16rem,1fr)]">
                  {loadingModel ? (
                    <div className="h-10 animate-pulse rounded-md bg-muted" />
                  ) : (
                    <div className="grid min-w-0 gap-2">
                      <div className="flex items-center gap-1 font-semibold">
                        <label htmlFor="settings-cloud-model">Default model</label>
                        <InfoTip text="Choose the default model for agents that do not override it." />
                      </div>
                      <div className="relative">
                        {cloudProvider && <span className="pointer-events-none absolute left-3 top-2.5"><ProviderMark id={cloudProvider.id} /></span>}
                        <select id="settings-cloud-model" aria-label="Default model"
                          data-testid="settings-model-select"
                          value={cloudModel?.fullId ?? ''}
                          onChange={(e) => void handleModelChange(e.target.value)}
                          className={'h-10 w-full truncate rounded-md border border-input bg-background pr-3 text-sm ' + (cloudProvider ? 'pl-10' : 'pl-3')}
                        >
                        <option value="" disabled>Select a model...</option>
                        {remoteModelProviders.map((provider) => {
                          const hasApiKey = !provider.requiresApiKey ||
                            apiKeyStatus?.[provider.id]?.exists ||
                            savedKeys.some((k) => k.provider === provider.id);
                          return (
                            <optgroup key={provider.id} label={`${provider.name} models`}>
                              {provider.models.map((model) => (
                                <option
                                  key={model.fullId}
                                  value={model.fullId}
                                >
                                  {settingsModelLabel(model)} · {isPlan(provider.id) ? (provider.id === 'chatgpt-plan' ? 'ChatGPT subscription' : 'Gemini subscription') : provider.requiresApiKey ? 'API key' : provider.name}{!hasApiKey ? ' (No API key)' : ''}
                                </option>
                              ))}
                            </optgroup>
                          );
                        })}
                        </select>
                      </div>
                    </div>
                  )}
                    <div className="grid gap-2">
                      <div className="flex items-center gap-1 text-xs text-muted-foreground">
                        Speed mode
                        <InfoTip text="Fast prioritizes speed, Balanced uses stronger models for complex prompts, and Deep favors quality. Build runs have separate token allowances for each mode." />
                      </div>
                      <div role="group" aria-label="Speed mode" className="grid h-10 grid-cols-3 rounded-md border border-input bg-background p-0.5">
                        {(['fast', 'balanced', 'deep'] as const).map(mode => (
                          <button key={mode} type="button" disabled={agentSpeedModeSaving}
                            aria-pressed={agentSpeedMode === mode} onClick={() => void handleSpeedModeChange(mode)}
                            className="rounded px-2 text-sm font-medium capitalize text-muted-foreground hover:bg-muted aria-pressed:bg-sky-600 aria-pressed:text-white disabled:opacity-60">
                            {mode}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                  <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    <Gauge className="h-4 w-4" /> Context window
                    {cloudContext != null && <span className="font-medium tabular-nums text-foreground">{cloudContext.toLocaleString()} tokens</span>}
                    <button type="button" onClick={openModelLimits} className="ml-1 flex items-center gap-1.5 border-l border-border pl-3 font-medium text-sky-600 hover:underline dark:text-sky-300">
                      <Pencil className="h-3.5 w-3.5" /> Edit limits
                    </button>
                  </div>
                  {modelStatusMessage && <p role="status" className="mt-2 text-xs">{modelStatusMessage}</p>}
                  {selectedModel
                    && selectedModel.provider !== 'ollama'
                    && remoteModelProviders.find((entry) => entry.id === selectedModel.provider)?.requiresApiKey
                    && !(
                      apiKeyStatus?.[selectedModel.provider]?.exists ||
                      savedKeys.some((k) => k.provider === selectedModel.provider)
                    ) && (
                    <p className="mt-3 text-sm text-warning">
                      No API key configured for {getProviderDisplayName(selectedModel.provider)}. Add one below.
                    </p>
                  )}

                  {modelLimitsError && (
                    <p className="mt-2 text-xs text-destructive">{modelLimitsError}</p>
                  )}
                </div>
              ) : (
                <>
                  <p className="mb-4 text-sm text-muted-foreground leading-relaxed">
                    Connect to a local Ollama server to use models running on your machine.
                  </p>

                  <div className="mb-4">
                    <label className="mb-2 block text-sm font-medium text-foreground">
                      Ollama Server URL
                      <InfoTip text="Install Ollama, start the service, then enter its base URL (default http://localhost:11434)." />
                    </label>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={ollamaUrl}
                        onChange={(e) => {
                          setOllamaUrl(e.target.value);
                          setOllamaConnected(false);
                          setOllamaModels([]);
                        }}
                        placeholder="http://localhost:11434"
                        className="flex-1 rounded-md border border-input bg-background px-3 py-2 text-sm"
                      />
                      <ButtonTip text="Test connection and fetch available local models.">
                        <button
                          onClick={handleTestOllama}
                          disabled={testingOllama}
                          className="rounded-md bg-muted px-4 py-2 text-sm font-medium hover:bg-muted/80 disabled:opacity-50"
                        >
                          {testingOllama ? 'Testing...' : 'Test'}
                        </button>
                      </ButtonTip>
                    </div>
                  </div>

                  {ollamaConnected && (
                    <div className="mb-4 flex items-center gap-2 text-sm text-success">
                      <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                      </svg>
                      Connected - {ollamaModels.length} model{ollamaModels.length !== 1 ? 's' : ''} available
                    </div>
                  )}

                  {ollamaError && (
                    <div className="mb-4 flex items-center gap-2 text-sm text-destructive">
                      <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                      </svg>
                      {ollamaError}
                    </div>
                  )}

                  <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-muted/30 px-3 py-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <p className="text-sm font-medium text-foreground">Context limits</p>
                        <InfoTip text="This sets the token limit OpenDeskmate uses for Ollama context counting and preflight checks. Set it to the real context size your local model/Ollama setup supports." />
                      </div>
                      <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                        Test Ollama first so local models appear here, then raise or lower the token limit per model.
                      </p>
                    </div>
                    <ButtonTip text={ollamaConnected || modelProviders.some((entry) => entry.id === 'ollama') ? 'Edit context limits for local and cloud models.' : 'Test Ollama first so local models can be listed.'}>
                      <button
                        type="button"
                        onClick={openModelLimits}
                        disabled={!ollamaConnected && !modelProviders.some((entry) => entry.id === 'ollama')}
                        className="rounded-md border border-border bg-background px-3 py-2 text-xs font-medium text-primary hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        Edit context limits
                      </button>
                    </ButtonTip>
                  </div>

                  {ollamaConnected && ollamaModels.length > 0 && (
                    <div className="mb-4">
                    <label className="mb-2 block text-sm font-medium text-foreground">
                      Select Model
                      <InfoTip text="Choose which local Ollama model to use for new tasks." />
                    </label>
                      <select
                        value={selectedOllamaModel}
                        onChange={(e) => setSelectedOllamaModel(e.target.value)}
                        className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                      >
                        {ollamaModels.map((model) => (
                          <option key={model.id} value={model.id}>
                            {settingsModelLabel(model)} ({formatBytes(model.size)})
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {ollamaConnected && ollamaModels.length > 0 && (
                    <div className="mb-4 rounded-lg border border-border bg-muted/30 p-3">
                      <div className="mb-3">
                        <div className="flex items-center gap-2">
                          <p className="text-sm font-semibold text-foreground">Local model capabilities</p>
                          <InfoTip text="Higher levels give Ollama more tools, but also add more prompt and tool context. Smaller local models usually work best with tools off or internet lookup only." />
                        </div>
                        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                          Start with Chat only for small local models. Move up one level only when the model needs that capability and can still answer reliably. Full MCP stack is intended for larger tool-capable local models with enough context to handle the full desktop prompt and external tools.
                        </p>
                      </div>
                      <div className="grid gap-2">
                        {OLLAMA_TOOL_MODE_OPTIONS.map((option) => {
                          const selected = ollamaToolMode === option.value;
                          return (
                            <label
                              key={option.value}
                              className={`flex cursor-pointer gap-3 rounded-md border p-3 transition-colors ${
                                selected
                                  ? 'border-primary/70 bg-primary/10 text-foreground'
                                  : 'border-border bg-background/70 text-muted-foreground hover:border-primary/40 hover:bg-muted/40'
                              }`}
                            >
                              <input
                                type="radio"
                                name="ollama-tool-mode"
                                value={option.value}
                                checked={selected}
                                onChange={() => void handleOllamaToolModeChange(option.value)}
                                className="mt-1 h-4 w-4 accent-primary"
                              />
                              <span className="min-w-0 flex-1">
                                <span className="flex flex-wrap items-center gap-2">
                                  <span className="text-sm font-semibold text-foreground">{option.label}</span>
                                  <span className="rounded-full border border-border bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                                    {option.context}
                                  </span>
                                </span>
                                <span className="mt-1 block text-xs leading-relaxed">{option.description}</span>
                                <span className="mt-1 block text-[11px] leading-relaxed text-muted-foreground">{option.useWhen}</span>
                              </span>
                            </label>
                          );
                        })}
                      </div>
                      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-background/70 px-3 py-2">
                        <p className="text-xs text-muted-foreground">
                          Larger local models can use larger context windows when their Ollama build supports it.
                        </p>
                        <button
                          type="button"
                          onClick={openModelLimits}
                          className="text-xs font-medium text-primary hover:underline"
                        >
                          Edit context limits
                        </button>
                      </div>
                    </div>
                  )}

                  {ollamaConnected && selectedOllamaModel && (
                    <ButtonTip text="Save and set this local model as the default.">
                      <button
                        onClick={handleSaveOllama}
                        disabled={savingOllama}
                        className="w-full rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
                      >
                        {savingOllama ? 'Saving...' : 'Use This Model'}
                      </button>
                    </ButtonTip>
                  )}

                  {!ollamaConnected && !ollamaError && (
                    <p className="text-sm text-muted-foreground">
                      Make sure{' '}
                      <a
                        href="https://ollama.ai"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-primary hover:underline"
                      >
                        Ollama
                      </a>{' '}
                      is installed and running, then click Test to connect.
                    </p>
                  )}

                  {selectedModel?.provider === 'ollama' && (
                    <div className="mt-4 rounded-lg bg-muted p-3">
                      <p className="text-sm text-foreground">
                        <span className="font-medium">Currently using:</span>{' '}
                        {selectedModel.model.replace('ollama/', '')}
                      </p>
                    </div>
                  )}
                </>
              )}
            </div>

          {modelLimitsOpen && (
          <Dialog open={modelLimitsOpen} onOpenChange={setModelLimitsOpen}>
            <DialogContent className="w-[92vw] max-w-3xl max-h-[80vh] overflow-hidden flex flex-col">
              <DialogHeader className="gap-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <DialogTitle>Model context limits</DialogTitle>
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium ${
                        modelLimitsHasUnsavedChanges
                          ? 'bg-warning/10 text-warning'
                          : 'bg-success/10 text-success'
                      }`}
                    >
                      {modelLimitsHasUnsavedChanges ? 'Unsaved changes' : 'Saved'}
                    </span>
                    <ButtonTip text="Restore only the Model context limits section to its saved values.">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={revertModelLimitChanges}
                        disabled={modelLimitsHasPendingSave || !modelLimitsHasUnsavedChanges}
                      >
                        Revert changes
                      </Button>
                    </ButtonTip>
                  </div>
                </div>
              </DialogHeader>

              <div className="flex-1 overflow-auto space-y-4">
                <p className="text-sm text-muted-foreground">
                  These limits drive the context window indicator and trimming logic. Defaults are conservative; you can raise them if you know a model supports more.
                </p>

                {modelLimitsLoading ? (
                  <div className="flex items-center gap-2 text-sm text-muted-foreground">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Loading model limits...
                  </div>
                ) : (
                  <div className="space-y-4">
                    {modelProviders.map((provider) => (
                      <div key={provider.id} className="rounded-lg border border-border bg-card p-4">
                        <div className="font-medium text-foreground">Provider: {provider.name}</div>
                        <div className="mt-3 space-y-3">
                          {provider.models.map((model) => {
                            const defaultLimit = model.contextWindow ?? 128000;
                            const effective = modelLimitOverrides[model.fullId]?.contextWindowTokens ?? defaultLimit;
                            const override = modelLimitOverrides[model.fullId]?.contextWindowTokens;
                            const saving = Boolean(modelLimitsSaving[model.fullId]);
                            return (
                              <ModelContextLimitRow
                                key={model.fullId}
                                fullId={model.fullId}
                                displayName={settingsModelLabel(model)}
                                defaultLimit={defaultLimit}
                                effective={effective}
                                overridden={typeof override === 'number'}
                                saving={saving}
                                initialValue={modelLimitsEdits[model.fullId] ?? ''}
                                registerInput={registerModelLimitInput}
                                onCommitDraft={commitModelLimitDraft}
                                onSave={(fullId, value) => void saveModelLimit(fullId, value)}
                                onReset={(fullId) => void resetModelLimit(fullId)}
                              />
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {modelLimitsError && (
                  <div className="text-xs text-destructive">{modelLimitsError}</div>
                )}
                {modelLimitsStatus && !modelLimitsError && (
                  <div className="text-xs text-success">{modelLimitsStatus}</div>
                )}
              </div>

              <div className="mt-4 flex items-center justify-end gap-2">
                <Button variant="outline" onClick={() => setModelLimitsOpen(false)}>
                  Close
                </Button>
              </div>
            </DialogContent>
          </Dialog>
          )}

          {activeTab === 'cloud' && (
            <div className="mt-5 space-y-3">
              <div className="flex flex-wrap items-center gap-3">
                <h3 className="font-semibold">Provider connections</h3>
                <span className="text-xs font-medium text-emerald-600 dark:text-emerald-300">{connectedCount} connected</span>
                <button type="button" onClick={() => { if (editingCustomProviderId) resetCustomProviderForm(); openCustomPanel(); }}
                  className="ml-auto flex items-center gap-1 rounded-md bg-emerald-300 px-3 py-2 text-sm font-semibold text-slate-950 hover:bg-emerald-200">
                  <Plus className="h-4 w-4" /> Add provider
                </button>
              </div>
              <div className="overflow-x-auto rounded-xl border border-border bg-background/40">
                <div className="min-w-[530px]">
                  <ProviderHeader />
                  <SubscriptionAccounts providers={modelProviders} selected={selectedModel?.model}
                    onChange={(providers, selection) => {
                      setModelProviders(providers);
                      if (selection) {
                        setSelectedModel(selection);
                        emitSelectedModelChanged(selection);
                        onApiKeySaved?.();
                      }
                    }} />
                  {connectionRows.map(entry => (
                    <ProviderConnection key={entry.id} id={entry.id} name={getApiKeyProviderLabel(entry.id, entry.name)}
                      kind={entry.requiresApiKey ? 'API key' : 'Custom'}
                      connected={!entry.requiresApiKey || hasSavedKey(entry.id)}
                      expanded={entry.requiresApiKey && keyEditorOpen && provider === entry.id}
                      disabled={isSaving}
                      onToggle={() => {
                        if (!entry.requiresApiKey) {
                          handleEditCustomProvider(entry);
                          openCustomPanel();
                          return;
                        }
                        analytics.trackSelectProvider(getApiKeyProviderLabel(entry.id, entry.name));
                        setKeyEditorOpen(!keyEditorOpen || provider !== entry.id);
                        setProvider(entry.id);
                        setKeyToDelete(null);
                        setError(null);
                        setStatusMessage(null);
                      }}>
                      {provider === entry.id && keyEditorOpen && (
                        <>
                          {renderSavedKeys(savedKeys.filter(key => key.provider === entry.id))}
                          <div className="mb-5">
                            <label className="mb-2.5 block text-sm font-medium text-foreground">
                              {getProviderDisplayName(provider)} API Key
                              <InfoTip text="Paste the API key for this provider. Subscription sign-in is separate." />
                            </label>
                            <input
                              data-testid="settings-api-key-input"
                              type="password"
                              key={`api-key-${provider}`}
                              ref={apiKeyInputRef}
                              aria-label={getProviderDisplayName(provider) + ' API Key'}
                              autoComplete="off"
                              placeholder={KNOWN_API_KEY_FORMATS[provider]?.placeholder || 'Paste API key'}
                              className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                            />
                          </div>

                          {error && <p className="mb-4 text-sm text-destructive">{error}</p>}
                          {statusMessage && (
                            <p className="mb-4 text-sm text-success">{statusMessage}</p>
                          )}

                          <ButtonTip text="Save this API key locally.">
                            <button
                              className="w-full rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
                              data-testid="settings-add-api-key-button"
                              onClick={handleSaveApiKey}
                              disabled={isSaving || apiKeyProviders.length === 0}
                            >
                              {isSaving ? 'Saving...' : 'Save API Key'}
                            </button>
                          </ButtonTip>

                        </>
                      )}
                    </ProviderConnection>
                  ))}
                  <div className="flex items-center gap-2 border-t border-border px-4 py-3 text-xs text-muted-foreground">
                    <Lock className="h-3.5 w-3.5" /> API keys are stored securely on this device.
                  </div>
                </div>
              </div>
              {loadingKeys ? (
                <div className="h-10 animate-pulse rounded-lg bg-muted" />
              ) : renderSavedKeys(savedKeys.filter(key => !apiKeyProviders.some(entry => entry.id === key.provider)))}
              <details className="rounded-lg border border-border">
                <summary className="cursor-pointer p-3 text-sm font-medium">Additional built-in provider models</summary>
              <div className="space-y-3 p-4 pt-0">
                <div>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Add models to existing built-in providers such as Google, OpenAI, Anthropic, or xAI. These models keep the provider id, API key, native routing, and pricing behavior of the selected provider.
                  </p>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="grid gap-1">
                    <label className="text-xs text-muted-foreground">
                      Built-in provider
                      <InfoTip text="Choose the existing provider this model belongs to. For a new Google Gemini model, choose Google AI so it still uses the native Google API path." />
                    </label>
                    <select
                      value={builtinModelProviderId}
                      onChange={(event) => setBuiltinModelProviderId(event.target.value)}
                      disabled={Boolean(editingBuiltinModelKey) || builtinModelSaving}
                      className="rounded-md border border-input bg-background px-3 py-2 text-sm disabled:opacity-70"
                    >
                      {builtinExtendableProviders.map((entry) => (
                        <option key={entry.id} value={entry.id}>{entry.name}</option>
                      ))}
                    </select>
                  </div>
                  <div className="grid gap-1">
                    <label className="text-xs text-muted-foreground">
                      Model id
                      <InfoTip text="Use the provider's exact model id, for example gemini-2.5-pro or gemini-3-pro-preview. The app creates the full id as provider/model-id." />
                    </label>
                    <input
                      type="text"
                      value={builtinModelId}
                      onChange={(event) => setBuiltinModelId(event.target.value)}
                      disabled={Boolean(editingBuiltinModelKey) || builtinModelSaving}
                      placeholder="gemini-2.5-pro"
                      className="rounded-md border border-input bg-background px-3 py-2 text-sm disabled:opacity-70"
                    />
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="grid gap-1">
                    <label className="text-xs text-muted-foreground">
                      Display name
                      <InfoTip text="Friendly label shown in the model dropdown." />
                    </label>
                    <input
                      type="text"
                      value={builtinModelName}
                      onChange={(event) => setBuiltinModelName(event.target.value)}
                      placeholder="Gemini 2.5 Pro"
                      className="rounded-md border border-input bg-background px-3 py-2 text-sm"
                    />
                  </div>
                  <label className="flex items-center gap-2 text-xs text-foreground sm:pt-6">
                    <input
                      type="checkbox"
                      checked={builtinModelSupportsVision}
                      onChange={(event) => setBuiltinModelSupportsVision(event.target.checked)}
                      disabled={builtinModelSaving}
                    />
                    Supports image input
                    <InfoTip text="Enable only if this model can receive images/multimodal input." />
                  </label>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="grid gap-1">
                    <label className="text-xs text-muted-foreground">
                      Context window tokens
                      <InfoTip text="Used by Open Deskmate's context estimate and prompt-size checks. Use a conservative value if unsure." />
                    </label>
                    <input
                      type="number"
                      min={1}
                      value={builtinModelContextWindow}
                      onChange={(event) => setBuiltinModelContextWindow(event.target.value)}
                      className="rounded-md border border-input bg-background px-3 py-2 text-sm"
                    />
                  </div>
                  <div className="grid gap-1">
                    <label className="text-xs text-muted-foreground">
                      Max output tokens
                      <InfoTip text="Upper output limit used for the model entry. This does not guarantee the provider will allow that much output." />
                    </label>
                    <input
                      type="number"
                      min={1}
                      value={builtinModelMaxOutputTokens}
                      onChange={(event) => setBuiltinModelMaxOutputTokens(event.target.value)}
                      className="rounded-md border border-input bg-background px-3 py-2 text-sm"
                    />
                  </div>
                </div>

                {builtinModelError && (
                  <p className="text-xs text-destructive">{builtinModelError}</p>
                )}
                {builtinModelStatus && (
                  <p className="text-xs text-success">{builtinModelStatus}</p>
                )}

                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    size="sm"
                    onClick={() => void handleSaveBuiltinProviderModel()}
                    disabled={builtinModelSaving || builtinExtendableProviders.length === 0}
                  >
                    {builtinModelSaving ? 'Saving...' : editingBuiltinModelKey ? 'Update model' : 'Add model'}
                  </Button>
                  {editingBuiltinModelKey && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={resetBuiltinModelForm}
                      disabled={builtinModelSaving}
                    >
                      Cancel edit
                    </Button>
                  )}
                </div>

                <div className="space-y-2">
                  {Object.values(builtinProviderModelOverrides).flat().length === 0 ? (
                    <p className="text-xs text-muted-foreground">No additional built-in provider models configured.</p>
                  ) : (
                    Object.entries(builtinProviderModelOverrides).map(([providerId, models]) => (
                      models.length === 0 ? null : (
                        <div key={providerId} className="rounded-lg border border-border/60 bg-card p-3">
                          <div className="mb-2 text-sm font-medium text-foreground">{getProviderDisplayName(providerId)}</div>
                          <div className="space-y-2">
                            {models.map((model) => {
                              const modelKey = `${providerId}:${model.id}`;
                              return (
                                <div key={modelKey} className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-muted/30 px-2.5 py-2">
                                  <div className="min-w-0">
                                    <div className="truncate text-xs font-medium text-foreground">{model.displayName || model.id}</div>
                                    <div className="text-[11px] text-muted-foreground">
                                      <code className="rounded bg-muted px-1 py-0.5">{model.fullId}</code>
                                      {' '}• context {model.contextWindow || 'default'}
                                      {' '}• max output {model.maxOutputTokens || 'default'}
                                      {' '}• {model.supportsVision ? 'vision' : 'text only'}
                                    </div>
                                  </div>
                                  <div className="flex items-center gap-2">
                                    <Button size="sm" variant="outline" onClick={() => handleEditBuiltinProviderModel(providerId, model)}>
                                      Edit
                                    </Button>
                                    <Button
                                      size="sm"
                                      variant="destructive"
                                      disabled={deletingBuiltinModelKey === modelKey}
                                      onClick={() => void handleDeleteBuiltinProviderModel(providerId, model.id)}
                                    >
                                      {deletingBuiltinModelKey === modelKey ? 'Removing...' : 'Remove'}
                                    </Button>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )
                    ))
                  )}
                </div>
              </div>

              </details>
              <details ref={customPanel} className="rounded-lg border border-border">
                <summary className="cursor-pointer p-3 text-sm font-medium">Custom providers</summary>
                <div className="space-y-3 p-4 pt-0">
                <div>
                  <h3 className="sr-only">Custom providers</h3>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Add OpenAI-compatible providers and models. Model format: one per line as
                    <code className="mx-1 rounded bg-muted px-1 py-0.5">id|display name|context window|max output|vision(true/false)</code>
                  </p>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="grid gap-1">
                    <label className="text-xs text-muted-foreground">
                      Provider id
                      <InfoTip text="Unique provider key (lowercase letters, numbers, hyphen/underscore). Used internally and in model IDs, for example: deepseek." />
                    </label>
                    <input
                      type="text"
                      key={`custom-provider-id-${editingCustomProviderId ?? 'new'}`}
                      ref={customProviderIdInputRef}
                      defaultValue={customProviderId}
                      onBlur={(e) => setCustomProviderId(e.target.value)}
                      placeholder="deepseek"
                      disabled={Boolean(editingCustomProviderId)}
                      className="rounded-md border border-input bg-background px-3 py-2 text-sm disabled:opacity-70"
                    />
                  </div>
                  <div className="grid gap-1">
                    <label className="text-xs text-muted-foreground">
                      Display name
                      <InfoTip text="Friendly provider name shown in the UI, for example: DeepSeek." />
                    </label>
                    <input
                      type="text"
                      key={`custom-provider-name-${editingCustomProviderId ?? 'new'}`}
                      ref={customProviderNameInputRef}
                      defaultValue={customProviderName}
                      onBlur={(e) => setCustomProviderName(e.target.value)}
                      placeholder="DeepSeek"
                      className="rounded-md border border-input bg-background px-3 py-2 text-sm"
                    />
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
                  <div className="grid gap-1">
                    <label className="text-xs text-muted-foreground">
                      Base URL
                      <InfoTip text="OpenAI-compatible API base endpoint for this provider, usually ending in /v1 (for example: https://api.example.com/v1)." />
                    </label>
                    <input
                      type="text"
                      key={`custom-provider-base-url-${editingCustomProviderId ?? 'new'}`}
                      ref={customProviderBaseUrlInputRef}
                      defaultValue={customProviderBaseUrl}
                      onBlur={(e) => setCustomProviderBaseUrl(e.target.value)}
                      placeholder="https://api.example.com/v1"
                      className="rounded-md border border-input bg-background px-3 py-2 text-sm"
                    />
                    <p className="text-[11px] text-muted-foreground">
                      Use the OpenAI-compatible base endpoint (usually ending in <code>/v1</code>).
                    </p>
                    {customProviderBaseUrl.trim().match(/\/v\/?$/i) && (
                      <p className="text-[11px] text-amber-600">
                        This URL ends in <code>/v</code>. Most providers expect <code>/v1</code>.
                      </p>
                    )}
                  </div>
                  <label className="flex items-center gap-2 text-xs text-foreground pb-2">
                    <input
                      type="checkbox"
                      checked={customProviderRequiresApiKey}
                      onChange={(e) => setCustomProviderRequiresApiKey(e.target.checked)}
                    />
                    Requires API key
                    <InfoTip text="Enable for providers that require bearer/API-key auth. Disable only for local/open endpoints that do not require a key." />
                  </label>
                </div>

                <div className="grid gap-1">
                  <label className="text-xs text-muted-foreground">
                    Models
                    <InfoTip text="One model per line using: id|display name|context window|max output|vision(true/false). These are the models users can select for this provider." />
                  </label>
                  <p className="text-[11px] text-muted-foreground">
                    {CUSTOM_PROVIDER_MODELS_FORMAT_HELPER}
                  </p>
                  <textarea
                    key={`custom-provider-models-${editingCustomProviderId ?? 'new'}`}
                    ref={customProviderModelsTextRef}
                    defaultValue={customProviderModelsText}
                    onBlur={(e) => setCustomProviderModelsText(e.target.value)}
                    rows={5}
                    placeholder={'chat-model|Chat Model|128000|4096|true\nreasoner|Reasoner|64000|4096|false'}
                    className="rounded-md border border-input bg-background px-3 py-2 text-sm font-mono"
                  />
                  {hasCustomProviderModelInput && customProviderModelValidation.issues.length === 0 && (
                    <p className="text-[11px] text-success">
                      {customProviderModelValidation.models.length} model line
                      {customProviderModelValidation.models.length === 1 ? '' : 's'} valid.
                    </p>
                  )}
                  {hasCustomProviderModelInput && customProviderModelValidation.issues.length > 0 && (
                    <div className="rounded-md border border-destructive/25 bg-destructive/5 px-2.5 py-2">
                      <p className="text-[11px] font-medium text-destructive">Model validation issues:</p>
                      <div className="mt-1 space-y-1">
                        {customProviderModelValidation.issues.slice(0, 6).map((issue) => (
                          <p key={`${issue.line}-${issue.message}`} className="text-[11px] text-destructive">
                            {issue.message}
                          </p>
                        ))}
                        {customProviderModelValidation.issues.length > 6 && (
                          <p className="text-[11px] text-destructive">
                            +{customProviderModelValidation.issues.length - 6} more issue(s)
                          </p>
                        )}
                      </div>
                    </div>
                  )}
                  {customProviderVisionRows.length > 0 && (
                    <div className="rounded-md border border-border/60 bg-muted/20 px-2.5 py-2">
                      <p className="text-[11px] font-medium text-foreground">
                        Vision toggles
                        <InfoTip text="Marks whether each model supports image input (vision/multimodal). Enable only for models that can process images; leave off for text-only models." />
                      </p>
                      <div className="mt-1 space-y-1">
                        {customProviderVisionRows.map((row) => (
                          <label
                            key={`vision-toggle-${row.lineIndex}`}
                            className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground"
                          >
                            <span className="truncate">
                              Line {row.lineNumber}: {row.modelLabel}
                            </span>
                            <span className="inline-flex items-center gap-1.5 shrink-0">
                              <input
                                type="checkbox"
                                checked={row.supportsVision}
                                onChange={(e) =>
                                  toggleCustomProviderModelVision(row.lineIndex, e.target.checked)
                                }
                              />
                              <span className="font-mono text-foreground">
                                {row.supportsVision ? 'true' : 'false'}
                              </span>
                            </span>
                          </label>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                {customProviderError && (
                  <p className="text-xs text-destructive">{customProviderError}</p>
                )}
                {customProviderStatus && (
                  <p className="text-xs text-success">{customProviderStatus}</p>
                )}

                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    size="sm"
                    onClick={() => void handleSaveCustomProvider()}
                    disabled={customProviderSaving}
                  >
                    {customProviderSaving ? 'Saving...' : editingCustomProviderId ? 'Update provider' : 'Save provider'}
                  </Button>
                  {editingCustomProviderId && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={resetCustomProviderForm}
                      disabled={customProviderSaving}
                    >
                      Cancel edit
                    </Button>
                  )}
                </div>

                <div className="space-y-2">
                  {customModelProviders.length === 0 ? (
                    <p className="text-xs text-muted-foreground">No custom providers configured.</p>
                  ) : (
                    customModelProviders.map((entry) => (
                      <div
                        key={entry.id}
                        className="rounded-lg border border-border/60 bg-card p-3"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div>
                            <div className="text-sm font-medium text-foreground">{entry.name}</div>
                            <div className="text-xs text-muted-foreground">
                              <code className="rounded bg-muted px-1 py-0.5">{entry.id}</code>
                              {' '}• {entry.baseUrl || 'No base URL'}
                              {' '}• {entry.requiresApiKey ? 'API key required' : 'No API key required'}
                            </div>
                          </div>
                          <div className="flex items-center gap-2">
                            <Button size="sm" variant="outline" onClick={() => handleEditCustomProvider(entry)}>
                              Edit
                            </Button>
                            <Button
                              size="sm"
                              variant="destructive"
                              disabled={deletingCustomProviderId === entry.id}
                              onClick={() => void handleDeleteCustomProvider(entry.id)}
                            >
                              {deletingCustomProviderId === entry.id ? 'Removing...' : 'Remove'}
                            </Button>
                          </div>
                        </div>
                        <div className="mt-2 flex flex-wrap gap-1">
                          {entry.models.map((model) => (
                            <span
                              key={model.fullId}
                              className="rounded bg-muted px-2 py-1 text-[11px] text-muted-foreground"
                            >
                              {settingsModelLabel(model)}
                            </span>
                          ))}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
              </details>
            </div>
          )}
            </>
            )} />
          </section>

          <section>
            <h2 className="mb-4 text-base font-medium text-foreground">
              API usage estimate
              <InfoTip text="Estimate usage costs using provider defaults or model-specific prices. These estimates are independent of provider billing." />
            </h2>
            <SettingsPanel render={() => (
              <>
                {usagePricing && !usagePricingLoading ? (
                  <UsageEstimateSettingsPanel
                    agents={agents}
                    activeAgentId={activeAgentId}
                    providers={usageProviders}
                    models={usageModelsUsed}
                    pricing={usagePricing}
                    saving={usagePricingSaving}
                    dirty={pricingDirty}
                    savedAt={pricingSavedAt}
                    update={updateUsagePricing}
                    save={handleSaveUsagePricing}
                    autofill={openAutoFillPicker}
                  />
                ) : !usagePricingError && <p role="status">Loading usage settings…</p>}
                {usagePricingError && <p role="alert" className="mt-2 text-sm text-destructive">{usagePricingError}</p>}
              </>
            )} />
          {usageAutofillOpen && (
          <Dialog open={usageAutofillOpen} onOpenChange={setUsageAutofillOpen}>
            <DialogContent className="w-[92vw] max-w-lg">
              <DialogHeader>
                <DialogTitle>Auto-fill pricing with AI</DialogTitle>
              </DialogHeader>
              <div className="space-y-3">
                {usageAutofillStep === 'pick' ? (
                  <>
                    <p className="text-sm text-muted-foreground">
                      Choose which provider/models to fetch pricing for. We only use publicly available pricing and never apply changes automatically.
                    </p>

                    <div className="max-h-64 overflow-auto rounded-lg border border-border bg-background p-3 space-y-3">
                      {usageProviders.map((p) => {
                        const models = usageModelsUsed?.[p.id] ?? [];
                        const defaultKey = `${p.id}:default`;
                        const defaultChecked = usageAutofillTargets.has(defaultKey);
                        return (
                          <div key={p.id} className="space-y-2">
                            <div className="flex items-center justify-between">
                              <div className="text-sm font-medium text-foreground">{p.name}</div>
                              <label className="flex items-center gap-2 text-xs text-muted-foreground">
                                <input
                                  type="checkbox"
                                  checked={defaultChecked}
                                  onChange={(e) => {
                                    setUsageAutofillTargets((prev) => {
                                      const next = new Set(prev);
                                      if (e.target.checked) next.add(defaultKey);
                                      else next.delete(defaultKey);
                                      return next;
                                    });
                                  }}
                                />
                                Provider default
                              </label>
                            </div>
                            {models.length > 0 ? (
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                {models.map((m) => {
                                  const k = `${p.id}:${m}`;
                                  const checked = usageAutofillTargets.has(k);
                                  return (
                                    <label key={k} className="flex items-center gap-2 text-xs text-muted-foreground">
                                      <input
                                        type="checkbox"
                                        checked={checked}
                                        onChange={(e) => {
                                          setUsageAutofillTargets((prev) => {
                                            const next = new Set(prev);
                                            if (e.target.checked) next.add(k);
                                            else next.delete(k);
                                            return next;
                                          });
                                        }}
                                      />
                                      <span className="break-words">{m}</span>
                                    </label>
                                  );
                                })}
                              </div>
                            ) : (
                              <div className="text-xs text-muted-foreground">No models used yet.</div>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    <div className="flex justify-end gap-2 pt-2">
                      <Button variant="outline" onClick={() => setUsageAutofillOpen(false)}>
                        Cancel
                      </Button>
                      <Button onClick={handleAutoFillUsagePricing} disabled={usageAutofillLoading || usageAutofillTargets.size === 0}>
                        {usageAutofillLoading ? 'Fetching…' : 'Fetch pricing'}
                      </Button>
                    </div>
                  </>
                ) : (
                  <>
                    <p className="text-sm text-muted-foreground">
                      {usageAutofillResult?.message ?? 'No suggestions available.'}
                    </p>
                    <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-muted/40 p-3">
                      <div className="text-sm text-foreground">Overwrite existing values</div>
                      <button
                        onClick={() => setUsageAutofillOverwrite((v) => !v)}
                        className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors duration-200 ease-accomplish ${
                          usageAutofillOverwrite ? 'bg-primary' : 'bg-muted'
                        }`}
                      >
                        <span
                          className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-sm transition-transform duration-200 ease-accomplish ${
                            usageAutofillOverwrite ? 'translate-x-6' : 'translate-x-1'
                          }`}
                        />
                      </button>
                    </div>
                    <div className="max-h-60 overflow-auto rounded-lg border border-border bg-background p-3 text-xs space-y-2">
                      {(usageAutofillResult?.providers ?? []).length === 0 ? (
                        <div className="text-muted-foreground">No suggestions.</div>
                      ) : (
                        (usageAutofillResult?.providers ?? []).map((row) => {
                          const metaKey = `${row.provider}:${row.model ?? 'default'}`;
                          const meta = usageAutofillResult?.meta?.[metaKey];
                          return (
                            <div key={metaKey} className="rounded-md border border-border p-2">
                              <div className="font-medium text-foreground">
                                {row.provider} {row.model ? `• ${row.model}` : '• provider default'}
                              </div>
                              <div className="text-muted-foreground">
                                input hit/1M: {row.inputHitCostPer1m ?? '—'} • input miss/1M: {row.inputMissCostPer1m ?? row.inputCostPer1m ?? '—'} • output/1M: {row.outputCostPer1m ?? '—'} • confidence: {meta?.confidence ?? 'low'}
                              </div>
                              {meta?.note && <div className="text-muted-foreground mt-1">{meta.note}</div>}
                              {meta?.sourceUrl && <div className="text-muted-foreground mt-1">source: {meta.sourceUrl}</div>}
                            </div>
                          );
                        })
                      )}
                    </div>
                    <div className="flex justify-between gap-2 pt-2">
                      <Button variant="outline" onClick={() => setUsageAutofillStep('pick')}>
                        Back
                      </Button>
                      <div className="flex gap-2">
                        <Button variant="outline" onClick={() => setUsageAutofillOpen(false)}>
                          Cancel
                        </Button>
                        <Button onClick={applyUsageAutofill} disabled={!usageAutofillResult}>
                          Apply suggestions
                        </Button>
                      </div>
                    </div>
                  </>
                )}
              </div>
            </DialogContent>
          </Dialog>
          )}
          </section>

          <section>
            <h2 className="mb-4 text-base font-medium text-foreground">
              Saved Prompts & Recipes
              <InfoTip text="Manage reusable saved prompts, bundled recipes, and the categories shown in prompt pickers." />
            </h2>
            <SettingsPanel render={() => (
              <PromptLibrarySettingsPanel />
            )} />
          </section>


          <section>
            <h2 className="mb-4 text-base font-medium text-foreground">Skills</h2>
            <SettingsPanel render={() => (
            <>
              <SkillsPanel
                skills={userSkillsDepsReport?.skills ?? userSkillsReport?.skills ?? []}
                agents={agents}
                activeAgentId={activeAgentId}
                directory={userSkillsReport?.managedSkillsDir}
                loading={loadingUserSkills || loadingUserSkillsDeps}
                error={userSkillsDepsError || userSkillsError}
                missingCount={skillsStatus.filter(s => !s.installed).length}
                installing={installingUserSkillDep}
                rollingBack={rollingBackUserSkill}
                visibility={getSkillVisibilityLabel}
                access={getSkillAccessLabel}
                learning={getSkillLearningMetadata}
                onRefresh={() => void Promise.all([refreshUserSkills(), refreshUserSkillsDeps(), refreshSkills()])}
                onAssistant={() => openSkillAssistantDialog({ mode: 'general' })}
                onEdit={openEditUserSkill}
                onShare={openShareUserSkill}
                onConfigure={skill => void openConfigureUserSkill('eligible' in skill ? skill : toConfigurableUserSkill(skill))}
                onRollback={handleRollbackUserSkillToLatest}
                onInstall={handleInstallUserSkillDep}
                onDelete={skill => setDeleteConfirmUserSkill({ skillId: skill.id, name: skill.name, source: skill.source })}
                help={
                    <Popover>
                      <PopoverTrigger asChild>
                        <button
                          type="button"
                          className="inline-flex h-4 w-4 items-center justify-center rounded-full border border-border text-[10px] font-semibold text-muted-foreground hover:text-foreground"
                          aria-label="About user skills"
                        >
                          i
                        </button>
                      </PopoverTrigger>
                      <PopoverContent className="max-w-sm text-xs leading-relaxed text-foreground" align="start">
                        <div className="font-medium">What these buttons do</div>
                        <div className="mt-2 space-y-2 text-muted-foreground">
                          <div>
                            <span className="font-medium text-foreground">Configure</span>: edit per-skill JSON config (stored by skillKey). Use this for API keys, toggles, or any skill-specific settings referenced by the playbook.
                          </div>
                          <div>
                            <span className="font-medium text-foreground">Edit</span>: opens <code className="rounded bg-muted px-1 py-0.5">SKILL.md</code> so you can change the playbook text and metadata. Saving writes it back to disk.
                          </div>
                          <div>
                            <span className="font-medium text-foreground">Install</span> / <span className="font-medium text-foreground">Run installer</span>: runs an install action declared in the playbook metadata (<code className="rounded bg-muted px-1 py-0.5">metadata.opendeskmate.install</code>) to set up missing dependencies (older playbooks are still supported).
                          </div>
                        </div>
                        <div className="mt-3 border-t border-border pt-3 text-muted-foreground">
                          <div className="font-medium text-foreground">Do I need to run installer?</div>
                          <div className="mt-1">
                            Only if the skill shows <span className="font-medium text-foreground">Setup needed</span> and offers installer buttons. If it’s <span className="font-medium text-foreground">Ready</span>, nothing to do.
                          </div>
                        </div>
                      </PopoverContent>
                    </Popover>
                }
                dependencies={
                <div className="rounded-lg border border-border bg-card p-5">
                  <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="font-medium text-foreground">Skill dependencies</div>
                      <p className="mt-1.5 text-sm text-muted-foreground leading-relaxed">
                        Install or repair the skills Open Deskmate uses for browser automation and permissions.
                      </p>
                    </div>
                    <ButtonTip text="Download and install all missing skills.">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={handleInstallAllSkills}
                        disabled={installingAll || loadingSkills}
                      >
                        {installingAll ? 'Installing...' : 'Install all'}
                      </Button>
                    </ButtonTip>
                  </div>

                  {loadingSkills ? (
                    <div className="flex items-center gap-2 text-sm text-muted-foreground">
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Checking skills...
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {skillsStatus.map((skill) => (
                        <div key={skill.id} className="flex items-center justify-between rounded-xl border border-border/60 p-4">
                          <div>
                            <div className="text-sm font-medium text-foreground">{skill.name}</div>
                            <p className="text-xs text-muted-foreground">
                              {skill.description || 'Skill dependency bundle.'}
                            </p>
                          </div>
                          <div className="flex items-center gap-2">
                            {skill.installed ? (
                              <span className="inline-flex items-center gap-1 text-xs text-success">
                                <CheckCircle2 className="h-4 w-4" />
                                Installed
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-xs text-warning">
                                <AlertCircle className="h-4 w-4" />
                                Needs install
                              </span>
                            )}
                            {skill.installable && !skill.installed && (
                              <ButtonTip text="Download and install this skill.">
                                <Button
                                  size="sm"
                                  variant="outline"
                                  disabled={installingSkill === skill.id || uninstallingSkill === skill.id}
                                  onClick={() => handleInstallSkill(skill.id)}
                                >
                                  {installingSkill === skill.id ? 'Installing...' : 'Install'}
                                </Button>
                              </ButtonTip>
                            )}
                            {skill.installable && skill.installed && (
                              <ButtonTip text="Remove this skill's dependencies (deletes node_modules).">
                                <Button
                                  size="sm"
                                  variant="outline"
                                  disabled={installingSkill === skill.id || uninstallingSkill === skill.id}
                                  onClick={() => setUninstallConfirmSkillId(skill.id)}
                                >
                                  {uninstallingSkill === skill.id ? 'Uninstalling...' : 'Uninstall'}
                                </Button>
                              </ButtonTip>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                  {skillsError && <p className="mt-3 text-xs text-destructive">{skillsError}</p>}
                </div>
                }
                history={
                <div className="rounded-lg border border-border bg-card p-5">
                  <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2 font-medium text-foreground">
                        <History className="h-4 w-4" />
                        Skill learning history
                      </div>
                      <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
                        Recent skill curator runs and rollback-ready skill versions.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => void refreshSkillCuratorHistory()}
                        disabled={loadingSkillCuratorHistory || runningSkillCurator}
                      >
                        {loadingSkillCuratorHistory ? 'Refreshing...' : 'Refresh'}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => void handleRunUserSkillCurator()}
                        disabled={runningSkillCurator}
                      >
                        {runningSkillCurator ? 'Running...' : 'Run curator'}
                      </Button>
                    </div>
                  </div>

                  <div className="grid gap-3 lg:grid-cols-2">
                    <div className="rounded-lg border border-border/60 bg-background/50 p-3">
                      <div className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                        Curator runs
                      </div>
                      {skillCuratorHistory.length === 0 ? (
                        <div className="rounded-md border border-dashed border-border/70 px-3 py-4 text-xs text-muted-foreground">
                          No skill curator runs recorded yet.
                        </div>
                      ) : (
                        <div className="max-h-64 space-y-2 overflow-y-auto pr-1">
                          {skillCuratorHistory.slice(0, 6).map((run) => {
                            const appliedCount = run.actions.filter((action) => action.applied).length;
                            return (
                              <div key={run.id} className="rounded-md border border-border/60 bg-card px-3 py-2 text-[11px]">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="font-medium text-foreground">{formatIsoDateTime(run.finishedAt || run.startedAt)}</span>
                                  <span className="rounded-full border border-border px-1.5 py-0.5 uppercase tracking-wide text-[10px] text-muted-foreground">
                                    {run.dryRun ? 'dry run' : 'applied'}
                                  </span>
                                  <span>{run.scanned} scanned</span>
                                  <span>{run.findings.length} findings</span>
                                  <span>{appliedCount} applied</span>
                                </div>
                                {run.actions[0] && (
                                  <div className="mt-1 line-clamp-2 text-muted-foreground">
                                    {run.actions[0].message}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    <div className="rounded-lg border border-border/60 bg-background/50 p-3">
                      <div className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                        Version rollback
                      </div>
                      {skillsWithRollbackVersions.length === 0 ? (
                        <div className="rounded-md border border-dashed border-border/70 px-3 py-4 text-xs text-muted-foreground">
                          No archived skill versions yet.
                        </div>
                      ) : (
                        <div className="max-h-64 space-y-2 overflow-y-auto pr-1">
                          {skillsWithRollbackVersions.map((skill) => {
                            const versions = skill.manifest?.versions || [];
                            const latest = versions[versions.length - 1];
                            const key = `${skill.source}:${skill.id}`;
                            return (
                              <div key={key} className="rounded-md border border-border/60 bg-card px-3 py-2 text-[11px]">
                                <div className="flex items-start justify-between gap-3">
                                  <div className="min-w-0">
                                    <div className="truncate font-medium text-foreground">{skill.name}</div>
                                    <div className="mt-1 flex flex-wrap items-center gap-2 text-muted-foreground">
                                      <span>Current v{skill.manifest?.version}</span>
                                      {latest && <span>Rollback to v{latest.version}</span>}
                                      {latest?.sourceTaskId && (
                                        <span>Task: <code className="rounded bg-muted px-1">{latest.sourceTaskId}</code></span>
                                      )}
                                      {latest?.confidence !== undefined && (
                                        <span>Confidence: {Math.round(latest.confidence * 100)}%</span>
                                      )}
                                    </div>
                                    {latest?.changeReason && (
                                      <div className="mt-1 line-clamp-2 text-muted-foreground">
                                        {latest.changeReason}
                                      </div>
                                    )}
                                  </div>
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    className="h-7 px-2 text-[11px]"
                                    disabled={rollingBackUserSkill === key || !skill.editable || Boolean(skill.visibilityOwnerAgentId && skill.visibilityOwnerAgentId !== activeAgentId)}
                                    onClick={() => void handleRollbackUserSkillToLatest(skill)}
                                  >
                                    <RotateCcw className="mr-1 h-3.5 w-3.5" />
                                    {rollingBackUserSkill === key ? 'Rolling back...' : 'Rollback'}
                                  </Button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>

                  {skillCuratorError && (
                    <p className="mt-3 text-xs text-destructive">{skillCuratorError}</p>
                  )}
                </div>
                }
              />
            {Boolean(uninstallConfirmSkillId) && (
            <Dialog open={!!uninstallConfirmSkillId} onOpenChange={(open) => { if (!open) setUninstallConfirmSkillId(null); }}>
              <DialogContent className="sm:max-w-[420px]">
                <DialogHeader>
                  <DialogTitle>Uninstall skill dependencies</DialogTitle>
                </DialogHeader>
                <div className="py-2">
                  <p className="text-sm text-muted-foreground">
                    This will delete <code className="rounded bg-muted px-1 py-0.5">node_modules</code> for
                    {' '}
                    <span className="font-medium text-foreground">
                      {skillsStatus.find((s) => s.id === uninstallConfirmSkillId)?.name || uninstallConfirmSkillId}
                    </span>
                    . You can reinstall later.
                  </p>
                </div>
                <DialogFooter>
                  <Button variant="outline" onClick={() => setUninstallConfirmSkillId(null)}>
                    Cancel
                  </Button>
                  <Button
                    variant="destructive"
                    onClick={async () => {
                      const skillId = uninstallConfirmSkillId;
                      setUninstallConfirmSkillId(null);
                      if (!skillId) return;
                      await handleUninstallSkill(skillId);
                    }}
                  >
                    Uninstall
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
            )}

            {Boolean(deleteConfirmUserSkill) && (
            <Dialog open={!!deleteConfirmUserSkill} onOpenChange={(open) => { if (!open) setDeleteConfirmUserSkill(null); }}>
              <DialogContent className="sm:max-w-[460px]">
                <DialogHeader>
                  <DialogTitle>Delete user skill</DialogTitle>
                </DialogHeader>
                <div className="py-2">
                  <p className="text-sm text-muted-foreground">
                    This will permanently delete the playbook folder for{' '}
                    <span className="font-medium text-foreground">
                      {deleteConfirmUserSkill?.name || deleteConfirmUserSkill?.skillId}
                    </span>
                    .
                  </p>
                  {deleteConfirmUserSkill?.source === 'workspace' && (
                    <p className="mt-2 text-xs text-warning">
                      Note: This skill is in your workspace <code className="rounded bg-muted px-1 py-0.5">skills/</code> folder.
                    </p>
                  )}
                </div>
                <DialogFooter>
                  <Button variant="outline" onClick={() => setDeleteConfirmUserSkill(null)} disabled={deletingUserSkill}>
                    Cancel
                  </Button>
                  <Button variant="destructive" onClick={() => void handleDeleteUserSkill()} disabled={deletingUserSkill}>
                    {deletingUserSkill ? 'Deleting...' : 'Delete'}
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
            )}
            </>
            )} />
          </section>

          <section>
            <h2 className="mb-4 text-base font-medium text-foreground">
              Plugins
              <InfoTip text="Plugins are versioned extension bundles with a plugin.json manifest. Enabled plugins can now contribute commands, hooks, tools, and help docs through the app-managed registration boundary." />
            </h2>
            <SettingsPanel render={() => (
            <div className="rounded-lg border border-border bg-card p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="font-medium text-foreground">Plugin registry</div>
                    <p className="mt-1.5 text-sm text-muted-foreground leading-relaxed">
                    Open Deskmate discovers bundled and managed plugins through a shared manifest registry. This section controls lifecycle state and shows what each plugin contributes through the app-managed boundary.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button size="sm" variant="outline" onClick={handleOpenManagedPluginsRoot}>
                    Open managed root
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => void handleInstallPlugin()} disabled={installingPlugin}>
                    {installingPlugin ? 'Installing…' : 'Install from folder'}
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => void refreshPlugins()} disabled={pluginsLoading}>
                    {pluginsLoading ? 'Refreshing…' : 'Refresh'}
                  </Button>
                </div>
              </div>

              <div className="grid gap-3 xl:grid-cols-2">
                <div className="rounded-lg border border-border/60 bg-background/40 p-3">
                  <div className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Bundled root</div>
                  <code className="mt-2 block break-all rounded bg-muted px-2 py-1 text-xs text-foreground">
                    {pluginRegistryState?.roots?.bundled || 'Unavailable'}
                  </code>
                </div>
                <div className="rounded-lg border border-border/60 bg-background/40 p-3">
                  <div className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Managed root</div>
                  <code className="mt-2 block break-all rounded bg-muted px-2 py-1 text-xs text-foreground">
                    {pluginRegistryState?.roots?.managed || 'Unavailable'}
                  </code>
                </div>
              </div>

              <div className="rounded-lg border border-border/60 bg-background/40 p-3 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Registration activity</div>
                    <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                      Startup and lifecycle registration diagnostics are persisted here so warnings and blocked states can be traced over time.
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => void handleClearPluginDiagnosticsHistory()}
                    disabled={pluginDiagnosticsHistory.length === 0}
                  >
                    Clear history
                  </Button>
                </div>
                {pluginDiagnosticsHistory.length === 0 ? (
                  <div className="rounded border border-dashed border-border px-3 py-2 text-[11px] text-muted-foreground">
                    No registration activity recorded yet.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {pluginDiagnosticsHistory.slice(0, 8).map((entry) => (
                      <div key={entry.id} className="rounded border border-border/50 px-3 py-2 text-[11px]">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-medium text-foreground">{entry.pluginId}</span>
                          <span className="rounded-full border border-border px-1.5 py-0.5 uppercase tracking-wide text-[10px] text-muted-foreground">
                            {entry.reason}
                          </span>
                          <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-medium ${
                            entry.registrationState === 'active'
                              ? 'bg-success/10 text-success'
                              : entry.registrationState === 'warning' || entry.registrationState === 'incompatible'
                                ? 'bg-amber-500/10 text-amber-700 dark:text-amber-400'
                                : entry.registrationState === 'invalid'
                                  ? 'bg-destructive/10 text-destructive'
                                  : 'bg-muted text-muted-foreground'
                          }`}>
                            {entry.registrationState}
                          </span>
                          <span className="text-muted-foreground">{formatIsoDateTime(entry.recordedAt)}</span>
                        </div>
                        {entry.blockedReasons.length > 0 && (
                          <div className="mt-1 text-destructive">
                            Blocked: {entry.blockedReasons.join(' • ')}
                          </div>
                        )}
                        {entry.warnings.length > 0 && (
                          <div className="mt-1 text-amber-700 dark:text-amber-400">
                            Warnings: {entry.warnings.join(' • ')}
                          </div>
                        )}
                        {entry.issues.length > 0 && (
                          <div className="mt-1 text-muted-foreground">
                            Issues: {entry.issues.map((issue) => `${issue.kind}${issue.entryLabel ? ` ${issue.entryLabel}` : ''}: ${issue.message}`).join(' • ')}
                          </div>
                        )}
                        {entry.blockedReasons.length === 0 && entry.warnings.length === 0 && entry.issues.length === 0 && (
                          <div className="mt-1 text-muted-foreground">
                            Ready: {entry.ready ? 'yes' : 'no'} • Compatible: {entry.compatible ? 'yes' : 'no'}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {pluginsLoading ? (
                <div className="flex items-center gap-2 text-sm text-muted-foreground">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Loading plugins...
                </div>
              ) : (
                <div className="space-y-3">
                  {(pluginRegistryState?.plugins || []).length === 0 ? (
                    <div className="rounded-lg border border-dashed border-border p-4 text-sm text-muted-foreground">
                      No plugins discovered yet. Add plugin folders under the managed root with a <code className="rounded bg-muted px-1 py-0.5">plugin.json</code> manifest.
                    </div>
                  ) : (
                    (pluginRegistryState?.plugins || []).map((plugin) => {
                      const diagnostics = pluginDiagnostics.find((entry) => entry.pluginId === plugin.id);
                      const capabilities = plugin.manifest?.capabilities;
                      const contributions = plugin.manifest?.contributes;
                      const metadata = plugin.manifest?.metadata;
                      const minimumAppVersion = metadata?.minimumAppVersion;
                      const minimumAppVersionMismatch = Boolean(
                        minimumAppVersion
                        && appVersion
                        && compareSemverLike(appVersion, minimumAppVersion) < 0
                      );
                      const capabilityBits = [
                        capabilities?.commands?.length ? `${capabilities.commands.length} command${capabilities.commands.length === 1 ? '' : 's'}` : null,
                        capabilities?.hooks?.length ? `${capabilities.hooks.length} hook${capabilities.hooks.length === 1 ? '' : 's'}` : null,
                        capabilities?.tools?.length ? `${capabilities.tools.length} tool${capabilities.tools.length === 1 ? '' : 's'}` : null,
                        capabilities?.mcpServers?.length ? `${capabilities.mcpServers.length} MCP server${capabilities.mcpServers.length === 1 ? '' : 's'}` : null,
                        capabilities?.connectors?.length ? `${capabilities.connectors.length} connector${capabilities.connectors.length === 1 ? '' : 's'}` : null,
                      ].filter(Boolean);
                      const contributionBits = [
                        contributions?.commands?.length ? `${contributions.commands.length} command${contributions.commands.length === 1 ? '' : 's'}` : null,
                        contributions?.hooks?.length ? `${contributions.hooks.length} hook${contributions.hooks.length === 1 ? '' : 's'}` : null,
                        contributions?.tools?.length ? `${contributions.tools.length} tool${contributions.tools.length === 1 ? '' : 's'}` : null,
                        contributions?.helpDocs?.length ? `${contributions.helpDocs.length} help page${contributions.helpDocs.length === 1 ? '' : 's'}` : null,
                      ].filter(Boolean);
                      const controlledActionBits = Array.from(new Set([
                        ...(contributions?.commands || []).map((entry) => (
                          entry.action.type === 'dispatch_app_command'
                            ? `command:${entry.action.commandId}`
                            : `command:${entry.action.type}`
                        )),
                        ...(contributions?.tools || []).map((entry) => `tool:${entry.action}`),
                      ]));
                      const metadataBits = [
                        metadata?.categories?.length ? `Categories: ${metadata.categories.join(', ')}` : null,
                        metadata?.permissions?.length ? `Permissions: ${metadata.permissions.join(', ')}` : null,
                        minimumAppVersion ? `Minimum app version: ${minimumAppVersion}` : null,
                      ].filter(Boolean);
                      const toggling = Boolean(pluginToggleSaving[plugin.id]);
                      return (
                        <div key={`${plugin.source}:${plugin.id}:${plugin.dir}`} className="rounded-xl border border-border/60 p-4">
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <div className="text-sm font-medium text-foreground">
                                  {plugin.manifest?.name || plugin.id}
                                </div>
                                <span className="rounded-full border border-border px-2 py-0.5 text-[10px] uppercase tracking-wide text-muted-foreground">
                                  {plugin.source}
                                </span>
                                <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                                  !plugin.valid
                                    ? 'bg-destructive/10 text-destructive'
                                    : plugin.enabled
                                      ? 'bg-success/10 text-success'
                                      : 'bg-muted text-muted-foreground'
                                }`}>
                                  {!plugin.valid ? 'Invalid' : plugin.enabled ? 'Enabled' : 'Disabled'}
                                </span>
                                {diagnostics && (
                                  <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                                    diagnostics.registrationState === 'active'
                                      ? 'bg-success/10 text-success'
                                      : diagnostics.registrationState === 'warning'
                                        ? 'bg-amber-500/10 text-amber-700 dark:text-amber-400'
                                        : diagnostics.registrationState === 'incompatible'
                                          ? 'bg-amber-500/10 text-amber-700 dark:text-amber-400'
                                          : diagnostics.registrationState === 'invalid'
                                            ? 'bg-destructive/10 text-destructive'
                                            : 'bg-muted text-muted-foreground'
                                  }`}>
                                    {diagnostics.registrationState === 'active'
                                      ? 'Ready'
                                      : diagnostics.registrationState === 'warning'
                                        ? 'Warnings'
                                        : diagnostics.registrationState === 'incompatible'
                                          ? 'Incompatible'
                                          : diagnostics.registrationState === 'invalid'
                                            ? 'Blocked'
                                            : 'Inactive'}
                                  </span>
                                )}
                                {plugin.manifest?.version && (
                                  <span className="rounded-full border border-border px-2 py-0.5 text-[10px] text-muted-foreground">
                                    v{plugin.manifest.version}
                                  </span>
                                )}
                              </div>
                              <p className="mt-1 text-xs text-muted-foreground">
                                {plugin.manifest?.description || 'Plugin manifest loaded.'}
                              </p>
                              <p className="mt-2 text-[11px] text-muted-foreground">
                                ID: <code className="rounded bg-muted px-1 py-0.5">{plugin.id}</code>
                              </p>
                              <p className="mt-1 text-[11px] text-muted-foreground">
                                Path: <code className="rounded bg-muted px-1 py-0.5 break-all">{plugin.dir}</code>
                              </p>
                              {capabilityBits.length > 0 && (
                                <p className="mt-2 text-[11px] text-muted-foreground">
                                  Declared capabilities: {capabilityBits.join(' • ')}
                                </p>
                              )}
                              {contributionBits.length > 0 && (
                                <p className="mt-1 text-[11px] text-muted-foreground">
                                  Runtime contributions: {contributionBits.join(' • ')}
                                </p>
                              )}
                              {metadataBits.length > 0 && (
                                <p className="mt-1 text-[11px] text-muted-foreground">
                                  Metadata: {metadataBits.join(' • ')}
                                </p>
                              )}
                              {controlledActionBits.length > 0 && (
                                <p className="mt-1 text-[11px] text-muted-foreground">
                                  Controlled actions: {controlledActionBits.join(' • ')}
                                </p>
                              )}
                              {contributions?.helpDocs?.length ? (
                                <p className="mt-1 text-[11px] text-muted-foreground">
                                  Help docs: {contributions.helpDocs.map((entry) => entry.title).join(' • ')}
                                </p>
                              ) : null}
                              {minimumAppVersionMismatch && (
                                <p className="mt-1 text-[11px] text-amber-600 dark:text-amber-400">
                                  This plugin targets app version {minimumAppVersion} or newer. Current app version: {appVersion}.
                                </p>
                              )}
                              {plugin.valid && (
                                <p className="mt-1 text-[11px] text-muted-foreground">
                                  Registration: {plugin.enabled ? 'active through the app-managed plugin boundary' : 'available but inactive while disabled'}
                                </p>
                              )}
                              {diagnostics?.blockedReasons?.length ? (
                                <div className="mt-2 rounded-lg border border-destructive/20 bg-destructive/5 px-3 py-2 text-[11px] text-destructive">
                                  <div className="font-medium">Blocked reasons</div>
                                  <div className="mt-1 space-y-1">
                                    {diagnostics.blockedReasons.map((reason) => (
                                      <div key={reason}>{reason}</div>
                                    ))}
                                  </div>
                                </div>
                              ) : null}
                              {diagnostics?.warnings?.length ? (
                                <div className="mt-2 rounded-lg border border-amber-500/20 bg-amber-500/5 px-3 py-2 text-[11px] text-amber-700 dark:text-amber-400">
                                  <div className="font-medium">Warnings</div>
                                  <div className="mt-1 space-y-1">
                                    {diagnostics.warnings.map((warning, index) => (
                                      <div key={`${plugin.id}-warning-${index}`}>{warning}</div>
                                    ))}
                                  </div>
                                </div>
                              ) : null}
                              {diagnostics?.issues?.length ? (
                                <div className="mt-2 rounded-lg border border-border/60 bg-background/40 px-3 py-2 text-[11px]">
                                  <div className="font-medium text-foreground">Contribution issues</div>
                                  <div className="mt-1 space-y-1.5">
                                    {diagnostics.issues.map((issue, index) => (
                                      <div key={`${plugin.id}-issue-${index}`} className="rounded border border-border/50 px-2 py-1.5">
                                        <div className="flex flex-wrap items-center gap-2">
                                          <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-medium ${
                                            issue.severity === 'error'
                                              ? 'bg-destructive/10 text-destructive'
                                              : 'bg-amber-500/10 text-amber-700 dark:text-amber-400'
                                          }`}>
                                            {issue.severity}
                                          </span>
                                          <span className="rounded-full border border-border px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-muted-foreground">
                                            {issue.kind.replace('_', ' ')}
                                          </span>
                                          {issue.entryLabel && (
                                            <span className="font-medium text-foreground">{issue.entryLabel}</span>
                                          )}
                                        </div>
                                        <div className="mt-1 text-muted-foreground">{issue.message}</div>
                                      </div>
                                    ))}
                                  </div>
                                </div>
                              ) : null}
                              {plugin.error && (
                                <p className="mt-2 text-[11px] text-destructive">{plugin.error}</p>
                              )}
                              {diagnostics && (diagnostics.commands.length > 0 || diagnostics.tools.length > 0 || diagnostics.helpDocs.length > 0) ? (
                                <div className="mt-3 space-y-2 rounded-lg border border-border/60 bg-background/40 p-3">
                                  <div className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                                    Contribution previews
                                  </div>
                                  {diagnostics.commands.length > 0 && (
                                    <div className="space-y-1.5">
                                      <div className="text-[11px] font-medium text-foreground">Commands</div>
                                      {diagnostics.commands.map((command) => (
                                        <div key={command.id} className="flex flex-wrap items-center justify-between gap-2 rounded border border-border/50 px-2 py-1.5">
                                          <div className="min-w-0">
                                            <div className="text-[11px] font-medium text-foreground">/{command.command}</div>
                                            <div className="text-[11px] text-muted-foreground">{command.description}</div>
                                          </div>
                                          <Button
                                            size="sm"
                                            variant="outline"
                                            onClick={() => openPluginCommandPreview(plugin, diagnostics, command)}
                                          >
                                            Preview
                                          </Button>
                                        </div>
                                      ))}
                                    </div>
                                  )}
                                  {diagnostics.tools.length > 0 && (
                                    <div className="space-y-1.5">
                                      <div className="text-[11px] font-medium text-foreground">Tools</div>
                                      {diagnostics.tools.map((tool) => (
                                        <div key={tool.id} className="flex flex-wrap items-center justify-between gap-2 rounded border border-border/50 px-2 py-1.5">
                                          <div className="min-w-0">
                                            <div className="text-[11px] font-medium text-foreground">{tool.name}</div>
                                            <div className="text-[11px] text-muted-foreground">{tool.description}</div>
                                          </div>
                                          <Button
                                            size="sm"
                                            variant="outline"
                                            onClick={() => openPluginToolPreview(plugin, diagnostics, tool)}
                                          >
                                            Inspect schema
                                          </Button>
                                        </div>
                                      ))}
                                    </div>
                                  )}
                                  {diagnostics.helpDocs.length > 0 && (
                                    <div className="space-y-1.5">
                                      <div className="text-[11px] font-medium text-foreground">Help docs</div>
                                      {diagnostics.helpDocs.map((helpDoc) => (
                                        <div key={helpDoc.id} className="flex flex-wrap items-center justify-between gap-2 rounded border border-border/50 px-2 py-1.5">
                                          <div className="min-w-0">
                                            <div className="text-[11px] font-medium text-foreground">{helpDoc.title}</div>
                                            <div className="text-[11px] text-muted-foreground">{helpDoc.file}</div>
                                          </div>
                                          <Button
                                            size="sm"
                                            variant="outline"
                                            onClick={() => openPluginHelpDocPreview(plugin, diagnostics, helpDoc)}
                                          >
                                            Preview
                                          </Button>
                                        </div>
                                      ))}
                                    </div>
                                  )}
                                </div>
                              ) : null}
                            </div>
                            <div className="shrink-0">
                              <div className="flex items-center gap-2">
                                <Button
                                  size="sm"
                                  variant="outline"
                                  disabled={!plugin.valid || toggling}
                                  onClick={() => void handleSetPluginEnabled(plugin, !plugin.enabled)}
                                >
                                  {toggling ? 'Saving…' : plugin.enabled ? 'Disable' : 'Enable'}
                                </Button>
                                {plugin.source === 'managed' && (
                                  <Button
                                    size="sm"
                                    variant="destructive"
                                    disabled={uninstallingPluginId === plugin.id}
                                    onClick={() => setPluginPendingUninstall(plugin)}
                                  >
                                    {uninstallingPluginId === plugin.id ? 'Removing…' : 'Uninstall'}
                                  </Button>
                                )}
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              )}

              {pluginsError && <p className="text-xs text-destructive">{pluginsError}</p>}
              {pluginsStatus && !pluginsError && <p className="text-xs text-success">{pluginsStatus}</p>}
            </div>
            )} />
          </section>

          {pluginPendingUninstall && (
            <Dialog open={Boolean(pluginPendingUninstall)} onOpenChange={(open) => { if (!open) setPluginPendingUninstall(null); }}>
              <DialogContent className="sm:max-w-[460px]">
                <DialogHeader>
                  <DialogTitle>Uninstall managed plugin</DialogTitle>
                </DialogHeader>
                <div className="py-2">
                  <p className="text-sm text-muted-foreground">
                    This will permanently remove the managed plugin folder for{' '}
                    <span className="font-medium text-foreground">
                      {pluginPendingUninstall.manifest?.name || pluginPendingUninstall.id}
                    </span>
                    .
                  </p>
                  <p className="mt-2 text-xs text-muted-foreground">
                    Path:{' '}
                    <code className="rounded bg-muted px-1 py-0.5 break-all">
                      {pluginPendingUninstall.dir}
                    </code>
                  </p>
                </div>
                <DialogFooter>
                  <Button
                    variant="outline"
                    onClick={() => setPluginPendingUninstall(null)}
                    disabled={uninstallingPluginId === pluginPendingUninstall.id}
                  >
                    Cancel
                  </Button>
                  <Button
                    variant="destructive"
                    onClick={() => void handleUninstallPlugin()}
                    disabled={uninstallingPluginId === pluginPendingUninstall.id}
                  >
                    {uninstallingPluginId === pluginPendingUninstall.id ? 'Removing…' : 'Uninstall'}
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          )}

          {pluginPreviewDialog && (
            <Dialog open={Boolean(pluginPreviewDialog)} onOpenChange={(open) => { if (!open) setPluginPreviewDialog(null); }}>
              <DialogContent className="sm:max-w-[720px]">
                <DialogHeader>
                  <DialogTitle>{pluginPreviewDialog.title}</DialogTitle>
                </DialogHeader>
                {pluginPreviewDialog.subtitle && (
                  <p className="text-sm text-muted-foreground">{pluginPreviewDialog.subtitle}</p>
                )}
                <div className="max-h-[60vh] overflow-auto rounded-lg border border-border/60 bg-background/60 p-3">
                  <pre className="whitespace-pre-wrap break-words text-xs leading-relaxed text-foreground">
                    {pluginPreviewDialog.body}
                  </pre>
                </div>
                <DialogFooter>
                  <Button variant="outline" onClick={() => setPluginPreviewDialog(null)}>
                    Close
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          )}

          <section>
            <h2 className="mb-4 text-base font-medium text-foreground">
              Automations
              <InfoTip text="Schedule work, start tasks from other apps and review past runs." />
            </h2>
            <SettingsPanel render={() => (
            <AutomationsPanel
              schedules={schedules} loading={loadingSchedules} error={scheduleError}
              agent={activeAgent?.name || activeAgentId || 'main'} folder={scheduleFallbackWorkspace}
              editing={editingScheduleId} onRefresh={refreshSchedules} onEdit={handleEditSchedule}
              onRun={handleRunScheduleNow} onDelete={handleDeleteSchedule} onToggle={handleToggleSchedule}
              agents={agents} activeAgentId={activeAgentId || defaultAgentId || 'main'}
              onTemplate={handleScheduleTemplate}
              templateDisabled={savingSchedule || automationDraftLoading || automationDraftSaving}
              webhooks={<WebhookEndpoints local={localWebhookUrl} lan={lanWebhookUrls} remote={publicWebhookUrl}
                status={gatewayStatus} onOpen={handleOpenGatewayUrl}
                onConfigure={() => openSettingsPage('Gateway & Security')} />}
              description={<div className="flex flex-wrap items-center gap-2">
                <textarea ref={automationDraftTextRef} defaultValue={automationDraftText}
                  aria-label="Describe your schedule" rows={2} maxLength={2000}
                  disabled={automationDraftLoading || automationDraftSaving}
                  onChange={() => { if (automationDraftResult) setAutomationDraftResult(null); }}
                  onBlur={e => setAutomationDraftText(e.target.value)}
                  placeholder="Every weekday at 9 am, summarize my project blockers."
                  className="min-w-48 flex-1 resize-y rounded-md border border-input bg-background px-3 py-2 text-sm" />
                <Button onClick={handleDraftAutomationFromText} disabled={automationDraftLoading || automationDraftSaving}>
                  {automationDraftLoading ? 'Previewing…' : 'Preview'}
                </Button>
              </div>}
              preview={<>
                  {automationDraftResult ? (
                    <div className="rounded-lg border border-border bg-background p-3 text-xs">
                      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                        <div className="font-medium text-foreground">{frequency(automationDraftResult.schedule.cron)}</div>
                        <div className="flex flex-wrap items-center gap-2">
                          <div className="rounded-full bg-muted px-2 py-0.5 text-muted-foreground">
                            {automationDraftResult.source === 'ai'
                              ? 'AI refined'
                              : automationDraftResult.source === 'fallback'
                                ? 'Fallback'
                                : 'Local parser'}
                          </div>
                          <div className="rounded-full bg-primary/10 px-2 py-0.5 text-primary">
                            {Math.round(automationDraftResult.confidence * 100)}% confidence
                          </div>
                        </div>
                      </div>
                      <div className="grid gap-1.5 sm:grid-cols-[90px_minmax(0,1fr)]">
                        <span className="text-muted-foreground">Name</span>
                        <span className="text-foreground">{automationDraftResult.schedule.name}</span>
                        <span className="text-muted-foreground">Cron</span>
                        <span className="font-mono text-foreground">{automationDraftResult.schedule.cron}</span>
                        <span className="text-muted-foreground">Timezone</span>
                        <span className="text-foreground">{automationDraftResult.schedule.timezone || 'system default'}</span>
                        <span className="text-muted-foreground">Prompt</span>
                        <span className="whitespace-pre-wrap break-words text-foreground">{automationDraftResult.schedule.prompt}</span>
                      </div>
                      {automationDraftResult.warnings.length > 0 ? (
                        <div className="mt-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-1.5 text-amber-700 dark:text-amber-300">
                          {automationDraftResult.warnings.join(' ')}
                        </div>
                      ) : null}
                      <div className="mt-3 flex flex-wrap gap-2">
                        <Button size="sm" variant="outline" onClick={applyAutomationDraftToForm} disabled={automationDraftSaving}>
                          Edit details
                        </Button>
                        <Button size="sm" onClick={saveAutomationDraft} disabled={automationDraftSaving}>
                          {automationDraftSaving ? 'Saving...' : 'Save schedule'}
                        </Button>
                      </div>
                    </div>
                  ) : null}
              </>}
              expanded={advancedSchedule} onExpand={setAdvancedSchedule}
              advanced={<>
                <div className="grid gap-3 md:grid-cols-2">
                  <div className="grid gap-1">
                    <label className="text-xs text-muted-foreground">
                      Schedule name
                      <InfoTip text="Human-friendly name for this schedule." />
                    </label>
                    <input
                      type="text"
                      ref={scheduleNameInputRef}
                      defaultValue={scheduleName}
                      onBlur={(e) => setScheduleName(e.target.value)}
                      placeholder="Schedule name"
                      className="rounded-md border border-input bg-background px-3 py-2 text-sm"
                    />
                  </div>
                  <div className="grid gap-1">
                    <label className="text-xs text-muted-foreground">
                      Cron expression
                      <InfoTip text="Cron expression for when to run (e.g., 0 9 * * 1-5)." />
                    </label>
                    <input
                      type="text"
                      ref={scheduleCronInputRef}
                      defaultValue={scheduleCron}
                      onBlur={(e) => setScheduleCron(e.target.value)}
                      placeholder="Cron expression"
                      className="rounded-md border border-input bg-background px-3 py-2 text-sm"
                    />
                  </div>
                  <div className="grid gap-1 md:col-span-2">
                    <label className="text-xs text-muted-foreground">
                      Working folder
                      <InfoTip text="Optional working directory for the scheduled task." />
                    </label>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        ref={scheduleWorkingDirectoryInputRef}
                        defaultValue={scheduleWorkingDirectory}
                        onBlur={(e) => setScheduleWorkingDirectory(e.target.value)}
                        placeholder="Working folder (optional)"
                        className="flex-1 rounded-md border border-input bg-background px-3 py-2 text-sm"
                      />
                    <ButtonTip text="Choose a working folder for this schedule.">
                      <Button size="sm" variant="outline" type="button" onClick={handleSelectScheduleFolder}>
                        Browse
                      </Button>
                    </ButtonTip>
                    </div>
                  </div>
                  <div className="grid gap-1 md:col-span-2">
                    <label className="text-xs text-muted-foreground">
                      Timezone
                      <InfoTip text="Optional timezone for the cron schedule (defaults to system timezone)." />
                    </label>
                    <input
                      type="text"
                      ref={scheduleTimezoneInputRef}
                      defaultValue={scheduleTimezone}
                      onBlur={(e) => setScheduleTimezone(e.target.value)}
                      placeholder="Timezone (optional, e.g. America/New_York)"
                      className="rounded-md border border-input bg-background px-3 py-2 text-sm"
                    />
                  </div>
                  <div className="grid gap-1 md:col-span-2">
                    <label className="text-xs text-muted-foreground">
                      Session ID
                      <InfoTip text="Optional session ID to reuse a specific session." />
                    </label>
                    <input
                      type="text"
                      ref={scheduleSessionIdInputRef}
                      defaultValue={scheduleSessionId}
                      onBlur={(e) => setScheduleSessionId(e.target.value)}
                      placeholder="Session ID (optional)"
                      className="rounded-md border border-input bg-background px-3 py-2 text-sm"
                    />
                  </div>
                </div>
                <textarea
                  ref={schedulePromptInputRef}
                  defaultValue={schedulePrompt}
                  onBlur={(e) => setSchedulePrompt(e.target.value)}
                  placeholder="Prompt to run on schedule"
                  className="w-full min-h-[90px] rounded-md border border-input bg-background px-3 py-2 text-sm resize-none"
                />
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  Prompt
                  <InfoTip text="Prompt that will be run at the scheduled times." />
                </div>
                <div className="flex items-center justify-between rounded-xl border border-border/60 p-3">
                  <div>
                    <div className="text-sm font-medium text-foreground">
                      Reuse session context
                      <InfoTip text="Keeps one continuous session across runs (useful for follow-up tasks). Requires a session ID if you want a fixed thread." />
                    </div>
                    <p className="text-xs text-muted-foreground">
                      Keep one continuous session across scheduled runs.
                    </p>
                  </div>
                  <button
                    role="switch" aria-label="Reuse session context" aria-checked={scheduleReuseSession}
                    onClick={() => setScheduleReuseSession((prev) => !prev)}
                    className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors duration-200 ease-accomplish ${
                      scheduleReuseSession ? 'bg-primary' : 'bg-muted'
                    }`}
                  >
                    <span
                      className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-sm transition-transform duration-200 ease-accomplish ${
                        scheduleReuseSession ? 'translate-x-6' : 'translate-x-1'
                      }`}
                    />
                  </button>
                </div>
                <div className="flex items-center gap-2">
                  <ButtonTip text="Create or update this schedule.">
                    <Button onClick={() => void handleCreateSchedule()} disabled={savingSchedule}>
                      {savingSchedule ? 'Saving...' : editingScheduleId ? 'Save changes' : 'Add schedule'}
                    </Button>
                  </ButtonTip>
                  {editingScheduleId ? (
                    <ButtonTip text="Cancel editing and clear the schedule form.">
                      <Button variant="outline" onClick={resetScheduleForm} disabled={savingSchedule}>
                        Cancel edit
                      </Button>
                    </ButtonTip>
                  ) : null}
                </div>
              </>}
            />
            )} />
          </section>

          <section>
            <h2 className="mb-4 text-base font-medium text-foreground">
              OpenDeskMate Web
              <InfoTip text="Open the browser interface, pair a device, review its permissions or check recent activity." />
            </h2>
            <SettingsPanel render={() => (
              <WebDevicesPanel localUrl={gatewayStatus?.localUrl ?? ''} remoteUrl={gatewayStatus?.tailscaleUrl}
                gatewayStatus={gatewayStatus} onRefreshGateway={async () => {
                  if (!(await refreshGatewayOverview())) throw new Error('Unable to check the gateway status.');
                }}
                onOpen={handleOpenGatewayUrl} onOpenGateway={() => openSettingsPage('Gateway & Security')} />
            )} />
          </section>

          <section>
            <h2 className="mb-4 text-base font-medium text-foreground">
              Gateway &amp; Security
              <InfoTip text="Manage network access for Web, webhooks and API clients. Review connections and access decisions." />
            </h2>
            <SettingsPanel render={() => (
              <GatewaySettingsPanel
                status={gatewayStatus} error={gatewayError} loading={gatewayStatusLoading}
                configReady={gatewayConfigReady}
                onRefresh={refreshGatewayStatus} onSavePort={saveGatewayPort}
                onOpenWeb={() => openSettingsPage('OpenDeskMate Web')}
                network={
                    <div className="mt-4 flex flex-wrap items-center gap-3">
                      <div className="text-xs text-muted-foreground">
                        <label htmlFor="gateway-bind-address">Bind address</label>
                        <InfoTip text="Localhost = only this computer. All interfaces = accessible from your LAN/public reverse proxy. Changing requires restart." />
                      </div>
                      <select
                        id="gateway-bind-address"
                        value={webhookBindMode}
                        onChange={(event) => handleWebhookBindModeChange(event.target.value as 'localhost' | 'all')}
                        className="rounded-md border border-input bg-background px-3 py-2 text-sm"
                      >
                        <option value="localhost">Localhost only (127.0.0.1)</option>
                        <option value="all">All interfaces (0.0.0.0)</option>
                      </select>
                      {gatewayStatus?.bindHost && gatewayStatus.bindHost !== (webhookBindMode === 'all' ? '0.0.0.0' : '127.0.0.1') && (
                        <span className="text-xs text-amber-500">Restart app to apply bind changes.</span>
                      )}
                    </div>
                }
                access={
                  <div className="space-y-4">
                    <div>
                      <div className="font-medium text-foreground">
                        Remote access and API authentication
                        <InfoTip text="Sign in to Tailscale on this PC. Choose Serve for your private network or Funnel for public access. Device pairing is managed in OpenDeskMate Web." />
                      </div>
                      <p className="mt-1.5 text-sm text-muted-foreground leading-relaxed">
                        These settings apply to the gateway and API clients. Paired browsers also need permission in OpenDeskMate Web.
                      </p>
                    </div>

                    <div className="grid gap-3 md:grid-cols-2">
                      <div className="grid gap-1">
                        <div className="text-xs text-muted-foreground">
                          <label htmlFor="gateway-tailscale-mode">Tailscale mode</label>
                          <InfoTip text="Serve = private tailnet URL. Funnel = public URL. Off disables exposure." />
                        </div>
                        <select
                          id="gateway-tailscale-mode"
                          value={gatewayTailscaleMode}
                          onChange={(e) => {
                            const mode = e.target.value as 'off' | 'serve' | 'funnel';
                            setGatewayTailscaleModeInstant(mode);
                            if (mode === 'funnel') {
                              setGatewayAuthModeInstant('password');
                              setGatewayAllowTailscaleInstant(false);
                            }
                            if (mode !== 'serve') {
                              setGatewayAllowTailscaleInstant(false);
                            }
                            scheduleGatewayAutoSave();
                          }}
                          className="rounded-md border border-input bg-background px-3 py-2 text-sm"
                        >
                          <option value="off">Tailscale: Off</option>
                          <option value="serve">Tailscale: Serve (tailnet)</option>
                          <option value="funnel">Tailscale: Funnel (public)</option>
                        </select>
                      </div>
                      <div className="grid gap-1">
                        <div className="text-xs text-muted-foreground">
                          <label htmlFor="gateway-auth-mode">Auth mode</label>
                          <InfoTip text="Choose how remote users authenticate. Funnel requires Password." />
                        </div>
                        <select
                          id="gateway-auth-mode"
                          value={gatewayAuthMode}
                          onChange={(e) => {
                            setGatewayAuthModeInstant(e.target.value as 'none' | 'token' | 'password');
                            scheduleGatewayAutoSave();
                          }}
                          className="rounded-md border border-input bg-background px-3 py-2 text-sm"
                          disabled={gatewayTailscaleMode === 'funnel'}
                        >
                          <option value="none">Auth: None</option>
                          <option value="token">Auth: Token</option>
                          <option value="password">Auth: Password</option>
                        </select>
                      </div>
                    </div>

                      <div className="flex items-center justify-between rounded-xl border border-border/60 p-3">
                      <div>
                        <div className="text-sm font-medium text-foreground">
                          Allow Tailscale identity
                          <InfoTip text="When Serve is enabled, requests with tailnet identity headers can bypass token auth. Not needed for public Funnel." />
                        </div>
                        <p className="text-xs text-muted-foreground">
                          When Serve is enabled, allow tailnet identity headers to bypass token auth.
                        </p>
                      </div>
                      <button
                        onClick={() => {
                          if (allowTailscaleToggleDisabled) return;
                          setGatewayAllowTailscaleInstant(!gatewayConfigRef.current.allowTailscale);
                          scheduleGatewayAutoSave();
                        }}
                        disabled={allowTailscaleToggleDisabled}
                        className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors duration-200 ease-accomplish ${
                          gatewayAllowTailscale ? 'bg-primary' : 'bg-muted'
                        } ${allowTailscaleToggleDisabled ? 'opacity-60 cursor-not-allowed' : ''}`}
                      >
                        <span
                          className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-sm transition-transform duration-200 ease-accomplish ${
                            gatewayAllowTailscale ? 'translate-x-6' : 'translate-x-1'
                          }`}
                        />
                      </button>
                    </div>

                    <div className="flex items-center justify-between rounded-xl border border-border/60 p-3">
                      <div>
                        <div className="text-sm font-medium text-foreground">
                          Reset exposure on exit
                          <InfoTip text="If enabled, Open Deskmate will disable Serve/Funnel when it quits. Use this if you only want temporary exposure." />
                        </div>
                        <p className="text-xs text-muted-foreground">
                          Reset Tailscale Serve/Funnel when Open Deskmate exits.
                        </p>
                      </div>
                      <button
                        onClick={() => {
                          setGatewayTailscaleResetOnExitInstant(!gatewayConfigRef.current.tailscaleResetOnExit);
                          scheduleGatewayAutoSave();
                        }}
                        className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors duration-200 ease-accomplish ${
                          gatewayTailscaleResetOnExit ? 'bg-primary' : 'bg-muted'
                        }`}
                      >
                        <span
                          className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-sm transition-transform duration-200 ease-accomplish ${
                            gatewayTailscaleResetOnExit ? 'translate-x-6' : 'translate-x-1'
                          }`}
                        />
                      </button>
                    </div>

                    <div className="flex items-center justify-between rounded-xl border border-border/60 p-3">
                      <div>
                        <div className="text-sm font-medium text-foreground">
                          Record connector observed IDs
                          <InfoTip text="Global switch for collecting account/user/group/channel IDs from connector traffic into Last seen IDs. Disable to stop new discovery entries." />
                        </div>
                        <p className="text-xs text-muted-foreground">
                          Controls connector discovery recording globally.
                        </p>
                      </div>
                      <button
                        onClick={() => {
                          setGatewayRecordConnectorDiscoveryInstant(!gatewayConfigRef.current.recordConnectorDiscovery);
                          scheduleGatewayAutoSave();
                        }}
                        className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors duration-200 ease-accomplish ${
                          gatewayRecordConnectorDiscovery ? 'bg-primary' : 'bg-muted'
                        }`}
                      >
                        <span
                          className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-sm transition-transform duration-200 ease-accomplish ${
                            gatewayRecordConnectorDiscovery ? 'translate-x-6' : 'translate-x-1'
                          }`}
                        />
                      </button>
                    </div>

                    {gatewayAuthMode === 'token' && (
                      <div className="space-y-2">
                        <label className="text-xs text-muted-foreground">
                          Access token
                          <InfoTip text="Token users must provide in the Authorization header (Bearer). Optional but recommended for LAN/public." />
                        </label>
                        <input
                          type="password"
                          key={`gateway-token-${gatewayTokenSet ? 'set' : 'unset'}-${gatewayAuthMode}`}
                          ref={gatewayTokenInputRef}
                          defaultValue={gatewayTokenInput}
                          onBlur={(e) => setGatewayTokenInput(e.target.value)}
                          placeholder="Gateway access token"
                          className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                        />
                        <div className="flex flex-wrap items-center gap-2">
                          <ButtonTip text="Store token securely on this machine.">
                            <Button onClick={handleSaveGatewayToken} disabled={gatewayTokenSaving}>
                              {gatewayTokenSaving ? 'Saving...' : 'Save token'}
                            </Button>
                          </ButtonTip>
                          <ButtonTip text="Generate a strong random token.">
                            <Button variant="outline" onClick={handleGenerateGatewayToken} disabled={gatewayTokenSaving}>
                              {gatewayCopied === 'token' ? 'Copied' : 'Generate'}
                            </Button>
                          </ButtonTip>
                          <ButtonTip text="Copy the token currently entered in the field.">
                            <Button variant="outline" onClick={() => void handleCopyGatewayToken()} disabled={gatewayTokenSaving}>
                              {gatewayCopied === 'token-copy' ? 'Copied' : 'Copy token'}
                            </Button>
                          </ButtonTip>
                          <ButtonTip text="Remove the stored token.">
                            <Button variant="outline" onClick={handleClearGatewayToken} disabled={gatewayTokenSaving || !gatewayTokenSet}>
                              Clear
                            </Button>
                          </ButtonTip>
                          <p className="text-xs text-muted-foreground">
                            {gatewayTokenSet ? 'Token stored securely.' : 'No token stored yet.'}
                          </p>
                        </div>
                      </div>
                    )}

                    {gatewayAuthMode === 'password' && (
                      <div className="space-y-2">
                        <label className="text-xs text-muted-foreground">
                          Access password
                          <InfoTip text="Password users must provide via Basic auth. Required for Funnel (public)." />
                        </label>
                        <input
                          type="password"
                          key={`gateway-password-${gatewayPasswordSet ? 'set' : 'unset'}-${gatewayAuthMode}`}
                          ref={gatewayPasswordInputRef}
                          defaultValue={gatewayPasswordInput}
                          onBlur={(e) => setGatewayPasswordInput(e.target.value)}
                          placeholder="Gateway password"
                          className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                        />
                        <div className="flex flex-wrap items-center gap-2">
                          <ButtonTip text="Store password securely on this machine.">
                            <Button onClick={handleSaveGatewayPassword} disabled={gatewayPasswordSaving}>
                              {gatewayPasswordSaving ? 'Saving...' : 'Save password'}
                            </Button>
                          </ButtonTip>
                          <ButtonTip text="Generate a strong random password.">
                            <Button variant="outline" onClick={handleGenerateGatewayPassword} disabled={gatewayPasswordSaving}>
                              {gatewayCopied === 'password' ? 'Copied' : 'Generate'}
                            </Button>
                          </ButtonTip>
                          <ButtonTip text="Remove the stored password.">
                            <Button variant="outline" onClick={handleClearGatewayPassword} disabled={gatewayPasswordSaving || !gatewayPasswordSet}>
                              Clear
                            </Button>
                          </ButtonTip>
                          <p className="text-xs text-muted-foreground">
                            {gatewayPasswordSet ? 'Password stored securely.' : 'No password stored yet.'}
                          </p>
                        </div>
                      </div>
                    )}

                    <div className="flex items-center gap-2">
                      <ButtonTip text="Apply Tailscale/auth settings.">
                        <Button onClick={() => handleSaveGatewayConfig(false)} disabled={gatewaySaving}>
                          {gatewaySaving ? 'Saving...' : 'Save remote settings'}
                        </Button>
                      </ButtonTip>
                      <ButtonTip text="Refresh gateway status and URLs.">
                        <Button variant="outline" onClick={refreshGatewayStatus} disabled={gatewayStatusLoading}>
                          {gatewayStatusLoading ? 'Refreshing...' : 'Refresh'}
                        </Button>
                      </ButtonTip>
                    </div>

                    <div className="rounded-xl border border-border/60 p-3 space-y-2">
                      <div className="text-sm font-medium text-foreground">
                        Gateway URLs
                        <InfoTip text="Local URL works on this computer. Tailscale URL appears when Serve/Funnel is enabled. Use these to open WebChat or send tasks remotely." />
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="text-muted-foreground">Local</span>
                        <code className="break-all rounded-md bg-muted px-2 py-1 text-xs text-foreground">
                          {localGatewayUrl}
                        </code>
                        <ButtonTip text="Copy the local gateway URL.">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => handleCopyGatewayValue(localGatewayUrl, 'local')}
                          >
                            {gatewayCopied === 'local' ? 'Copied' : 'Copy'}
                          </Button>
                        </ButtonTip>
                        <ButtonTip text="Open the local gateway URL in a browser.">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => handleOpenGatewayUrl(localGatewayUrl)}
                          >
                            Open
                          </Button>
                        </ButtonTip>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="text-muted-foreground">Tailscale</span>
                        <code className="break-all rounded-md bg-muted px-2 py-1 text-xs text-foreground">
                          {gatewayStatus?.tailscaleUrl || 'Not available'}
                        </code>
                        <ButtonTip text="Copy the Tailscale URL.">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => handleCopyGatewayValue(gatewayStatus?.tailscaleUrl, 'tailscale')}
                            disabled={!gatewayStatus?.tailscaleUrl}
                          >
                            {gatewayCopied === 'tailscale' ? 'Copied' : 'Copy'}
                          </Button>
                        </ButtonTip>
                        <ButtonTip text="Open the Tailscale URL in a browser.">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => handleOpenGatewayUrl(gatewayStatus?.tailscaleUrl)}
                            disabled={!gatewayStatus?.tailscaleUrl}
                          >
                            Open
                          </Button>
                        </ButtonTip>
                      </div>
                      {gatewayStatus?.tailscaleError && (
                        <p className="text-xs text-destructive">{gatewayStatus.tailscaleError}</p>
                      )}
                    </div>


                  </div>
                }
                routes={
                  <div className="border-t border-border pt-5 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <div className="font-medium text-foreground">
                          Dynamic route bindings
                          <InfoTip text="Route channel/account/peer traffic to specific agents before dispatch. This is session-key-centric routing." />
                        </div>
                        <p className="text-xs text-muted-foreground">
                          Match by channel and optional account/peer/guild/team hints.
                        </p>
                      </div>
                      <Button variant="outline" size="sm" onClick={() => void refreshGatewayBindings()} disabled={gatewayBindingsLoading}>
                        {gatewayBindingsLoading ? 'Refreshing...' : 'Refresh'}
                      </Button>
                    </div>

                    <div className="grid gap-3 md:grid-cols-2">
                      <div className="grid min-w-0 gap-1">
                        <label className="text-xs text-muted-foreground">Channel</label>
                        <input
                          type="text"
                          ref={gatewayBindingChannelInputRef}
                          defaultValue={gatewayBindingChannel}
                          onBlur={(e) => setGatewayBindingChannel(e.target.value)}
                          placeholder="discord / telegram / webhook"
                          className="w-full min-w-0 rounded-md border border-input bg-background px-3 py-2 text-sm"
                        />
                      </div>
                      <div className="grid min-w-0 gap-1">
                        <label className="text-xs text-muted-foreground">Agent</label>
                        <select
                          value={gatewayBindingAgentId}
                          onChange={(e) => setGatewayBindingAgentId(e.target.value)}
                          className="w-full min-w-0 rounded-md border border-input bg-background px-3 py-2 text-sm"
                        >
                          {[...agents].map((agent) => (
                            <option key={agent.id} value={agent.id}>
                              {agent.name} ({agent.id})
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="grid min-w-0 gap-1">
                        <label className="text-xs text-muted-foreground">Account ID (optional)</label>
                        <input
                          type="text"
                          ref={gatewayBindingAccountIdInputRef}
                          defaultValue={gatewayBindingAccountId}
                          onBlur={(e) => setGatewayBindingAccountId(e.target.value)}
                          placeholder="Platform account/bot id"
                          className="w-full min-w-0 rounded-md border border-input bg-background px-3 py-2 text-sm"
                        />
                      </div>
                      <div className="grid min-w-0 gap-1">
                        <label className="text-xs text-muted-foreground">Peer kind + peer id (optional)</label>
                        <div className="flex min-w-0 gap-2">
                          <select
                            value={gatewayBindingPeerKind}
                            onChange={(e) => setGatewayBindingPeerKind(e.target.value as GatewayPeerKind)}
                            className="w-28 shrink-0 rounded-md border border-input bg-background px-3 py-2 text-sm"
                          >
                            <option value="dm">dm</option>
                            <option value="group">group</option>
                            <option value="channel">channel</option>
                          </select>
                          <input
                            type="text"
                            ref={gatewayBindingPeerIdInputRef}
                            defaultValue={gatewayBindingPeerId}
                            onBlur={(e) => setGatewayBindingPeerId(e.target.value)}
                            placeholder="peer id"
                            className="min-w-0 flex-1 rounded-md border border-input bg-background px-3 py-2 text-sm"
                          />
                        </div>
                      </div>
                      <div className="grid min-w-0 gap-1">
                        <label className="text-xs text-muted-foreground">Guild ID (optional)</label>
                        <input
                          type="text"
                          ref={gatewayBindingGuildIdInputRef}
                          defaultValue={gatewayBindingGuildId}
                          onBlur={(e) => setGatewayBindingGuildId(e.target.value)}
                          className="w-full min-w-0 rounded-md border border-input bg-background px-3 py-2 text-sm"
                        />
                      </div>
                      <div className="grid min-w-0 gap-1">
                        <label className="text-xs text-muted-foreground">Team ID (optional)</label>
                        <input
                          type="text"
                          ref={gatewayBindingTeamIdInputRef}
                          defaultValue={gatewayBindingTeamId}
                          onBlur={(e) => setGatewayBindingTeamId(e.target.value)}
                          className="w-full min-w-0 rounded-md border border-input bg-background px-3 py-2 text-sm"
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <Button onClick={() => void handleSaveGatewayBinding()} disabled={gatewayBindingsSaving}>
                        {gatewayBindingsSaving
                          ? 'Saving...'
                          : gatewayBindingEditorId
                            ? 'Update binding'
                            : 'Add binding'}
                      </Button>
                      <Button variant="outline" onClick={resetGatewayBindingEditor} disabled={gatewayBindingsSaving}>
                        Clear editor
                      </Button>
                    </div>

                    {gatewayBindingsError && <p className="text-xs text-destructive">{gatewayBindingsError}</p>}

                    <div className="space-y-2 max-h-56 overflow-auto">
                      {gatewayBindingsLoading ? (
                        <p className="text-xs text-muted-foreground">Loading bindings...</p>
                      ) : gatewayBindings.length === 0 ? (
                        <p className="text-xs text-muted-foreground">No custom bindings yet.</p>
                      ) : (
                        gatewayBindings.map((binding) => (
                          <div key={binding.id} className="rounded-xl border border-border/60 p-3 space-y-2">
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div className="min-w-0">
                                <div className="text-sm font-medium text-foreground">
                                  {binding.id}
                                </div>
                                <div className="text-xs text-muted-foreground">
                                  channel={binding.match.channel} | agent={binding.agentId}
                                </div>
                                <div className="text-xs text-muted-foreground">
                                  {[
                                    binding.match.accountId ? `account=${binding.match.accountId}` : null,
                                    binding.match.peer ? `peer=${binding.match.peer.kind}:${binding.match.peer.id}` : null,
                                    binding.match.guildId ? `guild=${binding.match.guildId}` : null,
                                    binding.match.teamId ? `team=${binding.match.teamId}` : null,
                                  ].filter(Boolean).join(' | ') || 'No optional match constraints'}
                                </div>
                              </div>
                              <div className="flex items-center gap-2">
                                <Button size="sm" variant="outline" onClick={() => handleEditGatewayBinding(binding)}>
                                  Edit
                                </Button>
                                <Button
                                  size="sm"
                                  variant="destructive"
                                  onClick={() => void handleDeleteGatewayBinding(binding.id)}
                                  disabled={gatewayBindingsSaving}
                                >
                                  Delete
                                </Button>
                              </div>
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                }
                sessions={
                  <div className="border-t border-border pt-5 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <div className="font-medium text-foreground">
                          Session registry
                          <InfoTip text="Inspect active session-key mappings across clients and channels." />
                        </div>
                        <p className="text-xs text-muted-foreground">
                          Useful for debugging cross-client continuity.
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <select
                          value={gatewaySessionFilterAgentId}
                          onChange={(e) => setGatewaySessionFilterAgentId(e.target.value)}
                          className="rounded-md border border-input bg-background px-3 py-2 text-sm"
                        >
                          <option value="">All agents</option>
                          {agents.map((agent) => (
                            <option key={agent.id} value={agent.id}>
                              {agent.name} ({agent.id})
                            </option>
                          ))}
                        </select>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => void refreshGatewaySessions()}
                          disabled={gatewaySessionsLoading}
                        >
                          {gatewaySessionsLoading ? 'Refreshing...' : 'Refresh'}
                        </Button>
                      </div>
                    </div>

                    {gatewaySessionsError && <p className="text-xs text-destructive">{gatewaySessionsError}</p>}

                    <div className="space-y-2 max-h-56 overflow-auto">
                      {gatewaySessionsLoading ? (
                        <p className="text-xs text-muted-foreground">Loading sessions...</p>
                      ) : gatewaySessions.length === 0 ? (
                        <p className="text-xs text-muted-foreground">No gateway sessions found.</p>
                      ) : (
                        gatewaySessions.map((session) => (
                          <div key={session.key} className="rounded-xl border border-border/60 p-3">
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div className="min-w-0 space-y-1">
                                <div className="text-xs text-foreground break-all">
                                  <span className="font-medium">key:</span> {session.key}
                                </div>
                                <div className="text-xs text-muted-foreground">
                                  agent={session.agentId} | task={session.taskId || 'n/a'} | session={session.sessionId || 'n/a'}
                                </div>
                                <div className="text-xs text-muted-foreground">
                                  route={session.channel || 'n/a'} / {session.accountId || 'n/a'} / {session.peerKind || 'n/a'}:{session.peerId || 'n/a'}
                                </div>
                                <div className="text-xs text-muted-foreground">
                                  updated={formatIsoDateTime(session.updatedAt)}
                                </div>
                              </div>
                              <Button
                                size="sm"
                                variant="destructive"
                                onClick={() => void handleDeleteGatewaySession(session.key)}
                                disabled={gatewaySessionDeletingKey === session.key}
                              >
                                {gatewaySessionDeletingKey === session.key ? 'Deleting...' : 'Delete'}
                              </Button>
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                }
                runs={
                  <div className="border-t border-border pt-5 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <div className="font-medium text-foreground">
                          Agent runs
                          <InfoTip text="Track gateway-dispatched run lifecycles and outcomes." />
                        </div>
                        <p className="text-xs text-muted-foreground">
                          Includes accepted/running/done/error run records.
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <select
                          value={gatewayRunFilterAgentId}
                          onChange={(e) => setGatewayRunFilterAgentId(e.target.value)}
                          className="rounded-md border border-input bg-background px-3 py-2 text-sm"
                        >
                          <option value="">All agents</option>
                          {agents.map((agent) => (
                            <option key={agent.id} value={agent.id}>
                              {agent.name} ({agent.id})
                            </option>
                          ))}
                        </select>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => void refreshGatewayRuns()}
                          disabled={gatewayRunsLoading}
                        >
                          {gatewayRunsLoading ? 'Refreshing...' : 'Refresh'}
                        </Button>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        ref={gatewayRunLookupIdInputRef}
                        defaultValue={gatewayRunLookupId}
                        onBlur={(e) => setGatewayRunLookupId(e.target.value)}
                        placeholder="Lookup run by runId"
                        className="min-w-0 flex-1 rounded-md border border-input bg-background px-3 py-2 text-sm"
                      />
                      <Button size="sm" variant="outline" onClick={() => void handleLookupGatewayRun()} disabled={gatewayRunLookupLoading}>
                        {gatewayRunLookupLoading ? 'Loading...' : 'Lookup'}
                      </Button>
                    </div>

                    {gatewayRunLookup && (
                      <div className="rounded-xl border border-border/60 p-3 text-xs text-muted-foreground">
                        <div className="font-medium text-foreground">{gatewayRunLookup.runId}</div>
                        <div>status={gatewayRunLookup.status} | result={gatewayRunLookup.resultStatus || 'n/a'}</div>
                        <div>agent={gatewayRunLookup.agentId} | task={gatewayRunLookup.taskId}</div>
                        <div>session={gatewayRunLookup.sessionKey} | matchedBy={gatewayRunLookup.matchedBy}</div>
                        <div>updated={formatIsoDateTime(gatewayRunLookup.updatedAt)}</div>
                        {gatewayRunLookup.error && <div className="text-destructive">error={gatewayRunLookup.error}</div>}
                      </div>
                    )}

                    {gatewayRunsError && <p className="text-xs text-destructive">{gatewayRunsError}</p>}

                    <div className="space-y-2 max-h-56 overflow-auto">
                      {gatewayRunsLoading ? (
                        <p className="text-xs text-muted-foreground">Loading runs...</p>
                      ) : gatewayRuns.length === 0 ? (
                        <p className="text-xs text-muted-foreground">No runs recorded yet.</p>
                      ) : (
                        gatewayRuns.map((run) => (
                          <div key={run.runId} className="rounded-xl border border-border/60 p-3 text-xs">
                            <div className="font-medium text-foreground break-all">{run.runId}</div>
                            <div className="text-muted-foreground">
                              status={run.status} | result={run.resultStatus || 'n/a'} | task={run.taskId}
                            </div>
                            <div className="text-muted-foreground">
                              agent={run.agentId} | matchedBy={run.matchedBy}
                            </div>
                            <div className="text-muted-foreground">
                              updated={formatIsoDateTime(run.updatedAt)}
                            </div>
                            {run.error && <div className="text-destructive">error={run.error}</div>}
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                }
                consolePanel={
                  <div className="border-t border-border pt-5 space-y-4">
                    <div>
                      <div className="font-medium text-foreground">
                        Gateway RPC console
                        <InfoTip text="Send JSON-RPC calls to /gateway/rpc to test protocol methods from the UI." />
                      </div>
                      <p className="text-xs text-muted-foreground">
                        Quick methods: agents.list, sessions.list, chat.send, agent.spawn, agent.wait.
                      </p>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      <Button size="sm" variant="outline" onClick={() => applyGatewayRpcPreset('agents.list', {})}>agents.list</Button>
                      <Button size="sm" variant="outline" onClick={() => applyGatewayRpcPreset('sessions.list', {})}>sessions.list</Button>
                      <Button size="sm" variant="outline" onClick={() => applyGatewayRpcPreset('chat.send', { message: 'Hello from Settings', channel: 'webhook' })}>chat.send</Button>
                      <Button size="sm" variant="outline" onClick={() => applyGatewayRpcPreset('agent.spawn', { prompt: 'Say hello', channel: 'webhook' })}>agent.spawn</Button>
                      <Button size="sm" variant="outline" onClick={() => applyGatewayRpcPreset('agent.wait', { runId: 'replace-me' })}>agent.wait</Button>
                    </div>

                    <div className="grid gap-3 md:grid-cols-2">
                      <div className="grid gap-1">
                        <label className="text-xs text-muted-foreground">Method</label>
                        <input
                          type="text"
                          ref={gatewayRpcMethodInputRef}
                          defaultValue={gatewayRpcMethod}
                          onBlur={(e) => setGatewayRpcMethod(e.target.value)}
                          className="rounded-md border border-input bg-background px-3 py-2 text-sm"
                        />
                      </div>
                      <div className="grid gap-1">
                        <label className="text-xs text-muted-foreground">Auth</label>
                        <select
                          value={gatewayRpcAuthMode}
                          onChange={(e) => setGatewayRpcAuthMode(e.target.value as 'none' | 'token' | 'password')}
                          className="rounded-md border border-input bg-background px-3 py-2 text-sm"
                        >
                          <option value="none">none</option>
                          <option value="token">token</option>
                          <option value="password">password</option>
                        </select>
                      </div>
                      {gatewayRpcAuthMode === 'token' && (
                        <div className="grid gap-1 md:col-span-2">
                          <label className="text-xs text-muted-foreground">Token (optional if token field above is filled)</label>
                          <input
                            type="password"
                            ref={gatewayRpcTokenInputRef}
                            defaultValue={gatewayRpcToken}
                            onBlur={(e) => setGatewayRpcToken(e.target.value)}
                            className="rounded-md border border-input bg-background px-3 py-2 text-sm"
                          />
                        </div>
                      )}
                      {gatewayRpcAuthMode === 'password' && (
                        <div className="grid gap-1 md:col-span-2">
                          <label className="text-xs text-muted-foreground">Password (optional if password field above is filled)</label>
                          <input
                            type="password"
                            ref={gatewayRpcPasswordInputRef}
                            defaultValue={gatewayRpcPassword}
                            onBlur={(e) => setGatewayRpcPassword(e.target.value)}
                            className="rounded-md border border-input bg-background px-3 py-2 text-sm"
                          />
                        </div>
                      )}
                      <div className="grid gap-1 md:col-span-2">
                        <label className="text-xs text-muted-foreground">Params (JSON object)</label>
                        <textarea
                          ref={gatewayRpcParamsInputRef}
                          defaultValue={gatewayRpcParams}
                          onBlur={(e) => setGatewayRpcParams(e.target.value)}
                          className="min-h-[120px] rounded-md border border-input bg-background px-3 py-2 text-sm font-mono"
                          spellCheck={false}
                        />
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <Button onClick={() => void handleRunGatewayRpc()} disabled={gatewayRpcLoading}>
                        {gatewayRpcLoading ? 'Running...' : 'Run RPC'}
                      </Button>
                    </div>
                    {gatewayRpcError && <p className="text-xs text-destructive">{gatewayRpcError}</p>}
                    {gatewayRpcResponse && (
                      <pre className="max-h-64 overflow-auto rounded-xl border border-border/60 bg-muted/40 p-3 text-xs">
                        {gatewayRpcResponse}
                      </pre>
                    )}
                  </div>
                }
              />
            )} />
          </section>

          <section>
            <h2 className="mb-4 text-base font-medium text-foreground">
              Messaging Connector Extensions
              <InfoTip text="Connect messaging accounts, route incoming messages and choose what each agent can do." />
            </h2>
            <SettingsPanel render={() => (
              <MessagingConnectorSettingsPanel
                entries={gatewayConnectorExtensions} statuses={gatewayConnectorRuntimeStatusById}
                observations={gatewayConnectorDiscovery} recordObservations={gatewayRecordConnectorDiscovery}
                loading={gatewayConnectorLoading} error={gatewayConnectorError} icon={renderMessagingConnectorIcon}
                agents={agents} defaultAgentId={defaultAgentId} gatewayUrl={localGatewayUrl}
                refresh={refreshGatewayConnectorExtensions} refreshBindings={refreshGatewayBindings} />
            )} />
          </section>

          <section>
            <h2 className="mb-4 text-base font-medium text-foreground">
              App Connector Extensions
              <InfoTip text="Connect external apps, verify each account and choose which actions individual agents can use." />
            </h2>
            <SettingsPanel render={() => (
              <AppConnectorSettingsPanel entries={appConnectorExtensions} statuses={appConnectorRuntimeStatusById}
                icon={renderAppConnectorIcon} loading={appConnectorLoading} error={appConnectorError}
                defaultAgentId={defaultAgentId} agents={agents} publicCallback={oauthPublicCallbackUrl}
                localCallback={localGatewayUrl + oauthCallbackPath}
                refresh={refreshAppConnectorExtensions} />
            )} />
          </section>

          <section>
            <h2 className="mb-4 text-base font-medium text-foreground">
              Voice Wake + Talk Mode
              <InfoTip text="Windows only. Requires a Picovoice access key for wake word detection. For transcription, install whisper.cpp and set binary + model paths, or use Web Speech if supported." />
            </h2>
            <SettingsPanel render={() => (
              voiceWakeConfig ? <VoicePanel config={voiceWakeConfig} onChange={setVoiceWakeConfigState}
                keySet={voiceWakeAccessKeySet} onKey={setVoiceWakeAccessKeySet} windows={isWindows} open={open}/>
                : <p role="status">{voiceWakeError || 'Loading voice settings…'}</p>
            )} />
          </section>

          <section>
            <h2 className="mb-4 text-base font-medium text-foreground">
              Mobile node companions (pilot)
              <InfoTip text="Use a phone as a companion device for camera snapshots. Steps: enable here, open the Companion link on your phone, request pairing, approve in this panel. For LAN access, set bind mode to All interfaces and restart." />
            </h2>
            <SettingsPanel render={() => (
            <div className="rounded-lg border border-border bg-card p-5 space-y-4">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <div className="font-medium text-foreground">
                    Enable mobile node companions
                    <InfoTip text="Required to allow pairing and snapshot commands. Turn off to disable all companion access." />
                  </div>
                  <p className="mt-1.5 text-sm text-muted-foreground leading-relaxed">
                    Turn off to disable pairing and snapshot access for companion devices.
                  </p>
                </div>
                <ButtonTip text={mobileNodesEnabled ? 'Disable mobile nodes' : 'Enable mobile nodes'}>
                  <button
                    type="button"
                    onClick={handleMobileNodesToggle}
                    className={`relative inline-flex h-7 w-12 items-center rounded-full transition-colors ${
                      mobileNodesEnabled ? 'bg-primary' : 'bg-muted'
                    }`}
                  >
                    <span
                      className={`inline-block h-5 w-5 transform rounded-full bg-white transition-transform ${
                        mobileNodesEnabled ? 'translate-x-6' : 'translate-x-1'
                      }`}
                    />
                  </button>
                </ButtonTip>
              </div>
              <div className="flex items-center justify-between gap-4">
                <div>
                  <div className="font-medium text-foreground">
                    Max live previews
                    <InfoTip text="Limits how many live preview streams can run at once. Increase if your network/device can handle it." />
                  </div>
                  <p className="mt-1.5 text-sm text-muted-foreground leading-relaxed">
                    Limit how many live previews can run at once (1–10).
                  </p>
                </div>
                <input
                  type="number"
                  min={1}
                  max={10}
                  key={`mobile-max-previews-${mobileNodesMaxLivePreviews}`}
                  ref={mobileNodesMaxLivePreviewsInputRef}
                  defaultValue={mobileNodesMaxLivePreviews}
                  onBlur={(e) => void handleMobileNodesMaxPreviewChange(e.target.value)}
                  className="h-9 w-20 rounded-md border border-border bg-background px-2 text-sm"
                  disabled={!mobileNodesEnabled}
                />
              </div>
              <div className="flex items-center justify-between gap-4">
                <div>
                  <div className="font-medium text-foreground">
                    Companion badge name
                    <InfoTip text="Optional label shown on the companion page (useful to identify which app instance the phone is pairing to)." />
                  </div>
                  <p className="mt-1.5 text-sm text-muted-foreground leading-relaxed">
                    Shows at the top of the companion page.
                  </p>
                </div>
                <input
                  type="text"
                  maxLength={64}
                  key={`mobile-display-name-${mobileNodesDisplayName}`}
                  ref={mobileNodesDisplayNameInputRef}
                  defaultValue={mobileNodesDisplayName}
                  onBlur={(e) => {
                    setMobileNodesDisplayNameState(e.target.value);
                    void handleMobileNodesNameBlur();
                  }}
                  className="h-9 w-52 rounded-md border border-border bg-background px-3 text-sm"
                  placeholder="e.g. Studio cam"
                  disabled={!mobileNodesEnabled}
                />
              </div>
              <div>
                <div className="font-medium text-foreground">
                  Pair companion devices
                  <InfoTip text="Steps: open the Companion link on the phone, tap Request pairing, then approve here. Copy endpoint only if integrating a custom companion client." />
                </div>
                <p className="mt-1.5 text-sm text-muted-foreground leading-relaxed">
                  Mobile nodes can provide camera, mic, and screen capture tools once paired.
                </p>
                {nodePairingEndpoint && (
                  <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    <ButtonTip text="POST /nodes/pair is used by the companion to request pairing.">
                      <span className="rounded-md bg-muted px-2 py-1">{nodePairingEndpoint}</span>
                    </ButtonTip>
                    <ButtonTip text="Copy the pairing endpoint URL.">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => handleCopyNodePairingValue(nodePairingEndpoint, 'endpoint')}
                        disabled={!mobileNodesEnabled}
                      >
                        {nodePairingCopied === 'endpoint' ? 'Copied' : 'Copy endpoint'}
                      </Button>
                    </ButtonTip>
                  </div>
                )}
                {nodeCompanionEndpoint && (
                  <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    <ButtonTip text="Open this link on your phone to pair and provide snapshots.">
                      <span className="rounded-md bg-muted px-2 py-1">{nodeCompanionEndpoint}</span>
                    </ButtonTip>
                    <ButtonTip text="Copy the companion page URL.">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => handleCopyNodePairingValue(nodeCompanionEndpoint, 'companion')}
                        disabled={!mobileNodesEnabled}
                      >
                        {nodePairingCopied === 'companion' ? 'Copied' : 'Copy companion link'}
                      </Button>
                    </ButtonTip>
                  </div>
                )}
              </div>

              <div className={`rounded-xl border border-border/60 p-3 space-y-2 ${!mobileNodesEnabled ? 'opacity-60' : ''}`}>
                <div className="flex items-center justify-between">
                  <div className="text-sm font-medium text-foreground">
                    Pending pairing requests
                    <InfoTip text="Requests from companion devices waiting for your approval. Approving generates a token and enables snapshots." />
                  </div>
                  <ButtonTip text="Reload pending and paired nodes.">
                    <Button size="sm" variant="outline" onClick={refreshNodePairing} disabled={nodePairingLoading || !mobileNodesEnabled}>
                      Refresh
                    </Button>
                  </ButtonTip>
                </div>
                {!mobileNodesEnabled ? (
                  <p className="text-xs text-muted-foreground">Mobile nodes are disabled.</p>
                ) : nodePairingLoading ? (
                  <p className="text-xs text-muted-foreground">Loading pairing requests…</p>
                ) : (nodePairing?.pending?.length ?? 0) === 0 ? (
                  <p className="text-xs text-muted-foreground">No pending pairing requests.</p>
                ) : (
                  <div className="space-y-2">
                    {nodePairing?.pending?.map((request) => (
                      <div key={request.requestId} className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="rounded-full bg-muted px-2 py-0.5 text-muted-foreground">
                            {request.displayName || request.nodeId}
                          </span>
                          <span className="text-muted-foreground">Node:</span>
                          <span className="font-medium text-foreground">{request.nodeId}</span>
                          {request.platform && (
                            <span className="text-muted-foreground">· {request.platform}</span>
                          )}
                        </div>
                        <div className="flex items-center gap-2">
                          <ButtonTip text="Copy the node ID to share or verify.">
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => handleCopyNodePairingValue(request.nodeId, `${request.nodeId}-id`)}
                              disabled={!mobileNodesEnabled}
                            >
                              {nodePairingCopied === `${request.nodeId}-id` ? 'Copied' : 'Copy node id'}
                            </Button>
                          </ButtonTip>
                          <ButtonTip text="Approve this pairing request and generate a token.">
                            <Button
                              size="sm"
                              onClick={() => handleApproveNodePairing(request.requestId)}
                              disabled={nodePairingApproving === request.requestId || !mobileNodesEnabled}
                            >
                              {nodePairingApproving === request.requestId ? 'Approving...' : 'Approve'}
                            </Button>
                          </ButtonTip>
                          <ButtonTip text="Cancel this pairing request.">
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => handleRejectNodePairing(request.requestId)}
                              disabled={nodePairingRejecting === request.requestId || !mobileNodesEnabled}
                            >
                              {nodePairingRejecting === request.requestId ? 'Canceling...' : 'Cancel pairing'}
                            </Button>
                          </ButtonTip>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className={`rounded-xl border border-border/60 p-3 space-y-2 ${!mobileNodesEnabled ? 'opacity-60' : ''}`}>
                <div className="text-sm font-medium text-foreground">
                  Paired nodes
                  <InfoTip text="Manage connected companions. Use Snapshot for one-off captures, Start Live for repeated camera previews, Start Mic for microphone audio, and Start Screen for screen sharing. Remove revokes access." />
                </div>
                <p className="text-xs text-muted-foreground">
                  Live preview refreshes every few seconds using repeated snapshots.
                </p>
                {!mobileNodesEnabled ? (
                  <p className="text-xs text-muted-foreground">Mobile nodes are disabled.</p>
                ) : (nodePairing?.paired?.length ?? 0) === 0 ? (
                  <p className="text-xs text-muted-foreground">No paired nodes yet.</p>
                ) : (
                  <div className="space-y-2">
                    {nodePairing?.paired?.map((node) => {
                      const badgeColor = resolveBadgeColor(node.nodeId, node.badgeColor);
                      const badgeIconId = resolveBadgeIcon(node.nodeId, node.badgeIcon);
                      const BadgeIcon = badgeIconMap[badgeIconId];
                      const badgeStyle = badgeColor
                        ? { backgroundColor: badgeColor, color: getReadableTextColor(badgeColor) }
                        : undefined;
                      const isBadgeChooserOpen = Boolean(nodeBadgeChooserOpen[node.nodeId]);

                      return (
                        <div
                          key={node.nodeId}
                          className="flex flex-col gap-3 rounded-lg border border-border/60 bg-background/50 p-3 text-xs"
                        >
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className="inline-flex items-center gap-1 rounded-full bg-muted/80 px-2 py-0.5 text-muted-foreground"
                              style={badgeStyle}
                            >
                              {BadgeIcon ? <BadgeIcon className="h-3.5 w-3.5" /> : null}
                              <span>{node.displayName || node.nodeId}</span>
                            </span>
                            <span className="text-muted-foreground">Node:</span>
                            <span className="font-medium text-foreground">{node.nodeId}</span>
                            {node.platform && (
                              <span className="text-muted-foreground">· {node.platform}</span>
                            )}
                            <span className="text-muted-foreground">· {describeNodeLastSeen(node.lastConnectedAtMs)}</span>
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-[11px] text-muted-foreground">Name</span>
                            <input
                              key={`node-name-${node.nodeId}-${node.displayName ?? ''}`}
                              ref={(el) => {
                                nodeNameInputRefs.current[node.nodeId] = el;
                              }}
                              defaultValue={nodeNameEdits[node.nodeId] ?? node.displayName ?? ''}
                              onBlur={(event) =>
                                setNodeNameEdits((prev) => ({ ...prev, [node.nodeId]: event.target.value }))
                              }
                              placeholder="Set display name"
                              className="h-8 w-44 rounded-md border border-border/60 bg-background px-2 text-xs text-foreground"
                              disabled={!mobileNodesEnabled}
                            />
                            <ButtonTip text="Save the display name for this node.">
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => handleUpdatePairedNodeName(node.nodeId)}
                                disabled={!mobileNodesEnabled || nodeNameSaving === node.nodeId}
                                className="border-primary/40 text-primary hover:text-primary hover:bg-primary/10"
                              >
                                {nodeNameSaving === node.nodeId ? 'Saving...' : 'Save badge'}
                              </Button>
                            </ButtonTip>
                            <ButtonTip text="Expand icon & color chooser section for node display name badge">
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() =>
                                  setNodeBadgeChooserOpen((prev) => ({
                                    ...prev,
                                    [node.nodeId]: !prev[node.nodeId],
                                  }))
                                }
                                disabled={!mobileNodesEnabled}
                                className="border-primary/40 text-primary hover:text-primary hover:bg-primary/10"
                              >
                                Select Color & Icon
                              </Button>
                            </ButtonTip>
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-[11px] text-muted-foreground">AI access</span>
                            <ButtonTip text="Allow the AI to request camera, mic, and screen tools for this node.">
                              <button
                                type="button"
                                onClick={() => handleUpdatePairedNodeAiAccess(node.nodeId, !node.aiAccessAllowed)}
                                disabled={!mobileNodesEnabled || nodeNameSaving === node.nodeId}
                                className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors duration-200 ${
                                  node.aiAccessAllowed ? 'bg-emerald-500' : 'bg-muted'
                                }`}
                              >
                                <span
                                  className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow-sm transition-transform duration-200 ${
                                    node.aiAccessAllowed ? 'translate-x-4' : 'translate-x-1'
                                  }`}
                                />
                              </button>
                            </ButtonTip>
                            <span className="text-[11px] text-muted-foreground">
                              {node.aiAccessAllowed ? 'Enabled' : 'Off'}
                            </span>
                          </div>
                          {isBadgeChooserOpen && (
                            <>
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-[11px] text-muted-foreground">Icon</span>
                                <div className="flex flex-wrap items-center gap-1">
                                  {NODE_BADGE_ICONS.map((iconOption) => {
                                    const IconComponent = iconOption.Icon;
                                    const selected =
                                      (nodeBadgeIconEdits[node.nodeId] ?? node.badgeIcon ?? 'monitor') ===
                                      iconOption.id;
                                    return (
                                      <button
                                        key={iconOption.id}
                                        type="button"
                                        onClick={() => {
                                          setNodeBadgeIconEdits((prev) => ({
                                            ...prev,
                                            [node.nodeId]: iconOption.id,
                                          }));
                                          void handleUpdatePairedNodeName(node.nodeId, { badgeIcon: iconOption.id });
                                        }}
                                        className={`h-7 w-7 rounded-md border ${
                                          selected ? 'border-primary bg-primary/10' : 'border-border/60 bg-background'
                                        } flex items-center justify-center`}
                                        title={iconOption.label}
                                      >
                                        <IconComponent className="h-3.5 w-3.5" />
                                      </button>
                                    );
                                  })}
                                </div>
                              </div>
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-[11px] text-muted-foreground">Color</span>
                                <div className="flex flex-wrap items-center gap-1">
                                  {NODE_BADGE_COLORS.map((color) => {
                                    const selected =
                                      (nodeBadgeColorEdits[node.nodeId] ?? node.badgeColor ?? '') === color;
                                    return (
                                      <button
                                        key={color}
                                        type="button"
                                        onClick={() => {
                                          setNodeBadgeColorEdits((prev) => ({ ...prev, [node.nodeId]: color }));
                                          void handleUpdatePairedNodeName(node.nodeId, { badgeColor: color });
                                        }}
                                        className={`h-6 w-6 rounded-full border ${
                                          selected ? 'border-foreground' : 'border-border/60'
                                        }`}
                                        style={{ backgroundColor: color }}
                                        title={color}
                                      />
                                    );
                                  })}
                                </div>
                              </div>
                            </>
                          )}
                          <div className="flex flex-wrap items-center gap-2">
                            <ButtonTip text="Request a one-time snapshot from this node.">
                              <Button
                                size="sm"
                                onClick={() => handleRequestNodeSnapshot(node.nodeId)}
                                disabled={nodeSnapshotLoading === node.nodeId || !mobileNodesEnabled}
                              >
                                {nodeSnapshotLoading === node.nodeId ? 'Requesting...' : 'Snapshot'}
                              </Button>
                            </ButtonTip>
                            {livePreviewNodes.has(node.nodeId) ? (
                              <ButtonTip text="Stop live preview for this node.">
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() => stopLivePreview(node.nodeId)}
                                  disabled={!mobileNodesEnabled}
                                >
                                  Stop Live
                                </Button>
                              </ButtonTip>
                            ) : (
                              <ButtonTip text="Start live preview (repeated snapshots).">
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() => startLivePreview(node.nodeId)}
                                  disabled={!mobileNodesEnabled}
                                >
                                  Start Live
                                </Button>
                              </ButtonTip>
                            )}
                            {nodeMicStreams[node.nodeId] ? (
                              <ButtonTip text="Stop mic stream for this node.">
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() => handleStopMicStream(node.nodeId)}
                                  disabled={!mobileNodesEnabled}
                                >
                                  Stop Mic
                                </Button>
                              </ButtonTip>
                            ) : (
                              <ButtonTip text="Start mic stream (sends audio chunks).">
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() => handleStartMicStream(node.nodeId)}
                                  disabled={!mobileNodesEnabled}
                                >
                                  Start Mic
                                </Button>
                              </ButtonTip>
                            )}
                            {nodeScreenStreams[node.nodeId] ? (
                              <ButtonTip text="Stop screen stream for this node.">
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() => handleStopScreenStream(node.nodeId)}
                                  disabled={!mobileNodesEnabled}
                                >
                                  Stop Screen
                                </Button>
                              </ButtonTip>
                            ) : (
                              <ButtonTip text="Start screen stream (sends video chunks).">
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() => handleStartScreenStream(node.nodeId)}
                                  disabled={!mobileNodesEnabled}
                                >
                                  Start Screen
                                </Button>
                              </ButtonTip>
                            )}
                            <ButtonTip text="Remove this node and revoke its access.">
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => handleRemovePairedNode(node.nodeId)}
                                disabled={!mobileNodesEnabled}
                              >
                                Remove
                              </Button>
                            </ButtonTip>
                            <ButtonTip text="Copy the node's auth token.">
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => handleCopyNodePairingValue(node.token, `${node.nodeId}-token`)}
                                disabled={!mobileNodesEnabled}
                              >
                                {nodePairingCopied === `${node.nodeId}-token` ? 'Copied' : 'Copy token'}
                              </Button>
                            </ButtonTip>
                            <ButtonTip text="Copy the node ID.">
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => handleCopyNodePairingValue(node.nodeId, `${node.nodeId}-paired`)}
                                disabled={!mobileNodesEnabled}
                              >
                                {nodePairingCopied === `${node.nodeId}-paired` ? 'Copied' : 'Copy node id'}
                              </Button>
                            </ButtonTip>
                          </div>
                          {(nodeLiveFrames[node.nodeId] ||
                            nodeSnapshots[node.nodeId] ||
                            nodeScreenChunks[node.nodeId] ||
                            nodeMicChunks[node.nodeId]) && (
                            <div className="w-full space-y-2">
                              {nodeLiveFrames[node.nodeId] && (
                                <div>
                                  <div className="text-[11px] text-muted-foreground mb-1">Live preview</div>
                                  <img
                                    src={nodeLiveFrames[node.nodeId]}
                                    alt={`Live preview from ${node.nodeId}`}
                                    className="max-h-48 rounded-md border border-border/60 object-contain"
                                  />
                                </div>
                              )}
                              {nodeSnapshots[node.nodeId] && (
                                <div>
                                  <div className="flex items-center justify-between text-[11px] text-muted-foreground mb-1">
                                    <span>Snapshot</span>
                                    <ButtonTip text="Close the snapshot preview.">
                                      <button
                                        type="button"
                                        onClick={() => handleClearSnapshot(node.nodeId)}
                                        className="rounded-md px-2 py-0.5 text-[10px] font-medium text-muted-foreground hover:text-foreground hover:bg-accent/60"
                                      >
                                        Close
                                      </button>
                                    </ButtonTip>
                                  </div>
                                  <img
                                    src={nodeSnapshots[node.nodeId]}
                                    alt={`Snapshot from ${node.nodeId}`}
                                    className="max-h-48 rounded-md border border-border/60 object-contain"
                                  />
                                </div>
                              )}
                              {nodeScreenStreamUrls[node.nodeId] && (
                                <div>
                                  <div className="text-[11px] text-muted-foreground mb-1">
                                    Screen stream (live)
                                  </div>
                                  <video
                                    src={nodeScreenStreamUrls[node.nodeId]}
                                    controls
                                    autoPlay
                                    onError={() => resetScreenMedia(node.nodeId)}
                                    className="max-h-48 rounded-md border border-border/60 object-contain w-full"
                                  />
                                </div>
                              )}
                              {!nodeScreenStreamUrls[node.nodeId] && nodeScreenBufferUrls[node.nodeId] && (
                                <div>
                                  <div className="text-[11px] text-muted-foreground mb-1">
                                    Screen stream (buffered)
                                  </div>
                                  <video
                                    src={nodeScreenBufferUrls[node.nodeId]}
                                    controls
                                    autoPlay
                                    className="max-h-48 rounded-md border border-border/60 object-contain w-full"
                                  />
                                </div>
                              )}
                              {nodeMicBufferUrls[node.nodeId] && (
                                <div>
                                  <div className="text-[11px] text-muted-foreground mb-1">Mic stream (buffered)</div>
                                  <audio src={nodeMicBufferUrls[node.nodeId]} controls autoPlay className="w-full" />
                                  <div className="flex flex-wrap items-center gap-2 text-xs mt-2">
                                    <ButtonTip text="Download the mic audio as MP3.">
                                      <Button
                                        size="sm"
                                        variant="outline"
                                        onClick={() => handleSaveAudio(node.nodeId)}
                                        disabled={!mobileNodesEnabled || audioSavingNode === node.nodeId}
                                      >
                                        {audioSavingNode === node.nodeId ? (
                                          <>
                                            <Loader2 className="h-3 w-3 animate-spin mr-1" />
                                            Converting...
                                          </>
                                        ) : (
                                          'Save audio'
                                        )}
                                      </Button>
                                    </ButtonTip>
                                  </div>
                                </div>
                              )}
                              {nodeSnapshots[node.nodeId] && (
                                <div className="flex flex-wrap items-center gap-2 text-xs">
                                  <ButtonTip text="Download the snapshot image.">
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      onClick={() => handleSaveSnapshot(node.nodeId)}
                                      disabled={!mobileNodesEnabled}
                                    >
                                      Save image
                                    </Button>
                                  </ButtonTip>
                                  <ButtonTip text="Attach this snapshot to the next prompt.">
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      onClick={() => handleAttachSnapshot(node.nodeId)}
                                      disabled={!mobileNodesEnabled}
                                    >
                                      {nodePairingCopied === `${node.nodeId}-attached` ? 'Attached' : 'Attach to prompt'}
                                    </Button>
                                  </ButtonTip>
                                  <ButtonTip text="Copy the snapshot data URL to clipboard.">
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      onClick={() => handleCopySnapshot(node.nodeId)}
                                      disabled={!mobileNodesEnabled}
                                    >
                                      {nodePairingCopied === `${node.nodeId}-snapshot` ? 'Copied' : 'Copy data URL'}
                                    </Button>
                                  </ButtonTip>
                                  <span className="text-muted-foreground">
                                    Attach adds it to the next prompt’s file list.
                                  </span>
                                </div>
                              )}
                            </div>
                          )}
                      </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {nodePairingError && <p className="text-xs text-destructive">{nodePairingError}</p>}
            </div>
            )} />
          </section>

          <section>
            <h2 className="mb-4 text-base font-medium text-foreground">
              Agents
              <InfoTip text="Create personas with different system prompts, tools, and workspace roots. No installs needed." />
            </h2>
            <SettingsPanel render={() => (
            <>
            {!agentBuilderExpanded && (
              <AgentWorkspace
                agents={agents}
                selected={workspaceAgent}
                activeId={activeAgentId}
                defaultId={defaultAgentId}
                status={alwaysOnAgentStatusById}
                model={workspaceAgent?.selectedModel ? formatSelectedModelLabel(workspaceAgent.selectedModel) : `Global (${formatSelectedModelLabel(selectedModel)})`}
                heartbeat={workspaceHeartbeat}
                tab={agentWorkspaceTab}
                onTab={setAgentWorkspaceTab}
                editing={!!agentFormId || creatingAgentProfile}
                creating={creatingAgentProfile}
                checking={chatToolCompatibilityRunningAgentId}
                onSelect={selectWorkspaceAgent}
                onBuild={(source) => {
                  setBuilderPaused(false);
                  if (source) applyAgentBuilderCloneSource(source);
                  else resetAgentBuilderDraft();
                  setAgentBuilderExpanded(true);
                }}
                onEdit={(agent, tab) => {
                  setWorkspaceAgentId(agent.id);
                  setAgentWorkspaceTab(tab);
                  handleEditAgent(agent);
                }}
                onActivate={handleSetActiveAgent}
                onDefault={handleSetDefaultAgent}
                onDelete={handleDeleteAgent}
                onAlwaysOn={handleToggleAgentAlwaysOn}
                onDiscovery={handleToggleAgentDeferredToolDiscovery}
                onCheck={handleRunChatToolCompatibilityCheck}
                runtime={(
                  <div className="border-b border-border pb-3">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <div className="sr-only">Always-on runtime</div>
                        <p className="mt-1 text-xs text-muted-foreground">
                          {alwaysOnStatus
                            ? `${alwaysOnReadyCount}/${alwaysOnEnabledCount || 0} always-on agents ready or busy · ${alwaysOnStatus.connectors.filter((connector) => connector.running).length}/${alwaysOnStatus.connectors.length} connectors running.`
                            : 'Status not loaded yet.'}
                        </p>
                        {connectorDeliveries.length > 0 && (
                          <p className="mt-1 text-xs text-muted-foreground">
                            Recent deliveries: {connectorDeliveries.length - recentDeliveryFailureCount} ok, {recentDeliveryFailureCount} failed.
                          </p>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        {builderPaused && !creatingAgentProfile && !agentFormId && (
                          <Button size="sm" variant="ghost" onClick={() => {
                            setBuilderPaused(false);
                            setAgentBuilderExpanded(true);
                          }}>Resume builder</Button>
                        )}
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => void refreshAlwaysOnStatus()}
                          disabled={alwaysOnStatusLoading}
                        >
                          {alwaysOnStatusLoading ? 'Refreshing...' : 'Refresh'}
                        </Button>
                      </div>
                    </div>
                  </div>
                )}
                help={(
                  <InfoTip
                    content={(
                      <div className="space-y-3">
                        <div>
                          <div className="font-semibold text-foreground">Set active</div>
                          <p className="mt-0.5 text-muted-foreground">
                            Uses this agent for new Chat Mode tasks now. It does not delete other agents or change their saved settings.
                          </p>
                        </div>
                        <div>
                          <div className="font-semibold text-foreground">Set default</div>
                          <p className="mt-0.5 text-muted-foreground">
                            Makes this the agent selected automatically when Open Deskmate starts. You can still switch agents manually.
                          </p>
                        </div>
                        <div>
                          <div className="font-semibold text-foreground">Edit</div>
                          <p className="mt-0.5 text-muted-foreground">
                            Opens the selected profile in the editor so you can change role, avatar, model routing, automation, heartbeat, memory, skills, permissions, and workspace settings.
                          </p>
                        </div>
                        <div>
                          <div className="font-semibold text-foreground">Always-on</div>
                          <p className="mt-0.5 text-muted-foreground">
                            Allows background connector listeners, schedules, queued connector tasks, and heartbeat activity. Turning it off pauses heartbeat until Always-on is turned back on or resumed from the Heartbeat section.
                          </p>
                        </div>
                        <div>
                          <div className="font-semibold text-foreground">On-demand</div>
                          <p className="mt-0.5 text-muted-foreground">
                            Starts the agent with a smaller tool set and lets it enable extra tools only when needed. Each enablement is recorded in Search & Audit. Turning it off exposes the normal full tool set from the start.
                          </p>
                        </div>
                        <div>
                          <div className="font-semibold text-foreground">Chat tool compatibility check</div>
                          <p className="mt-0.5 text-muted-foreground">
                            Tests whether this agent's model, provider, local-model capability level, permissions, and on-demand discovery can work with Chat Mode tools.
                          </p>
                        </div>
                      </div>
                    )}
                  />
                )}
                renderEditor={() => (
                  <div className="grid min-w-0 gap-4">
                    <div className="sticky top-0 z-10 flex flex-wrap items-center gap-2 bg-card py-1">
                      <ButtonTip text={agentFormId ? 'Save agent changes.' : 'Create this agent.'}>
                        <Button onClick={handleSaveAgent} disabled={agentSaving}>
                          {agentSaving ? 'Saving...' : agentFormId ? 'Save agent' : 'Create agent'}
                        </Button>
                      </ButtonTip>
                      <ButtonTip text="Cancel editing.">
                        <Button variant="outline" onClick={resetAgentForm} disabled={agentSaving}>
                          Cancel
                        </Button>
                      </ButtonTip>
                      {agentFormId && workspaceAgent && (
                        <Button variant="outline" size="sm" disabled={chatToolCompatibilityRunningAgentId !== null}
                          onClick={() => void handleRunChatToolCompatibilityCheck(workspaceAgent)}>
                          {chatToolCompatibilityRunningAgentId ? 'Checking...' : 'Check tool compatibility'}
                        </Button>
                      )}
                    </div>
                    {agentError && <p role="alert" className="text-sm text-destructive">{agentError}</p>}
                    <div className={agentWorkspaceTab === 'overview' ? 'grid min-w-0 gap-3' : 'hidden'}>
                      <div className="grid gap-1">
                        <label className="text-xs text-muted-foreground">
                          Agent name
                          <InfoTip text="Display name for this agent." />
                        </label>
                        <input
                          type="text"
                          key={`agent-name-${agentFormId ?? 'new'}-${agentFormVersion}`}
                          ref={agentNameInputRef}
                          defaultValue={agentName}
                          onBlur={(e) => setAgentName(e.target.value)}
                          placeholder="Agent name"
                          className="rounded-md border border-input bg-background px-3 py-2 text-sm"
                        />
                      </div>
                      <div className="grid gap-1">
                        <label className="text-xs text-muted-foreground">
                          Role name
                          <InfoTip text="Optional role label shown beneath the agent name in switchers and settings." />
                        </label>
                        <input
                          type="text"
                          key={`agent-role-${agentFormId ?? 'new'}-${agentFormVersion}`}
                          ref={agentRoleNameInputRef}
                          defaultValue={agentRoleName}
                          onBlur={(e) => setAgentRoleName(e.target.value)}
                          placeholder="e.g. Planner, Researcher, Developer"
                          className="rounded-md border border-input bg-background px-3 py-2 text-sm"
                        />
                      </div>
                      <div className="grid gap-1">
                        <label className="text-xs text-muted-foreground">
                          Description
                          <InfoTip text="Optional description shown in settings." />
                        </label>
                        <input
                          type="text"
                          key={`agent-description-${agentFormId ?? 'new'}-${agentFormVersion}`}
                          ref={agentDescriptionInputRef}
                          defaultValue={agentDescription}
                          onBlur={(e) => setAgentDescription(e.target.value)}
                          placeholder="Short description (optional)"
                          className="rounded-md border border-input bg-background px-3 py-2 text-sm"
                        />
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <div className="min-w-0 flex-1 grid gap-1">
                          <label className="text-xs text-muted-foreground">
                            Workspace folder
                            <InfoTip text="Optional default workspace folder for this agent." />
                          </label>
                          <input
                            type="text"
                            key={`agent-workspace-${agentFormId ?? 'new'}-${agentFormVersion}`}
                            ref={agentWorkspaceInputRef}
                            defaultValue={agentWorkspaceRoot}
                            onBlur={(e) => setAgentWorkspaceRoot(e.target.value)}
                            placeholder="Workspace folder (optional)"
                            className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                          />
                        </div>
                        <ButtonTip text="Choose a workspace folder for this agent.">
                          <Button size="sm" variant="outline" type="button" onClick={handleSelectAgentWorkspace}>
                            Browse
                          </Button>
                        </ButtonTip>
                        {agentWorkspaceRoot && (
                          <ButtonTip text="Clear the agent workspace folder.">
                            <Button
                              size="sm"
                              variant="outline"
                              type="button"
                              onClick={() => {
                                setAgentWorkspaceRoot('');
                                if (agentWorkspaceInputRef.current) {
                                  agentWorkspaceInputRef.current.value = '';
                                }
                              }}
                            >
                              Clear
                            </Button>
                          </ButtonTip>
                        )}
                      </div>
                      <div className="grid gap-1">
                        <label className="text-xs text-muted-foreground">
                          Persona / system prompt
                          <InfoTip text="Optional system prompt additions for this agent." />
                        </label>
                        <textarea
                          key={`agent-system-prompt-${agentFormId ?? 'new'}-${agentFormVersion}`}
                          ref={agentSystemPromptInputRef}
                          defaultValue={agentSystemPrompt}
                          onBlur={(e) => setAgentSystemPrompt(e.target.value)}
                          placeholder="Persona / system prompt addendum (optional)"
                          className="w-full min-h-[80px] rounded-md border border-input bg-background px-3 py-2 text-sm resize-none"
                        />
                      </div>
                      <div className="rounded-lg border border-border bg-background/60 p-3 space-y-3">
                        <div className="flex items-center justify-between">
                          <label className="text-xs text-muted-foreground">
                            Model routing
                            <InfoTip text="Override provider/model for this agent, or inherit the global model." />
                          </label>
                          <label className="flex items-center gap-2 text-xs text-foreground">
                            <input
                              type="checkbox"
                              checked={agentModelOverrideEnabled}
                              onChange={(e) => {
                                const enabled = e.target.checked;
                                setAgentModelOverrideEnabled(enabled);
                                if (enabled && !readAgentModelTextFields().modelId.trim()) {
                                  applyAgentModelForm(selectedModel ?? AGENT_FALLBACK_MODEL);
                                }
                              }}
                            />
                            Override global model
                          </label>
                        </div>
                        {!agentModelOverrideEnabled && (
                          <p className="text-xs text-muted-foreground">
                            Using global default: {formatSelectedModelLabel(selectedModel)}
                          </p>
                        )}
                        {agentModelOverrideEnabled && (
                          <div className="grid gap-3">
                            <div className="grid gap-1">
                              <label className="text-xs text-muted-foreground">Provider</label>
                              <select
                                value={agentModelProvider}
                                onChange={(e) => handleAgentModelProviderChange(e.target.value as ProviderType)}
                                className="rounded-md border border-input bg-background px-3 py-2 text-sm"
                              >
                                {modelProviders
                                  .filter((entry) => entry.id !== 'ollama')
                                  .map((entry) => (
                                    <option key={entry.id} value={entry.id}>
                                      {entry.name} (Agent)
                                    </option>
                                  ))}
                                {!modelProviders.some((entry) => entry.id === agentModelProvider)
                                  && agentModelProvider !== 'ollama'
                                  && agentModelProvider !== 'custom' && (
                                    <option value={agentModelProvider}>{agentModelProvider}</option>
                                  )}
                                <option value="ollama">Ollama</option>
                                <option value="custom">Custom (manual)</option>
                              </select>
                            </div>
                            {agentModelProvider !== 'ollama'
                              && (modelProviders.find((entry) => entry.id === agentModelProvider)?.models?.length ?? 0) > 0 && (
                              <div className="grid gap-1">
                                <label className="text-xs text-muted-foreground">Model</label>
                                <select
                                  value={agentModelId}
                                  onChange={(e) => setAgentModelId(e.target.value)}
                                  className="rounded-md border border-input bg-background px-3 py-2 text-sm"
                                >
                                  {(modelProviders.find((entry) => entry.id === agentModelProvider)?.models ?? []).map((model) => (
                                    <option key={model.fullId} value={model.fullId}>
                                      {settingsModelLabel(model)}
                                    </option>
                                  ))}
                                </select>
                              </div>
                            )}
                            {(agentModelProvider === 'custom'
                              || (agentModelProvider !== 'ollama'
                                && (modelProviders.find((entry) => entry.id === agentModelProvider)?.models?.length ?? 0) === 0)) && (
                              <>
                                <div className="grid gap-1">
                                  <label className="text-xs text-muted-foreground">Model ID</label>
                                  <input
                                    type="text"
                                    ref={agentModelIdInputRef}
                                    defaultValue={agentModelId}
                                    onBlur={(e) => setAgentModelId(e.target.value)}
                                    placeholder="provider/model-name"
                                    className="rounded-md border border-input bg-background px-3 py-2 text-sm"
                                  />
                                </div>
                              </>
                            )}
                            {agentModelProvider === 'ollama' && (
                              <>
                                <div className="grid gap-1">
                                  <label className="text-xs text-muted-foreground">Ollama model</label>
                                  {ollamaModels.length > 0 ? (
                                    <select
                                      value={agentModelId.replace(/^ollama\//, '')}
                                      onChange={(e) => setAgentModelId(`ollama/${e.target.value}`)}
                                      className="rounded-md border border-input bg-background px-3 py-2 text-sm"
                                    >
                                      {ollamaModels.map((model) => (
                                        <option key={model.id} value={model.id}>
                                          {settingsModelLabel(model)}
                                        </option>
                                      ))}
                                    </select>
                                  ) : (
                                    <input
                                      type="text"
                                      ref={agentModelIdInputRef}
                                      defaultValue={agentModelId.replace(/^ollama\//, '')}
                                      onBlur={(e) => setAgentModelId(e.target.value)}
                                      placeholder="llama3.1:8b"
                                      className="rounded-md border border-input bg-background px-3 py-2 text-sm"
                                    />
                                  )}
                                </div>
                                <div className="grid gap-1">
                                  <label className="text-xs text-muted-foreground">Ollama base URL (optional)</label>
                                  <input
                                    type="text"
                                    ref={agentModelBaseUrlInputRef}
                                    defaultValue={agentModelBaseUrl}
                                    onBlur={(e) => setAgentModelBaseUrl(e.target.value)}
                                    placeholder={ollamaUrl || 'http://localhost:11434'}
                                    className="rounded-md border border-input bg-background px-3 py-2 text-sm"
                                  />
                                </div>
                              </>
                            )}
                            {(agentModelProvider === 'custom'
                              || (agentModelProvider !== 'ollama'
                                && Boolean(modelProviders.find((entry) => entry.id === agentModelProvider)?.baseUrl))) && (
                              <div className="grid gap-1">
                                <label className="text-xs text-muted-foreground">Base URL (optional)</label>
                                <input
                                  type="text"
                                  ref={agentModelBaseUrlInputRef}
                                  defaultValue={agentModelBaseUrl}
                                  onBlur={(e) => setAgentModelBaseUrl(e.target.value)}
                                  placeholder="https://api.example.com"
                                  className="rounded-md border border-input bg-background px-3 py-2 text-sm"
                                />
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                    <div className={agentWorkspaceTab === 'tools' ? 'grid min-w-0 gap-3' : 'hidden'}>
                      <section className="grid gap-2">
                        <h4 className="text-sm font-medium">Toolsets</h4>
                        <p className="text-xs text-muted-foreground">
                          Desktop Full includes Coding and Research. Ollama uses its own tool settings. Permissions still apply.
                        </p>
                        <AgentToolsetPicker ids={agentToolsetIds} onChange={setAgentToolsetIds} />
                      </section>
                      <div className="rounded-lg border border-border bg-background/60 p-3 space-y-2">
                        <div className="flex items-center justify-between gap-3">
                          <label className="text-xs text-muted-foreground">
                            Use on-demand tool discovery
                            <InfoTip text="On-demand tool discovery reduces tool/context clutter and lets the agent enable research, coding, Build runtime, desktop, or custom tools as the task requires. If a newly enabled MCP tool needs loading, Open Deskmate reloads it automatically and continues when possible. Turn this off to expose the normal full tool set from the start." />
                          </label>
                          <label className="flex items-center gap-2 text-xs text-foreground">
                            <input
                              type="checkbox"
                              checked={agentDeferredToolDiscoveryEnabled}
                              onChange={(e) => setAgentDeferredToolDiscoveryEnabled(e.target.checked)}
                            />
                            Use on-demand discovery
                          </label>
                        </div>
                        <p className="text-xs text-muted-foreground">
                          Start tasks with a smaller core tool set. The agent can search for and enable extra toolsets only when needed, and each enablement is logged in Search & Audit.
                        </p>
                      </div>
                      <div className="rounded-lg border border-border bg-background/60 p-3 space-y-2">
                        <div className="text-xs text-muted-foreground">
                          Subagent controls
                          <InfoTip text="Allow this agent to spawn tracked helper agents during Chat Mode and Build Mode. Use limits to control fan-out and recursion." />
                        </div>
                        <div className="flex items-center justify-between">
                          <label className="text-xs text-muted-foreground">
                            Allow subagents
                            <InfoTip text="When enabled, this agent can delegate bounded work to other agents. When disabled, subagent spawn requests are rejected." />
                          </label>
                          <label className="flex items-center gap-2 text-xs text-foreground">
                            <input
                              type="checkbox"
                              checked={agentSubagentsEnabled}
                              onChange={(e) => setAgentSubagentsEnabled(e.target.checked)}
                            />
                            Enable subagents
                          </label>
                        </div>
                        {agentSubagentsEnabled ? (
                          <div className="grid gap-3">
                            <div className="grid gap-3 sm:grid-cols-2">
                              <div className="grid gap-1">
                                <label className="text-xs text-muted-foreground">
                                  Max child subagents
                                  <InfoTip text="Maximum concurrently active child agents this parent agent can keep running for one task." />
                                </label>
                                <input
                                  type="number"
                                  min={1}
                                  max={12}
                                  ref={agentSubagentMaxChildrenInputRef}
                                  defaultValue={agentSubagentMaxChildren}
                                  onBlur={(e) => setAgentSubagentMaxChildren(e.target.value)}
                                  className="rounded-md border border-input bg-background px-3 py-2 text-sm"
                                />
                              </div>
                              <div className="grid gap-1">
                                <label className="text-xs text-muted-foreground">
                                  Max spawn depth
                                  <InfoTip text="How many levels deep subagent spawning may go. Use 1 to allow only top-level agents to spawn helpers." />
                                </label>
                                <input
                                  type="number"
                                  min={1}
                                  max={4}
                                  ref={agentSubagentMaxDepthInputRef}
                                  defaultValue={agentSubagentMaxDepth}
                                  onBlur={(e) => setAgentSubagentMaxDepth(e.target.value)}
                                  className="rounded-md border border-input bg-background px-3 py-2 text-sm"
                                />
                              </div>
                            </div>
                            <div className="grid gap-1">
                              <label className="text-xs text-muted-foreground">
                                Allowed target agent IDs (optional)
                                <InfoTip text="Comma or space separated agent IDs. Leave empty to allow any agent to be used as a child helper." />
                              </label>
                              <input
                                type="text"
                                ref={agentSubagentAllowedAgentIdsInputRef}
                                defaultValue={agentSubagentAllowedAgentIds}
                                onBlur={(e) => setAgentSubagentAllowedAgentIds(e.target.value)}
                                placeholder="researcher, developer"
                                className="rounded-md border border-input bg-background px-3 py-2 text-sm"
                              />
                            </div>
                            <div className="grid gap-3 sm:grid-cols-2">
                              <div className="grid gap-1">
                                <label className="text-xs text-muted-foreground">
                                  Child timeout seconds
                                  <InfoTip text="Default timeout for each child run unless a narrower value is passed when the subagent is spawned." />
                                </label>
                                <input
                                  type="number"
                                  min={15}
                                  max={3600}
                                  ref={agentSubagentRunTimeoutSecondsInputRef}
                                  defaultValue={agentSubagentRunTimeoutSeconds}
                                  onBlur={(e) => setAgentSubagentRunTimeoutSeconds(e.target.value)}
                                  className="rounded-md border border-input bg-background px-3 py-2 text-sm"
                                />
                              </div>
                              <div className="grid gap-1">
                                <label className="text-xs text-muted-foreground">
                                  Default subagent mode
                                  <InfoTip text="Run creates a fresh child run each time. Session reuses a persistent child session per workspace parent/agent/label when one already exists." />
                                </label>
                                <select
                                  value={agentSubagentDefaultMode}
                                  onChange={(e) => setAgentSubagentDefaultMode(e.target.value === 'session' ? 'session' : 'run')}
                                  className="rounded-md border border-input bg-background px-3 py-2 text-sm"
                                >
                                  <option value="run">Run</option>
                                  <option value="session">Session</option>
                                </select>
                              </div>
                              <div className="flex items-center justify-between rounded-md border border-border/50 bg-muted/20 px-3 py-2">
                                <label className="text-xs text-muted-foreground">
                                  Auto-relay child completions
                                  <InfoTip text="When enabled, child completion summaries are injected back into the parent task transcript automatically." />
                                </label>
                                <input
                                  type="checkbox"
                                  checked={agentSubagentAutoRelayCompletions}
                                  onChange={(e) => setAgentSubagentAutoRelayCompletions(e.target.checked)}
                                />
                              </div>
                            </div>
                            <div className="grid gap-2 rounded-md border border-border/50 bg-muted/20 px-3 py-3">
                              <label className="grid gap-1 text-xs text-muted-foreground">
                                Default subagent model
                                <select
                                  value={childModelMode}
                                  className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground"
                                  onChange={event => {
                                    const mode = event.target.value as typeof childModelMode;
                                    setChildModelMode(mode);
                                    if (mode === 'fixed' && !readAgentSubagentTextFields().defaultModelId.trim()) {
                                      applyAgentSubagentDefaultModelForm(selectedModel ?? AGENT_FALLBACK_MODEL);
                                    }
                                  }}
                                >
                                  <option value="child">Use each child agent's model</option>
                                  <option value="parent">Use parent agent's model</option>
                                  <option value="fixed">Override child model</option>
                                </select>
                              </label>
                              <p className="text-xs text-muted-foreground">
                                {childModelMode === 'parent'
                                  ? 'Subagents follow the model used by the parent task, even when a different model is requested.'
                                  : childModelMode === 'fixed'
                                    ? 'Use the model below unless the task requests another model.'
                                    : 'Each child uses its own settings unless the task requests another model.'}
                              </p>
                              {agentSubagentDefaultModelEnabled && (
                                <div className="grid gap-3">
                                  <div className="grid gap-1">
                                    <label className="text-xs text-muted-foreground">Provider</label>
                                    <select
                                      value={agentSubagentDefaultModelProvider}
                                      onChange={(e) => handleAgentSubagentDefaultModelProviderChange(e.target.value as ProviderType)}
                                      className="rounded-md border border-input bg-background px-3 py-2 text-sm"
                                    >
                                      {modelProviders
                                        .filter((entry) => entry.id !== 'ollama')
                                        .map((entry) => (
                                          <option key={entry.id} value={entry.id}>
                                            {entry.name} (Subagent)
                                          </option>
                                        ))}
                                      {!modelProviders.some((entry) => entry.id === agentSubagentDefaultModelProvider)
                                        && agentSubagentDefaultModelProvider !== 'ollama'
                                        && agentSubagentDefaultModelProvider !== 'custom' && (
                                          <option value={agentSubagentDefaultModelProvider}>{agentSubagentDefaultModelProvider}</option>
                                        )}
                                      <option value="ollama">Ollama</option>
                                      <option value="custom">Custom (manual)</option>
                                    </select>
                                  </div>
                                  {agentSubagentDefaultModelProvider !== 'ollama'
                                    && (modelProviders.find((entry) => entry.id === agentSubagentDefaultModelProvider)?.models?.length ?? 0) > 0 && (
                                    <div className="grid gap-1">
                                      <label className="text-xs text-muted-foreground">Model</label>
                                      <select
                                        value={agentSubagentDefaultModelId}
                                        onChange={(e) => setAgentSubagentDefaultModelId(e.target.value)}
                                        className="rounded-md border border-input bg-background px-3 py-2 text-sm"
                                      >
                                        {(modelProviders.find((entry) => entry.id === agentSubagentDefaultModelProvider)?.models ?? []).map((model) => (
                                          <option key={model.fullId} value={model.fullId}>
                                            {settingsModelLabel(model)}
                                          </option>
                                        ))}
                                      </select>
                                    </div>
                                  )}
                                  {(agentSubagentDefaultModelProvider === 'custom'
                                    || (agentSubagentDefaultModelProvider !== 'ollama'
                                      && (modelProviders.find((entry) => entry.id === agentSubagentDefaultModelProvider)?.models?.length ?? 0) === 0)) && (
                                    <div className="grid gap-1">
                                      <label className="text-xs text-muted-foreground">Model ID</label>
                                        <input
                                          type="text"
                                        ref={agentSubagentDefaultModelIdInputRef}
                                        defaultValue={agentSubagentDefaultModelId}
                                        onBlur={(e) => setAgentSubagentDefaultModelId(e.target.value)}
                                        placeholder="provider/model-name"
                                        className="rounded-md border border-input bg-background px-3 py-2 text-sm"
                                      />
                                    </div>
                                  )}
                                  {agentSubagentDefaultModelProvider === 'ollama' && (
                                    <>
                                      <div className="grid gap-1">
                                        <label className="text-xs text-muted-foreground">Ollama model</label>
                                        {ollamaModels.length > 0 ? (
                                          <select
                                            value={agentSubagentDefaultModelId.replace(/^ollama\//, '')}
                                            onChange={(e) => setAgentSubagentDefaultModelId(`ollama/${e.target.value}`)}
                                            className="rounded-md border border-input bg-background px-3 py-2 text-sm"
                                          >
                                            {ollamaModels.map((model) => (
                                              <option key={model.id} value={model.id}>
                                                {settingsModelLabel(model)}
                                              </option>
                                            ))}
                                          </select>
                                        ) : (
                                          <input
                                            type="text"
                                            ref={agentSubagentDefaultModelIdInputRef}
                                            defaultValue={agentSubagentDefaultModelId.replace(/^ollama\//, '')}
                                            onBlur={(e) => setAgentSubagentDefaultModelId(e.target.value)}
                                            placeholder="llama3.1:8b"
                                            className="rounded-md border border-input bg-background px-3 py-2 text-sm"
                                          />
                                        )}
                                      </div>
                                      <div className="grid gap-1">
                                        <label className="text-xs text-muted-foreground">Ollama base URL (optional)</label>
                                        <input
                                          type="text"
                                          ref={agentSubagentDefaultModelBaseUrlInputRef}
                                          defaultValue={agentSubagentDefaultModelBaseUrl}
                                          onBlur={(e) => setAgentSubagentDefaultModelBaseUrl(e.target.value)}
                                          placeholder={ollamaUrl || 'http://localhost:11434'}
                                          className="rounded-md border border-input bg-background px-3 py-2 text-sm"
                                        />
                                      </div>
                                    </>
                                  )}
                                  {(agentSubagentDefaultModelProvider === 'custom'
                                    || (agentSubagentDefaultModelProvider !== 'ollama'
                                      && Boolean(modelProviders.find((entry) => entry.id === agentSubagentDefaultModelProvider)?.baseUrl))) && (
                                    <div className="grid gap-1">
                                      <label className="text-xs text-muted-foreground">Base URL (optional)</label>
                                        <input
                                          type="text"
                                        ref={agentSubagentDefaultModelBaseUrlInputRef}
                                        defaultValue={agentSubagentDefaultModelBaseUrl}
                                        onBlur={(e) => setAgentSubagentDefaultModelBaseUrl(e.target.value)}
                                        placeholder="https://api.example.com"
                                        className="rounded-md border border-input bg-background px-3 py-2 text-sm"
                                      />
                                    </div>
                                  )}
                                </div>
                              )}
                            </div>
                            <div className="grid gap-2 rounded-md border border-border/50 bg-muted/20 px-3 py-3">
                              <div className="text-xs text-muted-foreground">
                                Inheritance policy
                                <InfoTip text="Control which parts of the parent task context are passed down to newly spawned child agents." />
                              </div>
                              <label className="flex items-center justify-between gap-3 text-xs text-muted-foreground">
                                <span>
                                  Inherit working directory
                                  <InfoTip text="Pass the parent task folder/workspace path to the child task." />
                                </span>
                                <input
                                  type="checkbox"
                                  checked={agentSubagentInheritWorkingDirectory}
                                  onChange={(e) => setAgentSubagentInheritWorkingDirectory(e.target.checked)}
                                />
                              </label>
                              <label className="flex items-center justify-between gap-3 text-xs text-muted-foreground">
                                <span>
                                  Inherit attached files
                                  <InfoTip text="Pass the parent task attached files to the child task." />
                                </span>
                                <input
                                  type="checkbox"
                                  checked={agentSubagentInheritAttachedFiles}
                                  onChange={(e) => setAgentSubagentInheritAttachedFiles(e.target.checked)}
                                />
                              </label>
                              <label className="flex items-center justify-between gap-3 text-xs text-muted-foreground">
                                <span>
                                  Inherit privacy mode
                                  <InfoTip text="Pass the parent task privacy mode to the child task. If disabled, child tasks run in normal mode." />
                                </span>
                                <input
                                  type="checkbox"
                                  checked={agentSubagentInheritPrivacyMode}
                                  onChange={(e) => setAgentSubagentInheritPrivacyMode(e.target.checked)}
                                />
                              </label>
                            </div>
                          </div>
                        ) : (
                          <p className="text-xs text-muted-foreground">
                            Disabled. This agent will not be allowed to spawn helper agents in Chat Mode or Build Mode.
                          </p>
                        )}
                      </div>
                      <div className="rounded-lg border border-border bg-background/60 p-3 space-y-3">
                        <div className="flex items-center justify-between">
                          <div className="flex flex-wrap items-center gap-2">
                            <label className="text-xs text-muted-foreground">
                              Permission profile
                              <InfoTip text="Override the global permission policy for this agent. Useful when one agent should be more autonomous or more locked down than the rest of the app." />
                            </label>
                            <span className={`rounded-full px-2 py-0.5 text-[11px] ${
                              agentPermissionProfileHasUnsavedChanges
                                ? 'bg-warning/10 text-warning'
                                : 'bg-success/10 text-success'
                            }`}>
                              {agentPermissionProfileHasUnsavedChanges ? 'Unsaved changes' : 'Saved'}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <ButtonTip text="Restore only this agent permission profile section to its saved values. This does not reset the rest of the agent form or the wider Settings dialog.">
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={revertAgentPermissionProfileChanges}
                                disabled={agentSaving || !agentPermissionProfileHasUnsavedChanges}
                              >
                                Revert changes
                              </Button>
                            </ButtonTip>
                            <label className="flex items-center gap-2 text-xs text-foreground">
                              <input
                                type="checkbox"
                                checked={agentPermissionProfileEnabled}
                                onChange={(e) => setAgentPermissionProfileEnabled(e.target.checked)}
                              />
                              Enable override
                            </label>
                          </div>
                        </div>
                        {agentPermissionProfileEnabled ? (
                          <div className="grid gap-3">
                            <div className="grid gap-3 xl:grid-cols-2">
                              <div className="rounded-md border border-border/50 bg-muted/20 px-3 py-3 space-y-3">
                                <div className="font-medium text-foreground text-sm">File policy</div>
                                <label className="flex items-start gap-3 text-sm text-foreground">
                                  <input
                                    type="checkbox"
                                    checked={agentPermissionFileAllowWorkspaceWritesWithoutPrompt}
                                    onChange={(e) => setAgentPermissionFileAllowWorkspaceWritesWithoutPrompt(e.target.checked)}
                                    className="mt-0.5 h-4 w-4 rounded border-input bg-background"
                                  />
                                  <span>
                                    Auto-allow writes inside the workspace
                                    <div className="mt-1 text-xs text-muted-foreground">
                                      If disabled, this agent will prompt or use the fallback file decision even for normal workspace edits.
                                    </div>
                                  </span>
                                </label>
                                <label className="flex items-start gap-3 text-sm text-foreground">
                                  <input
                                    type="checkbox"
                                    checked={agentPermissionFileAllowTaskScopedAllowAll}
                                    onChange={(e) => setAgentPermissionFileAllowTaskScopedAllowAll(e.target.checked)}
                                    className="mt-0.5 h-4 w-4 rounded border-input bg-background"
                                  />
                                  <span>
                                    Honor task-scoped allow-all
                                    <div className="mt-1 text-xs text-muted-foreground">
                                      Controls whether this agent can suppress later file prompts after one allow-all decision.
                                    </div>
                                  </span>
                                </label>
                                <div className="grid gap-1">
                                  <label className="text-xs text-muted-foreground">Fallback file decision</label>
                                  <select
                                    value={agentPermissionFileDefaultDecision}
                                    onChange={(e) => setAgentPermissionFileDefaultDecision(e.target.value as PermissionPolicyAction)}
                                    className="rounded-md border border-input bg-background px-3 py-2 text-sm"
                                  >
                                    <option value="prompt">Prompt</option>
                                    <option value="allow">Allow</option>
                                    <option value="deny">Deny</option>
                                  </select>
                                </div>
                              </div>
                              <div className="rounded-md border border-border/50 bg-muted/20 px-3 py-3 space-y-3">
                                <div className="font-medium text-foreground text-sm">Runtime policy</div>
                                <div className="grid gap-3 sm:grid-cols-2">
                                  <div className="grid gap-1">
                                    <label className="text-xs text-muted-foreground">Default tool decision</label>
                                    <select
                                      value={agentPermissionRuntimeDefaultToolDecision}
                                      onChange={(e) => setAgentPermissionRuntimeDefaultToolDecision(e.target.value as PermissionPolicyAction)}
                                      className="rounded-md border border-input bg-background px-3 py-2 text-sm"
                                    >
                                      <option value="prompt">Prompt</option>
                                      <option value="allow">Allow</option>
                                      <option value="deny">Deny</option>
                                    </select>
                                  </div>
                                  <div className="grid gap-1">
                                    <label className="text-xs text-muted-foreground">Default question decision</label>
                                    <select
                                      value={agentPermissionRuntimeDefaultQuestionDecision}
                                      onChange={(e) => setAgentPermissionRuntimeDefaultQuestionDecision(e.target.value as PermissionPolicyAction)}
                                      className="rounded-md border border-input bg-background px-3 py-2 text-sm"
                                    >
                                      <option value="prompt">Prompt</option>
                                      <option value="allow">Allow</option>
                                      <option value="deny">Deny</option>
                                    </select>
                                  </div>
                                </div>
                                <div className="grid gap-1">
                                  <label className="text-xs text-muted-foreground">Allowed tool names</label>
                                  <textarea
                                    ref={agentPermissionAllowedToolNamesRef}
                                    defaultValue={agentPermissionAllowedToolNames}
                                    onBlur={(e) => {
                                      if (e.target.value !== agentPermissionAllowedToolNames) {
                                        setAgentPermissionAllowedToolNames(e.target.value);
                                      }
                                    }}
                                    className="min-h-[84px] rounded-md border border-input bg-background px-3 py-2 font-mono text-xs"
                                    placeholder="subagent_spawn&#10;build_mode_runtime_start"
                                    spellCheck={false}
                                  />
                                </div>
                                <div className="rounded-md border border-border/50 bg-background/60 p-3">
                                  <div className="flex items-center gap-2 text-xs font-medium text-foreground">
                                    Executor override built-ins
                                    <InfoTip text="Agent-level OpenCode permission overrides only project for the built-ins the runtime can safely override per agent today." />
                                  </div>
                                  <div className="mt-1 text-[11px] text-muted-foreground">
                                    Other tool names here still affect app policy decisions, but executor-level per-agent overrides currently project only for these built-ins.
                                  </div>
                                  <div className="mt-3 flex flex-wrap gap-2">
                                    <span className="rounded-full bg-success/10 px-2.5 py-1 text-[11px] text-success">
                                      Allow: {agentExecutorDecisionSummary.allow}
                                    </span>
                                    <span className="rounded-full bg-destructive/10 px-2.5 py-1 text-[11px] text-destructive">
                                      Deny: {agentExecutorDecisionSummary.deny}
                                    </span>
                                    <span className="rounded-full bg-muted px-2.5 py-1 text-[11px] text-muted-foreground">
                                      Default: {agentExecutorDecisionSummary.default}
                                    </span>
                                    <span className="rounded-full bg-muted px-2.5 py-1 text-[11px] text-muted-foreground">
                                      Inherit: {agentExecutorDecisionSummary.inherit}
                                    </span>
                                    <span className="rounded-full border border-border/60 bg-background px-2.5 py-1 text-[11px] text-foreground">
                                      Override: {agentExecutorDecisionSummary.override}
                                    </span>
                                  </div>
                                  <div className="mt-3 grid gap-3">
                                    {AGENT_EXECUTOR_OVERRIDE_RULES.map((rule) => {
                                      const selectedDecision = getListedToolDecisionFromSets(
                                        rule.name,
                                        agentPermissionAllowedToolNameSet,
                                        agentPermissionBlockedToolNameSet
                                      );
                                      const effectiveState = getCurrentAgentExecutorBuiltInState(rule.name);
                                      const defaultReason =
                                        selectedDecision === 'default' && effectiveState.decision === 'deny'
                                          ? getAgentExecutorDefaultReason(rule.name)
                                          : null;
                                      return (
                                        <div key={`agent-executor-${rule.name}`} className="flex items-start justify-between gap-3 rounded-md border border-border/50 bg-muted/20 px-3 py-2.5">
                                          <div>
                                            <div className="flex flex-wrap items-center gap-2">
                                              <div className="text-xs font-medium text-foreground">{rule.label}</div>
                                              <span className={`rounded-full px-2 py-0.5 text-[11px] ${getExecutorDecisionBadgeClass(effectiveState.decision)}`}>
                                                {effectiveState.decision}
                                              </span>
                                              <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">
                                                {effectiveState.source}
                                              </span>
                                            </div>
                                            <div className="mt-1 text-[11px] text-muted-foreground">{rule.description}</div>
                                            <div className="mt-1 text-[11px] text-muted-foreground">
                                              Selector: {selectedDecision === 'default' ? 'inherit' : selectedDecision}
                                            </div>
                                            {defaultReason && (
                                              <div className="mt-1 text-[11px] text-muted-foreground">
                                                Effective because: {defaultReason}
                                              </div>
                                            )}
                                          </div>
                                          <select
                                            value={selectedDecision}
                                            onChange={(e) => applyAgentExecutorOverrideDecision(rule.name, e.target.value as ListedToolDecision)}
                                            className="h-8 min-w-[92px] rounded-md border border-input bg-background px-2.5 text-xs"
                                          >
                                            <option value="default">Inherit</option>
                                            <option value="allow">Allow</option>
                                            <option value="deny">Deny</option>
                                          </select>
                                        </div>
                                      );
                                    })}
                                  </div>
                                  {agentExecutorPolicyConflicts.length > 0 && (
                                    <div className="mt-3 rounded-md border border-warning/30 bg-warning/10 px-3 py-2.5">
                                      <div className="text-xs font-medium text-foreground">
                                        Conflicting executor overrides
                                      </div>
                                      <div className="mt-1 text-[11px] text-muted-foreground">
                                        These agent overrides disagree with explicit global built-in rules. The agent override will win for this agent at executor level.
                                      </div>
                                      <div className="mt-2 space-y-2 text-[11px] text-muted-foreground">
                                        {agentExecutorPolicyConflicts.map((conflict) => (
                                          <div key={`agent-executor-conflict-${conflict.rule}`} className="rounded-md border border-warning/20 bg-background/50 px-2.5 py-2">
                                            <div>
                                              <span className="font-medium text-foreground">{conflict.rule}</span>
                                              {' '}global: <span className="font-medium">{conflict.globalDecision}</span>
                                              {' '}• agent: <span className="font-medium">{conflict.agentDecision}</span>
                                            </div>
                                            <div className="mt-2 flex flex-wrap gap-2">
                                              <Button
                                                size="sm"
                                                variant="outline"
                                                className="h-7 text-[11px]"
                                                onClick={() => applyAgentExecutorOverrideDecision(conflict.ruleName, conflict.globalDecision)}
                                              >
                                                Match global
                                              </Button>
                                              <Button
                                                size="sm"
                                                variant="outline"
                                                className="h-7 text-[11px]"
                                                onClick={() => applyAgentExecutorOverrideDecision(conflict.ruleName, 'default')}
                                              >
                                                Reset to inherit
                                              </Button>
                                            </div>
                                          </div>
                                        ))}
                                      </div>
                                    </div>
                                  )}
                                </div>
                                <div className="grid gap-1">
                                  <label className="text-xs text-muted-foreground">Blocked tool names</label>
                                  <textarea
                                    ref={agentPermissionBlockedToolNamesRef}
                                    defaultValue={agentPermissionBlockedToolNames}
                                    onBlur={(e) => {
                                      if (e.target.value !== agentPermissionBlockedToolNames) {
                                        setAgentPermissionBlockedToolNames(e.target.value);
                                      }
                                    }}
                                    className="min-h-[84px] rounded-md border border-input bg-background px-3 py-2 font-mono text-xs"
                                    placeholder="subagent_send"
                                    spellCheck={false}
                                  />
                                </div>
                              </div>
                            </div>
                          </div>
                        ) : (
                          <p className="text-xs text-muted-foreground">
                            This agent inherits the global permission policy defaults.
                          </p>
                        )}
                      </div>
                    </div>
                    <div className={agentWorkspaceTab === 'automation' ? 'grid min-w-0 gap-3' : 'hidden'}>
                      <div className="rounded-lg border border-border bg-background/60 p-3 space-y-2">
                        <div className="flex items-center justify-between gap-3">
                          <label className="text-xs text-muted-foreground">
                            Always-on status
                            <InfoTip text="Marks this agent as available for background connectors, schedules, and heartbeat status reporting. Connector and schedule enablement still stay under their own settings." />
                          </label>
                          <label className="flex items-center gap-2 text-xs text-foreground">
                            <input
                              type="checkbox"
                              checked={agentAlwaysOnEnabled}
                              onChange={(e) => setAgentAlwaysOnEnabled(e.target.checked)}
                            />
                            Enable always-on
                          </label>
                        </div>
                        <p className="text-xs text-muted-foreground">
                          Turning this off pauses connector listeners, schedules, and heartbeat activity. It does not erase the heartbeat setting.
                        </p>
                      </div>
                      <div className="rounded-lg border border-border bg-background/60 p-3 space-y-3">
                        <div className="flex items-center justify-between gap-3">
                          <label className="text-xs text-muted-foreground">
                            Workboard dispatch
                            <InfoTip text="When Always-on is enabled, this agent scans selected projects for Ready work items assigned to this agent ID and starts them as background tasks." />
                          </label>
                          <label className="flex items-center gap-2 text-xs text-foreground">
                            <input
                              type="checkbox"
                              checked={agentWorkboardDispatchEnabled}
                              onChange={(e) => setAgentWorkboardDispatchEnabled(e.target.checked)}
                            />
                            Enable dispatch
                          </label>
                        </div>
                        <div className="text-xs text-muted-foreground">
                          {agentAlwaysOnEnabled
                            ? 'Selected projects are scanned while Always-on is running.'
                            : 'Requires Always-on to run.'}
                        </div>
                        {agentWorkboardDispatchEnabled && (
                          <div className="grid gap-2">
                            {workboardDispatchProjects.length === 0 ? (
                              <div className="rounded-md border border-dashed border-border px-3 py-2 text-xs text-muted-foreground">
                                No active Workboard projects found.
                              </div>
                            ) : (
                              <div className="grid max-h-40 gap-1 overflow-auto rounded-md border border-border/60 bg-muted/20 p-2">
                                {workboardDispatchProjects.map((project) => {
                                  const selected = agentWorkboardDispatchProjectIds.includes(project.id);
                                  return (
                                    <label key={project.id} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1 text-xs text-foreground hover:bg-background/70">
                                      <input
                                        type="checkbox"
                                        checked={selected}
                                        onChange={(event) => {
                                          setAgentWorkboardDispatchProjectIds((prev) => {
                                            if (event.target.checked) {
                                              return prev.includes(project.id) ? prev : [...prev, project.id];
                                            }
                                            return prev.filter((id) => id !== project.id);
                                          });
                                        }}
                                      />
                                      <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: project.color || '#64748b' }} />
                                      <span className="min-w-0 truncate">{project.name}</span>
                                    </label>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                      <div className="rounded-lg border border-border bg-background/60 p-3 space-y-3">
                        <div className="flex items-center justify-between">
                          <label className="text-xs text-muted-foreground">
                            Active Automation Mode
                            <InfoTip text="Auto-continue work in think/plan/act/observe cycles until complete, max iterations, or timeout." />
                          </label>
                          <label className="flex items-center gap-2 text-xs text-foreground">
                            <input
                              type="checkbox"
                              checked={agentLoopEnabled}
                              onChange={(e) => {
                                const enabled = e.target.checked;
                                setAgentLoopEnabled(enabled);
                                if (!enabled && agentHeartbeatEnabled) {
                                  setAgentHeartbeatEnabled(false);
                                }
                              }}
                            />
                            Enable mode
                          </label>
                        </div>
                        {agentLoopEnabled ? (
                          <div className="grid gap-3 sm:grid-cols-2">
                            <div className="grid gap-1">
                              <label className="text-xs text-muted-foreground">Max iterations (1-20)</label>
                              <input
                                type="number"
                                min={1}
                                max={20}
                                key={`agent-loop-max-${agentFormId ?? 'new'}-${agentFormVersion}`}
                                ref={agentLoopMaxIterationsInputRef}
                                defaultValue={agentLoopMaxIterations}
                                onBlur={(e) => setAgentLoopMaxIterations(e.target.value)}
                                className="rounded-md border border-input bg-background px-3 py-2 text-sm"
                              />
                            </div>
                            <div className="grid gap-1">
                              <label className="text-xs text-muted-foreground">Timeout seconds (15-3600)</label>
                              <input
                                type="number"
                                min={15}
                                max={3600}
                                key={`agent-loop-timeout-${agentFormId ?? 'new'}-${agentFormVersion}`}
                                ref={agentLoopTimeoutInputRef}
                                defaultValue={agentLoopTimeoutSeconds}
                                onBlur={(e) => setAgentLoopTimeoutSeconds(e.target.value)}
                                className="rounded-md border border-input bg-background px-3 py-2 text-sm"
                              />
                            </div>
                          </div>
                        ) : (
                          <p className="text-xs text-muted-foreground">
                            Loop disabled. Agent runs one pass per request.
                          </p>
                        )}
                      </div>
                      <div className="rounded-lg border border-border bg-background/60 p-3 space-y-3">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-2">
                            <label className="text-xs text-muted-foreground">
                              Heartbeat
                              <InfoTip text="Run periodic autonomous check-ins for this agent on an interval or at a daily time. The checkbox stores the heartbeat preference; heartbeat only actively runs while Always-on is enabled." />
                            </label>
                            <span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.08em] ${agentHeartbeatStatus.className}`}>
                              {agentHeartbeatStatus.label}
                            </span>
                          </div>
                          <label className="flex items-center gap-2 text-xs text-foreground">
                            <input
                              type="checkbox"
                              checked={agentHeartbeatEnabled}
                              onChange={(e) => {
                                if (e.target.checked && !agentLoopEnabled) {
                                  setShowHeartbeatAutomationModeDialog(true);
                                  return;
                                }
                                setAgentHeartbeatEnabled(e.target.checked);
                              }}
                            />
                            Enable heartbeat
                          </label>
                        </div>
                        <p className="text-xs text-muted-foreground">
                          {agentHeartbeatStatus.detail}
                        </p>
                        {agentHeartbeatEnabled && !agentAlwaysOnEnabled ? (
                          <div className="flex flex-wrap items-center gap-2 rounded-md border border-amber-500/25 bg-amber-500/10 px-3 py-2">
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => setAgentAlwaysOnEnabled(true)}
                            >
                              Resume heartbeat
                            </Button>
                            <span className="text-xs text-amber-700 dark:text-amber-200">
                              Turns Always-on back on so the saved heartbeat schedule can run.
                            </span>
                          </div>
                        ) : null}
                        {agentHeartbeatEnabled ? (
                          <div className="grid gap-3">
                            <div className="grid gap-1">
                              <label className="text-xs text-muted-foreground">Schedule mode</label>
                              <select
                                value={agentHeartbeatScheduleMode}
                                onChange={(e) => setAgentHeartbeatScheduleMode(e.target.value === 'daily' ? 'daily' : 'interval')}
                                className="rounded-md border border-input bg-background px-3 py-2 text-sm"
                              >
                                <option value="interval">Every N minutes</option>
                                <option value="daily">Daily at specific time</option>
                              </select>
                            </div>
                            <div className="grid gap-1">
                              <label className="text-xs text-muted-foreground">
                                Time zone
                                <InfoTip text='Use "system" for your device timezone, or an IANA timezone like Europe/London.' />
                              </label>
                              <input
                                type="text"
                                list="agent-heartbeat-timezone-options"
                                key={`agent-heartbeat-timezone-${agentFormId ?? 'new'}-${agentFormVersion}`}
                                ref={agentHeartbeatTimeZoneInputRef}
                                defaultValue={agentHeartbeatTimeZone}
                                onBlur={(e) => setAgentHeartbeatTimeZone(e.target.value)}
                                placeholder="system"
                                className="rounded-md border border-input bg-background px-3 py-2 text-sm"
                              />
                              <datalist id="agent-heartbeat-timezone-options">
                                <option value="system" />
                                <option value="UTC" />
                                <option value="Europe/London" />
                                <option value="Europe/Paris" />
                                <option value="America/New_York" />
                                <option value="America/Chicago" />
                                <option value="America/Los_Angeles" />
                                <option value="Asia/Tokyo" />
                                <option value="Asia/Singapore" />
                                <option value="Australia/Sydney" />
                              </datalist>
                            </div>
                            {agentHeartbeatScheduleMode === 'interval' ? (
                              <>
                                <div className="grid gap-1">
                                  <label className="text-xs text-muted-foreground">Interval</label>
                                  <select
                                    key={`agent-heartbeat-interval-${agentFormId ?? 'new'}-${agentFormVersion}`}
                                    ref={agentHeartbeatIntervalInputRef}
                                    defaultValue={agentHeartbeatIntervalMinutes}
                                    onBlur={(e) => setAgentHeartbeatIntervalMinutes(e.target.value)}
                                    className="rounded-md border border-input bg-background px-3 py-2 text-sm"
                                  >
                                    <option value="5">Every 5 minutes</option>
                                    <option value="10">Every 10 minutes</option>
                                    <option value="30">Every 30 minutes</option>
                                    <option value="60">Every hour</option>
                                  </select>
                                </div>
                                <div className="flex items-center justify-between rounded-md border border-border/50 bg-muted/20 px-3 py-2">
                                  <label className="text-xs text-muted-foreground">
                                    Restrict to active hours
                                    <InfoTip text="When enabled, heartbeats only run inside this local-time window." />
                                  </label>
                                  <label className="flex items-center gap-2 text-xs text-foreground">
                                    <input
                                      type="checkbox"
                                      checked={agentHeartbeatWindowEnabled}
                                      onChange={(e) => setAgentHeartbeatWindowEnabled(e.target.checked)}
                                    />
                                    Enable window
                                  </label>
                                </div>
                                {agentHeartbeatWindowEnabled && (
                                  <div className="grid gap-3 sm:grid-cols-2">
                                    <div className="grid gap-1">
                                      <label className="text-xs text-muted-foreground">Start time</label>
                                      <input
                                        type="time"
                                        key={`agent-heartbeat-window-start-${agentFormId ?? 'new'}-${agentFormVersion}`}
                                        ref={agentHeartbeatWindowStartInputRef}
                                        defaultValue={agentHeartbeatWindowStartTime}
                                        onBlur={(e) => setAgentHeartbeatWindowStartTime(e.target.value)}
                                        className="rounded-md border border-input bg-background px-3 py-2 text-sm"
                                      />
                                    </div>
                                    <div className="grid gap-1">
                                      <label className="text-xs text-muted-foreground">End time</label>
                                      <input
                                        type="time"
                                        key={`agent-heartbeat-window-end-${agentFormId ?? 'new'}-${agentFormVersion}`}
                                        ref={agentHeartbeatWindowEndInputRef}
                                        defaultValue={agentHeartbeatWindowEndTime}
                                        onBlur={(e) => setAgentHeartbeatWindowEndTime(e.target.value)}
                                        className="rounded-md border border-input bg-background px-3 py-2 text-sm"
                                      />
                                    </div>
                                  </div>
                                )}
                              </>
                            ) : (
                              <div className="grid gap-1">
                                <label className="text-xs text-muted-foreground">Daily time</label>
                                <input
                                  type="time"
                                  key={`agent-heartbeat-daily-${agentFormId ?? 'new'}-${agentFormVersion}`}
                                  ref={agentHeartbeatDailyTimeInputRef}
                                  defaultValue={agentHeartbeatDailyTime}
                                  onBlur={(e) => setAgentHeartbeatDailyTime(e.target.value)}
                                  className="rounded-md border border-input bg-background px-3 py-2 text-sm"
                                />
                              </div>
                            )}
                            <div className="grid gap-1">
                              <label className="text-xs text-muted-foreground">Heartbeat prompt</label>
                              <textarea
                                key={`agent-heartbeat-prompt-${agentFormId ?? 'new'}-${agentFormVersion}`}
                                ref={agentHeartbeatPromptInputRef}
                                defaultValue={agentHeartbeatPrompt}
                                onBlur={(e) => setAgentHeartbeatPrompt(e.target.value)}
                                className="w-full min-h-[80px] rounded-md border border-input bg-background px-3 py-2 text-sm resize-none"
                              />
                            </div>
                          </div>
                        ) : (
                          <p className="text-xs text-muted-foreground">
                            Heartbeat disabled.
                          </p>
                        )}
                      </div>
                    </div>
                    <div className={agentWorkspaceTab === 'learning' ? 'grid min-w-0 gap-3' : 'hidden'}>
                      <div className="rounded-lg border border-border bg-background/60 p-3 space-y-3">
                        <div className="text-xs text-muted-foreground">
                          Automatic learning
                          <InfoTip text="Hermes-style learning lets the agent remember useful durable facts and maintain reusable skills after completed tasks. Automatic mode applies high-confidence updates in the background and records history for rollback." />
                        </div>
                        <div className="grid gap-3 sm:grid-cols-2">
                          <div className="grid gap-1">
                            <label className="text-xs text-muted-foreground">
                              Memory writes
                              <InfoTip text="Automatic writes useful durable memory directly. Ask first stages memory changes for review. Off disables post-task memory learning." />
                            </label>
                            <select
                              value={agentMemoryWriteMode}
                              onChange={(e) => setAgentMemoryWriteMode(e.target.value as 'automatic' | 'approval' | 'off')}
                              className="rounded-md border border-input bg-background px-3 py-2 text-sm"
                            >
                              <option value="automatic">Automatic</option>
                              <option value="approval">Ask first</option>
                              <option value="off">Off</option>
                            </select>
                          </div>
                          <div className="grid gap-1">
                            <label className="text-xs text-muted-foreground">
                              Skill learning
                              <InfoTip text="Automatic saves high-confidence reusable skills and curates duplicates/stale generated skills. Ask first stages reusable skill drafts. Off disables post-task skill learning." />
                            </label>
                            <select
                              value={agentSkillAutomationMode}
                              onChange={(e) => {
                                const mode = e.target.value as 'automatic' | 'approval' | 'off';
                                setAgentSkillAutomationMode(mode);
                              }}
                              className="rounded-md border border-input bg-background px-3 py-2 text-sm"
                            >
                              <option value="automatic">Automatic</option>
                              <option value="approval">Ask first</option>
                              <option value="off">Off</option>
                            </select>
                          </div>
                        </div>
                        <ChatRecallSelect value={agentChatRecallMode} onChange={setAgentChatRecallMode} />
                        <label className="flex items-center gap-2 text-xs text-foreground">
                          <input
                            type="checkbox"
                            checked={agentMemoryNotificationsEnabled}
                            onChange={(e) => setAgentMemoryNotificationsEnabled(e.target.checked)}
                          />
                          Show memory update notifications in task activity
                        </label>
                        <p className="text-xs text-muted-foreground">
                          Automatic learning runs after completed tasks and does not delay final answers. Low-confidence learning is skipped silently.
                        </p>
                      </div>
                    </div>
                    <div className={agentWorkspaceTab === 'appearance' ? 'grid min-w-0 gap-3' : 'hidden'}>
                      <div className="grid min-w-0 grid-cols-1 gap-1">
                        <label className="text-xs text-muted-foreground">
                          Avatar
                          <InfoTip text="Choose a styled avatar, color, or image for this agent." />
                        </label>
                        <AgentAvatarPicker
                          selectedAvatar={agentAvatar}
                          selectedColor={agentAvatarColor}
                          selectedImageDataUrl={agentAvatarImageDataUrl}
                          onAvatarChange={setAgentAvatar}
                          onColorChange={setAgentAvatarColor}
                          onImageDataUrlChange={(next) => {
                            void handleAgentAvatarImageDataUrlChange(next);
                          }}
                        />
                      </div>
                      <div className="rounded-lg border border-border bg-background/60 p-3 space-y-3">
                        <div className="text-xs font-medium text-muted-foreground">
                          Appearance
                          <InfoTip text="Optional Chat Mode presentation hints for this agent. Leaving these at defaults keeps the current chat behavior." />
                        </div>
                        <div className="grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(min(100%,24rem),1fr))]">
                          <div className="grid min-w-0 grid-cols-1 gap-1">
                            <label className="text-xs text-muted-foreground">
                              Avatar frame
                              <InfoTip text="Changes the decorative frame around this agent's avatar in Chat Mode answer bubbles and agent hover cards. It does not change the actual avatar image." />
                            </label>
                            <div className="flex flex-wrap items-center gap-2">
                              <select
                                ref={agentAvatarFrameInputRef}
                                value={agentAvatarFrame}
                                onChange={(e) => setAgentAvatarFrame(e.target.value)}
                                className="min-w-0 flex-1 rounded-md border border-input bg-background px-3 py-2 text-sm"
                              >
                                {AGENT_AVATAR_FRAME_OPTIONS.map((option) => (
                                  <option key={option} value={option}>
                                    {option === 'none' ? 'Default' : option}
                                  </option>
                                ))}
                              </select>
                              <div
                                className={`flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden border border-border/70 bg-muted/70 ${getAvatarFrameClass(agentAvatarFrame)}`}
                                style={{
                                  backgroundColor: agentAvatarColor ? `${agentAvatarColor}18` : undefined,
                                  boxShadow: agentAvatarFrame === 'badge' ? `0 0 0 2px ${agentAppearancePreviewAccentColor}55` : undefined,
                                }}
                                title={`Avatar frame preview: ${agentAvatarFrame === 'none' ? 'Default' : agentAvatarFrame}`}
                              >
                                <AgentAvatarIcon
                                  avatar={agentAvatar}
                                  color={agentAvatarColor || agentAppearancePreviewAccentColor}
                                  imageDataUrl={agentAvatarImageDataUrl}
                                  className={(agentAvatarImageDataUrl || isAgentCharacterAvatar(agentAvatar)) ? 'h-full w-full' : 'h-5 w-5'}
                                />
                              </div>
                            </div>
                          </div>
                          <div className="grid min-w-0 grid-cols-1 gap-1">
                            <label className="text-xs text-muted-foreground">
                              Accent color
                              <InfoTip text="Sets this agent's visual accent color for agent-specific chat UI such as badges, frames, and subtle highlights. It does not affect the model or tools." />
                            </label>
                            <div className="flex flex-wrap items-center gap-2">
                              <input
                                type="color"
                                value={agentAppearancePreviewAccentColor}
                                onChange={(e) => setAgentAppearanceAccentColor(e.target.value)}
                                className="h-9 w-11 shrink-0 rounded-md border border-input bg-background p-1"
                                aria-label="Choose accent color"
                              />
                              <input
                                ref={agentAppearanceAccentColorInputRef}
                                type="text"
                                value={agentAppearanceAccentColor}
                                onChange={(e) => setAgentAppearanceAccentColor(e.target.value)}
                                placeholder="#38bdf8"
                                className="min-w-0 flex-1 rounded-md border border-input bg-background px-3 py-2 text-sm"
                              />
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5 pt-1">
                              {AGENT_ACCENT_SWATCHES.map((color) => {
                                const selected = agentAppearanceAccentColor.trim().toLowerCase() === color.toLowerCase();
                                return (
                                  <button
                                    key={color}
                                    type="button"
                                    className={`flex h-6 w-6 items-center justify-center rounded-full border transition-transform hover:scale-110 focus:outline-none focus:ring-2 focus:ring-ring/50 ${
                                      selected ? 'border-foreground' : 'border-border'
                                    }`}
                                    style={{ backgroundColor: color }}
                                    title={`Use ${color}`}
                                    aria-label={`Use accent color ${color}`}
                                    onClick={() => setAgentAppearanceAccentColor(color)}
                                  >
                                    {selected ? <Check className="h-3.5 w-3.5 text-white drop-shadow" /> : null}
                                  </button>
                                );
                              })}
                              <button
                                type="button"
                                className="ml-1 rounded-md border border-border bg-background px-2 py-1 text-[11px] font-semibold text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                                onClick={() => setAgentAppearanceAccentColor('')}
                              >
                                Default
                              </button>
                            </div>
                          </div>
                          <div className="grid min-w-0 grid-cols-1 gap-1">
                            <label className="text-xs text-muted-foreground">
                              Answer style
                              <InfoTip text="Changes the visual treatment of this agent's answer bubbles where supported. It is appearance-only and does not change the answer content." />
                            </label>
                            <div className="flex flex-wrap items-center gap-2">
                              <select
                                ref={agentAnswerStyleInputRef}
                                value={agentAnswerStyle}
                                onChange={(e) => setAgentAnswerStyle(e.target.value)}
                                className="min-w-0 flex-1 rounded-md border border-input bg-background px-3 py-2 text-sm"
                              >
                                {AGENT_ANSWER_STYLE_OPTIONS.map((option) => (
                                  <option key={option} value={option}>
                                    {option === 'balanced' ? 'Default' : option}
                                  </option>
                                ))}
                              </select>
                              <div
                                className={`w-28 shrink-0 rounded-xl border bg-card text-card-foreground ${getAnswerStylePreviewClass(agentAnswerStyle)}`}
                                style={{
                                  borderColor: `${agentAppearancePreviewAccentColor}55`,
                                  boxShadow: agentAnswerStyle === 'playful' ? `0 10px 28px ${agentAppearancePreviewAccentColor}22` : undefined,
                                }}
                                title={`Answer style preview: ${agentAnswerStyle === 'balanced' ? 'Default' : agentAnswerStyle}`}
                              >
                                <div className="truncate font-semibold">Answer</div>
                                <div className="mt-0.5 h-1 w-16 rounded-full bg-muted-foreground/25" />
                              </div>
                            </div>
                          </div>
                          <div className="grid min-w-0 grid-cols-1 gap-1">
                            <label className="text-xs text-muted-foreground">
                              Chat background
                              <InfoTip text="Chooses the Chat Mode background for this agent. If no background is set, the normal theme background is used. It only changes the chat area background." />
                            </label>
                            <Popover>
                              <PopoverTrigger asChild>
                                <button
                                  type="button"
                                  className="flex min-h-[48px] w-full items-center justify-between gap-3 rounded-md border border-input bg-background px-3 py-2 text-left text-sm transition-colors hover:border-primary/45 hover:bg-muted/40"
                                >
                                  <span className="flex min-w-0 items-center gap-3">
                                    {selectedAgentChatBackground ? (
                                      <img
                                        src={selectedAgentChatBackground.src}
                                        alt=""
                                        className="h-8 w-12 shrink-0 rounded-md border border-border object-cover"
                                      />
                                    ) : (
                                      <span className="h-8 w-12 shrink-0 rounded-md border border-border bg-gradient-to-br from-background via-muted/50 to-background" />
                                    )}
                                    <span className="min-w-0">
                                      <span className="block truncate font-medium text-foreground">
                                        {selectedAgentChatBackground?.label || 'Default theme'}
                                      </span>
                                      <span className="block truncate text-xs text-muted-foreground">
                                        {selectedAgentChatBackground ? 'Agent-specific chat background' : 'Uses the normal dark or light theme background'}
                                      </span>
                                    </span>
                                  </span>
                                  <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" />
                                </button>
                              </PopoverTrigger>
                              <PopoverContent
                                align="start"
                                sideOffset={8}
                                collisionPadding={12}
                                className="w-[420px] overflow-hidden p-0"
                                style={{ maxHeight: 'min(520px, calc(var(--radix-popover-content-available-height) - 8px))' }}
                              >
                                <div className="flex max-h-[inherit] flex-col p-3">
                                  <div className="mb-3 shrink-0">
                                    <div className="text-sm font-semibold text-foreground">Agent chat background</div>
                                    <p className="mt-0.5 text-xs text-muted-foreground">
                                      Choose a background for this agent. The chat bubbles stay unchanged.
                                    </p>
                                  </div>
                                  <div className="min-h-0 overflow-y-auto pr-1">
                                    <div className="grid grid-cols-2 gap-2">
                                      <button
                                        type="button"
                                        onClick={() => setAgentChatBackgroundId(DEFAULT_CHAT_BACKGROUND_ID)}
                                        className={`group relative overflow-hidden rounded-lg border p-2 text-left transition-colors ${
                                          agentChatBackgroundId === DEFAULT_CHAT_BACKGROUND_ID
                                            ? 'border-primary/60 bg-primary/10'
                                            : 'border-border bg-background hover:border-primary/40'
                                        }`}
                                      >
                                        <div className="mb-2 h-20 rounded-md border border-border/70 bg-gradient-to-br from-background via-muted/40 to-background" />
                                        <div className="text-xs font-medium text-foreground">Default theme</div>
                                        <div className="text-[11px] text-muted-foreground">Dark or light theme background</div>
                                        {agentChatBackgroundId === DEFAULT_CHAT_BACKGROUND_ID ? (
                                          <span className="absolute right-2 top-2 rounded-full bg-primary p-1 text-primary-foreground">
                                            <Check className="h-3 w-3" />
                                          </span>
                                        ) : null}
                                      </button>
                                      {CHAT_BACKGROUNDS.map((background) => {
                                        const selected = agentChatBackgroundId === background.id;
                                        return (
                                          <button
                                            key={background.id}
                                            type="button"
                                            onClick={() => setAgentChatBackgroundId(background.id)}
                                            className={`group relative overflow-hidden rounded-lg border p-2 text-left transition-colors ${
                                              selected
                                                ? 'border-primary/60 bg-primary/10'
                                                : 'border-border bg-background hover:border-primary/40'
                                            }`}
                                            title={background.label}
                                          >
                                            <img
                                              src={background.src}
                                              alt={background.label}
                                              className="mb-2 h-20 w-full rounded-md border border-border/70 object-cover transition-transform duration-200 group-hover:scale-[1.02]"
                                              loading="lazy"
                                            />
                                            <div className="truncate text-xs font-medium text-foreground">{background.label}</div>
                                            {selected ? (
                                              <span className="absolute right-2 top-2 rounded-full bg-primary p-1 text-primary-foreground">
                                                <Check className="h-3 w-3" />
                                              </span>
                                            ) : null}
                                          </button>
                                        );
                                      })}
                                    </div>
                                  </div>
                                </div>
                              </PopoverContent>
                            </Popover>
                          </div>
                          <div className="grid min-w-0 grid-cols-1 gap-1">
                            <label className="text-xs text-muted-foreground">
                              Presence animation
                              <InfoTip text="Controls how much animation appears for this agent's factual working states, such as thinking, searching, or writing. Reduced-motion settings still take priority." />
                            </label>
                            <div className="flex flex-wrap items-center gap-2">
                              <select
                                ref={agentPresenceAnimationInputRef}
                                value={agentPresenceAnimation}
                                onChange={(e) => setAgentPresenceAnimation(e.target.value)}
                                className="min-w-0 flex-1 rounded-md border border-input bg-background px-3 py-2 text-sm"
                              >
                                {AGENT_PRESENCE_ANIMATION_OPTIONS.map((option) => (
                                  <option key={option} value={option}>
                                    {option === 'none' ? 'Default' : option}
                                  </option>
                                ))}
                              </select>
                              <div
                                className="flex h-10 w-28 shrink-0 items-center gap-2 rounded-xl border border-border/70 bg-card px-2 text-card-foreground"
                                title={`Presence animation preview: ${agentPresenceAnimation === 'none' ? 'Default' : agentPresenceAnimation}`}
                              >
                                <span
                                  className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-border/60 bg-muted/60 ${getPresenceAnimationPreviewClass(agentPresenceAnimation)}`}
                                  style={{
                                    color: agentAppearancePreviewAccentColor,
                                    boxShadow: agentPresenceAnimation === 'glow' ? `0 0 16px ${agentAppearancePreviewAccentColor}66` : undefined,
                                  }}
                                >
                                  <Sparkles className="h-3 w-3" />
                                </span>
                                <span className="min-w-0 truncate text-[11px] font-semibold">
                                  {agentPresenceAnimation === 'typing' ? 'Typing...' : 'Working'}
                                </span>
                              </div>
                            </div>
                          </div>
                          <div className="grid min-w-0 grid-cols-1 gap-1">
                            <label className="text-xs text-muted-foreground">
                              Agent reactions
                              <InfoTip text="Chooses how many verified reaction badges can appear under this agent's answers. These badges only use confirmed app events, such as sources found, files linked, memory updated, or task done." />
                            </label>
                            <div className="flex flex-wrap items-center gap-2">
                              <select
                                ref={agentReactionModeInputRef}
                                value={agentReactionMode}
                                onChange={(e) => setAgentReactionMode(e.target.value as AgentReactionModeOption)}
                                className="min-w-0 flex-1 rounded-md border border-input bg-background px-3 py-2 text-sm"
                              >
                                {AGENT_REACTION_MODE_OPTIONS.map((option) => (
                                  <option key={option} value={option}>
                                    {option === 'off'
                                      ? 'Off'
                                      : option === 'minimal'
                                        ? 'Minimal'
                                        : option === 'standard'
                                          ? 'Standard'
                                          : 'Playful'}
                                  </option>
                                ))}
                              </select>
                              <div
                                className="flex h-10 w-28 shrink-0 items-center gap-2 rounded-xl border border-border/70 bg-card px-2 text-card-foreground"
                                title={`Agent reactions preview: ${agentReactionMode}`}
                              >
                                <span
                                  className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-border/60 bg-muted/60"
                                  style={{ color: agentAppearancePreviewAccentColor }}
                                >
                                  <Sparkles className="h-3 w-3" />
                                </span>
                                <span className="min-w-0 truncate text-[11px] font-semibold">
                                  {agentReactionMode === 'off' ? 'Hidden' : `${agentReactionMode[0].toUpperCase()}${agentReactionMode.slice(1)}`}
                                </span>
                              </div>
                            </div>
                          </div>
                          <label className="flex items-center gap-2 self-end rounded-md border border-border/60 bg-background px-3 py-2 text-xs text-foreground">
                            <input
                              ref={agentShowAvatarOnAnswersInputRef}
                              type="checkbox"
                              checked={agentShowAvatarOnAnswers}
                              onChange={(e) => setAgentShowAvatarOnAnswers(e.target.checked)}
                            />
                            <span>
                              Show avatar on answers
                              <InfoTip text="Shows this agent's avatar at the top of answer bubbles. If turned off, answers stay more compact and the avatar can be re-enabled from the answer controls." />
                            </span>
                          </label>
                        </div>
                      </div>
                    </div>

                  </div>
                )}
              />
            )}
            {!agentBuilderExpanded && !creatingAgentProfile && (
              <div className="mt-3 space-y-3">
                {agentBuilderStatus && <p role="status" className="text-sm text-success">{agentBuilderStatus}</p>}
              {compatibilityAgentId === workspaceAgent?.id && (chatToolCompatibilityResult || chatToolCompatibilityError) && (
                <div className="rounded-lg border border-border/70 bg-background/70 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="text-sm font-medium text-foreground">Chat tool compatibility check</div>
                      <p className="mt-1 text-xs text-muted-foreground">
                        Full-tool mode remains the default. On-demand tool discovery can be enabled for agents that should start with a smaller core tool set and enable extra toolsets only when needed.
                      </p>
                    </div>
                    {chatToolCompatibilityResult && (
                      <span
                        className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                          chatToolCompatibilityResult.safeToEnable
                            ? 'bg-success/10 text-success'
                            : 'bg-warning/10 text-warning'
                        }`}
                      >
                        Safe to enable: {chatToolCompatibilityResult.safeToEnable ? 'Yes' : 'No'}
                      </span>
                    )}
                  </div>
                  {chatToolCompatibilityError && (
                    <p className="mt-3 text-xs text-destructive">{chatToolCompatibilityError}</p>
                  )}
                  {chatToolCompatibilityResult && (
                    <div className="mt-3 space-y-3">
                      <div className="grid gap-2 text-xs text-muted-foreground sm:grid-cols-2">
                        <div>
                          <span className="font-medium text-foreground">Agent:</span>{' '}
                          {agents.find((agent) => agent.id === chatToolCompatibilityResult.agentId)?.name
                            || chatToolCompatibilityResult.agentId}
                        </div>
                        <div>
                          <span className="font-medium text-foreground">Model:</span>{' '}
                          {formatSelectedModelLabel(chatToolCompatibilityResult.model)}
                        </div>
                        <div>
                          <span className="font-medium text-foreground">Backend:</span>{' '}
                          {chatToolCompatibilityResult.backendAvailable ? 'Available' : 'Not available'}
                        </div>
                        <div>
                          <span className="font-medium text-foreground">Checked:</span>{' '}
                          {formatIsoDateTime(chatToolCompatibilityResult.checkedAt)}
                        </div>
                      </div>
                      <div className="grid gap-2 text-xs text-muted-foreground sm:grid-cols-2">
                        <div>
                          <span className="font-medium text-foreground">Missing capabilities:</span>{' '}
                          {chatToolCompatibilityResult.missingCapabilities.length > 0
                            ? chatToolCompatibilityResult.missingCapabilities.join(', ')
                            : 'None'}
                        </div>
                        <div>
                          <span className="font-medium text-foreground">Missing tools:</span>{' '}
                          {chatToolCompatibilityResult.missingTools.length > 0
                            ? chatToolCompatibilityResult.missingTools.join(', ')
                            : 'None'}
                        </div>
                      </div>
                      <div className="rounded-md border border-border/60 bg-card px-3 py-2 text-xs text-muted-foreground">
                        <span className="font-medium text-foreground">Recommendation:</span>{' '}
                        {chatToolCompatibilityResult.recommendation}
                      </div>
                      <div className="space-y-2">
                        {chatToolCompatibilityResult.cases.map((caseResult) => (
                          <div
                            key={caseResult.id}
                            className="rounded-md border border-border/60 bg-card px-3 py-2"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-2 text-xs font-medium text-foreground">
                                {caseResult.passed ? (
                                  <CheckCircle2 className="h-3.5 w-3.5 text-success" />
                                ) : (
                                  <AlertCircle className="h-3.5 w-3.5 text-warning" />
                                )}
                                {caseResult.label}
                              </div>
                              <span
                                className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                                  caseResult.passed
                                    ? 'bg-success/10 text-success'
                                    : 'bg-warning/10 text-warning'
                                }`}
                              >
                                {caseResult.passed ? 'Pass' : 'Fail'}
                              </span>
                            </div>
                            {caseResult.detail && (
                              <p className="mt-1 text-xs text-muted-foreground">{caseResult.detail}</p>
                            )}
                            {(caseResult.missingCapabilities.length > 0 || caseResult.missingTools.length > 0) && (
                              <p className="mt-1 text-[11px] text-muted-foreground">
                                Missing: {[...caseResult.missingCapabilities, ...caseResult.missingTools].join(', ')}
                              </p>
                            )}
                            {caseResult.recommendation && (
                              <p className="mt-1 text-[11px] text-muted-foreground">
                                {caseResult.recommendation}
                              </p>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
              {!agentFormId && agentError && <p className="text-xs text-destructive">{agentError}</p>}
            </div>

            )}
            {agentBuilderExpanded && (
            <div className="mt-4 space-y-4 rounded-lg border border-border bg-card/80 p-4 sm:p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="font-medium text-foreground">
                    Agent Builder
                    <InfoTip text="Guided setup for a normal saved agent profile. Choose the full editor for detailed settings." />
                  </div>
                  <p className="mt-1 text-sm text-muted-foreground">
                    Create an agent step by step, or clone visible settings from an existing agent.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button size="sm" variant="outline" onClick={() => resetAgentBuilderDraft()}>
                    Reset builder
                  </Button>
                  <Button size="sm" variant="outline" disabled={agentBuilderSaving} onClick={() => {
                    resetAgentForm();
                    setAgentWorkspaceTab('overview');
                    setBuilderPaused(true);
                    setCreatingAgentProfile(true);
                    setAgentBuilderExpanded(false);
                  }}>Full editor</Button>
                  <Button size="sm" variant="outline" disabled={agentBuilderSaving} onClick={() => {
                    setBuilderPaused(true);
                    setAgentBuilderExpanded(false);
                  }}>
                    Back to agents
                  </Button>
                </div>
              </div>
                  <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
                    {AGENT_BUILDER_STEPS.map((step, index) => {
                      const active = index === agentBuilderStepIndex;
                      return (
                        <button
                          key={step.id}
                          type="button"
                          onClick={() => setAgentBuilderStepIndex(index)}
                          className={`min-w-0 rounded-lg border px-3 py-2 text-left transition-colors ${
                            active
                              ? 'border-primary/60 bg-primary/10 text-foreground'
                              : 'border-border/70 bg-background/60 text-muted-foreground hover:border-primary/40 hover:text-foreground'
                          }`}
                        >
                          <div className="text-xs font-semibold uppercase tracking-[0.08em]">
                            {index + 1}. {step.label}
                          </div>
                          <div className="mt-1 break-words text-[11px] leading-snug">{step.description}</div>
                        </button>
                      );
                    })}
                  </div>

                  <div className="rounded-lg border border-border/70 bg-background/60 p-4">
                    <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="text-sm font-medium text-foreground">{agentBuilderCurrentStep.label}</div>
                        <p className="mt-1 text-xs text-muted-foreground">{agentBuilderCurrentStep.description}</p>
                      </div>
                      <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                        Step {agentBuilderStepIndex + 1} of {AGENT_BUILDER_STEPS.length}
                      </span>
                    </div>

                    {agentBuilderCurrentStep.id === 'purpose' && (
                      <div className="grid gap-3">
                        <div className="grid gap-1">
                          <label className="text-xs text-muted-foreground">Start from existing agent</label>
                          <select
                            value={agentBuilderCloneSourceId}
                            onChange={(e) => handleAgentBuilderCloneSourceChange(e.target.value)}
                            className="rounded-md border border-input bg-background px-3 py-2 text-sm"
                          >
                            <option value="">Blank agent</option>
                            {agents.map((agent) => (
                              <option key={agent.id} value={agent.id}>
                                Clone {agent.name}
                              </option>
                            ))}
                          </select>
                          {agentBuilderCloneSource && (
                            <p className="text-xs text-muted-foreground">
                              Cloned agent fields are editable before saving. Connector bindings are shown later but are not rewritten automatically.
                            </p>
                          )}
                        </div>
                        <div className="grid gap-3 sm:grid-cols-2">
                          <div className="grid gap-1">
                            <label className="text-xs text-muted-foreground">Agent name</label>
                            <input
                              ref={agentBuilderNameInputRef}
                              defaultValue={agentBuilderName}
                              onBlur={(e) => setAgentBuilderName(e.target.value)}
                              placeholder="Research Concierge"
                              className="rounded-md border border-input bg-background px-3 py-2 text-sm"
                            />
                          </div>
                          <div className="grid gap-1">
                            <label className="text-xs text-muted-foreground">Role name</label>
                            <input
                              ref={agentBuilderRoleNameInputRef}
                              defaultValue={agentBuilderRoleName}
                              onBlur={(e) => setAgentBuilderRoleName(e.target.value)}
                              placeholder="Planner, Researcher, Developer"
                              className="rounded-md border border-input bg-background px-3 py-2 text-sm"
                            />
                          </div>
                        </div>
                        <div className="grid gap-1">
                          <label className="text-xs text-muted-foreground">Description</label>
                          <input
                            ref={agentBuilderDescriptionInputRef}
                            defaultValue={agentBuilderDescription}
                            onBlur={(e) => setAgentBuilderDescription(e.target.value)}
                            placeholder="What this agent is for"
                            className="rounded-md border border-input bg-background px-3 py-2 text-sm"
                          />
                        </div>
                        <div className="flex gap-2">
                          <div className="grid flex-1 gap-1">
                            <label className="text-xs text-muted-foreground">Workspace folder</label>
                            <input
                              ref={agentBuilderWorkspaceRootInputRef}
                              defaultValue={agentBuilderWorkspaceRoot}
                              onBlur={(e) => setAgentBuilderWorkspaceRoot(e.target.value)}
                              placeholder="Optional default workspace"
                              className="rounded-md border border-input bg-background px-3 py-2 text-sm"
                            />
                          </div>
                          <Button size="sm" variant="outline" type="button" onClick={handleSelectAgentBuilderWorkspace}>
                            Browse
                          </Button>
                        </div>
                        <div className="grid gap-1">
                          <label className="text-xs text-muted-foreground">Persona / system prompt</label>
                          <textarea
                            ref={agentBuilderSystemPromptInputRef}
                            defaultValue={agentBuilderSystemPrompt}
                            onBlur={(e) => setAgentBuilderSystemPrompt(e.target.value)}
                            placeholder="Optional instruction addendum for this agent"
                            className="min-h-[96px] rounded-md border border-input bg-background px-3 py-2 text-sm resize-none"
                          />
                        </div>
                      </div>
                    )}

                    {agentBuilderCurrentStep.id === 'model' && (
                      <div className="grid gap-3">
                        <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border/60 bg-muted/20 px-3 py-2">
                          <div>
                            <div className="text-sm font-medium text-foreground">Model routing</div>
                            <p className="mt-1 text-xs text-muted-foreground">
                              Inherit the global model or pin this agent to a specific provider and model.
                            </p>
                          </div>
                          <label className="flex items-center gap-2 text-xs text-foreground">
                            <input
                              type="checkbox"
                              checked={agentBuilderModelOverrideEnabled}
                              onChange={(e) => {
                                const enabled = e.target.checked;
                                setAgentBuilderModelOverrideEnabled(enabled);
                                if (enabled && !agentBuilderModelId.trim()) {
                                  applyAgentBuilderModelForm(selectedModel ?? AGENT_FALLBACK_MODEL);
                                }
                              }}
                            />
                            Override global model
                          </label>
                        </div>
                        {!agentBuilderModelOverrideEnabled && (
                          <p className="text-xs text-muted-foreground">
                            Using global default: {formatSelectedModelLabel(selectedModel)}
                          </p>
                        )}
                        {agentBuilderModelOverrideEnabled && (
                          <div className="grid gap-3">
                            <div className="grid gap-1">
                              <label className="text-xs text-muted-foreground">Provider</label>
                              <select
                                value={agentBuilderModelProvider}
                                onChange={(e) => handleAgentBuilderModelProviderChange(e.target.value as ProviderType)}
                                className="rounded-md border border-input bg-background px-3 py-2 text-sm"
                              >
                                {modelProviders
                                  .filter((entry) => entry.id !== 'ollama')
                                  .map((entry) => (
                                    <option key={entry.id} value={entry.id}>
                                      {entry.name}
                                    </option>
                                  ))}
                                {!modelProviders.some((entry) => entry.id === agentBuilderModelProvider)
                                  && agentBuilderModelProvider !== 'ollama'
                                  && agentBuilderModelProvider !== 'custom' && (
                                    <option value={agentBuilderModelProvider}>{agentBuilderModelProvider}</option>
                                  )}
                                <option value="ollama">Ollama</option>
                                <option value="custom">Custom (manual)</option>
                              </select>
                            </div>
                            {agentBuilderModelProvider !== 'ollama'
                              && (modelProviders.find((entry) => entry.id === agentBuilderModelProvider)?.models?.length ?? 0) > 0 && (
                              <div className="grid gap-1">
                                <label className="text-xs text-muted-foreground">Model</label>
                                <select
                                  value={agentBuilderModelId}
                                  onChange={(e) => setAgentBuilderModelId(e.target.value)}
                                  className="rounded-md border border-input bg-background px-3 py-2 text-sm"
                                >
                                  {(modelProviders.find((entry) => entry.id === agentBuilderModelProvider)?.models ?? []).map((model) => (
                                    <option key={model.fullId} value={model.fullId}>
                                      {settingsModelLabel(model)}
                                    </option>
                                  ))}
                                </select>
                              </div>
                            )}
                            {(agentBuilderModelProvider === 'custom'
                              || (agentBuilderModelProvider !== 'ollama'
                                && (modelProviders.find((entry) => entry.id === agentBuilderModelProvider)?.models?.length ?? 0) === 0)) && (
                              <div className="grid gap-1">
                                <label className="text-xs text-muted-foreground">Model ID</label>
                                <input
                                  ref={agentBuilderModelIdInputRef}
                                  defaultValue={agentBuilderModelId}
                                  onBlur={(e) => setAgentBuilderModelId(e.target.value)}
                                  placeholder="provider/model-name"
                                  className="rounded-md border border-input bg-background px-3 py-2 text-sm"
                                />
                              </div>
                            )}
                            {agentBuilderModelProvider === 'ollama' && (
                              <>
                                <div className="grid gap-1">
                                  <label className="text-xs text-muted-foreground">Ollama model</label>
                                  {ollamaModels.length > 0 ? (
                                    <select
                                      value={agentBuilderModelId.replace(/^ollama\//, '')}
                                      onChange={(e) => setAgentBuilderModelId(`ollama/${e.target.value}`)}
                                      className="rounded-md border border-input bg-background px-3 py-2 text-sm"
                                    >
                                      {ollamaModels.map((model) => (
                                        <option key={model.id} value={model.id}>
                                          {settingsModelLabel(model)}
                                        </option>
                                      ))}
                                    </select>
                                  ) : (
                                    <input
                                      ref={agentBuilderModelIdInputRef}
                                      defaultValue={agentBuilderModelId.replace(/^ollama\//, '')}
                                      onBlur={(e) => setAgentBuilderModelId(e.target.value)}
                                      placeholder="llama3.1:8b"
                                      className="rounded-md border border-input bg-background px-3 py-2 text-sm"
                                    />
                                  )}
                                </div>
                                <div className="grid gap-1">
                                  <label className="text-xs text-muted-foreground">Ollama base URL</label>
                                  <input
                                    ref={agentBuilderModelBaseUrlInputRef}
                                    defaultValue={agentBuilderModelBaseUrl}
                                    onBlur={(e) => setAgentBuilderModelBaseUrl(e.target.value)}
                                    placeholder={ollamaUrl || 'http://localhost:11434'}
                                    className="rounded-md border border-input bg-background px-3 py-2 text-sm"
                                  />
                                </div>
                              </>
                            )}
                            {(agentBuilderModelProvider === 'custom'
                              || (agentBuilderModelProvider !== 'ollama'
                                && Boolean(modelProviders.find((entry) => entry.id === agentBuilderModelProvider)?.baseUrl))) && (
                              <div className="grid gap-1">
                                <label className="text-xs text-muted-foreground">Base URL</label>
                                <input
                                  ref={agentBuilderModelBaseUrlInputRef}
                                  defaultValue={agentBuilderModelBaseUrl}
                                  onBlur={(e) => setAgentBuilderModelBaseUrl(e.target.value)}
                                  placeholder="https://api.example.com"
                                  className="rounded-md border border-input bg-background px-3 py-2 text-sm"
                                />
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    )}

                    {agentBuilderCurrentStep.id === 'tools' && (
                      <div className="grid gap-3">
                        <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border/60 bg-muted/20 px-3 py-2">
                          <div>
                            <div className="text-sm font-medium text-foreground">On-demand discovery</div>
                            <p className="mt-1 text-xs text-muted-foreground">
                              Start small and let the agent enable additional formal toolsets when task intent requires them.
                            </p>
                          </div>
                          <label className="flex items-center gap-2 text-xs text-foreground">
                            <input
                              type="checkbox"
                              checked={agentBuilderDeferredToolDiscoveryEnabled}
                              onChange={(e) => setAgentBuilderDeferredToolDiscoveryEnabled(e.target.checked)}
                            />
                            Use on-demand discovery
                          </label>
                        </div>
                        <AgentToolsetPicker ids={agentBuilderToolsetIds} onChange={setAgentBuilderToolsetIds} />
                      </div>
                    )}

                    {agentBuilderCurrentStep.id === 'memory' && (
                      <div className="grid gap-3">
                        <div className="grid gap-3 sm:grid-cols-2">
                          <div className="grid gap-1">
                            <label className="text-xs text-muted-foreground">Memory writes</label>
                            <select
                              value={agentBuilderMemoryWriteMode}
                              onChange={(e) => setAgentBuilderMemoryWriteMode(e.target.value as 'automatic' | 'approval' | 'off')}
                              className="rounded-md border border-input bg-background px-3 py-2 text-sm"
                            >
                              <option value="automatic">Automatic</option>
                              <option value="approval">Ask first</option>
                              <option value="off">Off</option>
                            </select>
                          </div>
                          <div className="grid gap-1">
                            <label className="text-xs text-muted-foreground">Skill learning</label>
                            <select
                              value={agentBuilderSkillAutomationMode}
                              onChange={(e) => setAgentBuilderSkillAutomationMode(e.target.value as 'automatic' | 'approval' | 'off')}
                              className="rounded-md border border-input bg-background px-3 py-2 text-sm"
                            >
                              <option value="automatic">Automatic</option>
                              <option value="approval">Ask first</option>
                              <option value="off">Off</option>
                            </select>
                          </div>
                        </div>
                        <ChatRecallSelect value={agentBuilderChatRecallMode} onChange={setAgentBuilderChatRecallMode} />
                        <label className="flex items-center gap-2 rounded-md border border-border/60 bg-background px-3 py-2 text-xs text-foreground">
                          <input
                            type="checkbox"
                            checked={agentBuilderMemoryNotificationsEnabled}
                            onChange={(e) => setAgentBuilderMemoryNotificationsEnabled(e.target.checked)}
                          />
                          Show memory update notifications in task activity
                        </label>
                        <label className="flex items-center gap-2 rounded-md border border-border/60 bg-background px-3 py-2 text-xs text-foreground">
                          <input
                            type="checkbox"
                            checked={agentBuilderLoopEnabled}
                            onChange={(e) => setAgentBuilderLoopEnabled(e.target.checked)}
                          />
                          Enable Active Automation Mode for multi-step autonomous loops
                        </label>
                      </div>
                    )}

                    {agentBuilderCurrentStep.id === 'connectors' && (
                      <div className="grid gap-3">
                        <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border/60 bg-muted/20 px-3 py-2">
                          <div>
                            <div className="text-sm font-medium text-foreground">Always-on availability</div>
                            <p className="mt-1 text-xs text-muted-foreground">
                              Connector and schedule enablement still stays in their own settings.
                            </p>
                          </div>
                          <label className="flex items-center gap-2 text-xs text-foreground">
                            <input
                              type="checkbox"
                              checked={agentBuilderAlwaysOnEnabled}
                              onChange={(e) => setAgentBuilderAlwaysOnEnabled(e.target.checked)}
                            />
                            Enable always-on
                          </label>
                        </div>
                        {agentBuilderConnectorSummaries.length === 0 ? (
                          <p className="text-xs text-muted-foreground">
                            No configured connector bindings are visible. Add or bind connectors in the Messaging Connector Extensions or App Connector Extensions sections.
                          </p>
                        ) : (
                          <div className="space-y-2">
                            {agentBuilderConnectorSummaries.slice(0, 8).map((connector) => (
                              <div key={connector.key} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border/60 bg-background/70 px-3 py-2 text-xs">
                                <div>
                                  <span className="font-medium text-foreground">{connector.name}</span>
                                  <span className="text-muted-foreground"> • bound to {connector.boundAgentName}</span>
                                </div>
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className={`rounded-full px-2 py-0.5 ${connector.enabled ? 'bg-success/10 text-success' : 'bg-muted text-muted-foreground'}`}>
                                    {connector.enabled ? 'Enabled' : 'Disabled'}
                                  </span>
                                  <span className={`rounded-full px-2 py-0.5 ${connector.running ? 'bg-success/10 text-success' : 'bg-muted text-muted-foreground'}`}>
                                    {connector.running ? 'Running' : connector.configured ? 'Configured' : 'Needs setup'}
                                  </span>
                                </div>
                                {connector.lastError && (
                                  <div className="w-full text-[11px] text-warning">{connector.lastError}</div>
                                )}
                              </div>
                            ))}
                            {agentBuilderConnectorSummaries.length > 8 && (
                              <p className="text-xs text-muted-foreground">
                                Showing 8 of {agentBuilderConnectorSummaries.length} configured connector entries.
                              </p>
                            )}
                          </div>
                        )}
                      </div>
                    )}

                    {agentBuilderCurrentStep.id === 'subagents' && (
                      <div className="grid gap-3">
                        <label className="flex items-center justify-between gap-3 rounded-md border border-border/60 bg-muted/20 px-3 py-2 text-sm text-foreground">
                          <span>
                            Enable helper subagents
                            <span className="mt-1 block text-xs text-muted-foreground">
                              Allows this agent to delegate bounded work to other saved agents.
                            </span>
                          </span>
                          <input
                            type="checkbox"
                            checked={agentBuilderSubagentsEnabled}
                            onChange={(e) => setAgentBuilderSubagentsEnabled(e.target.checked)}
                          />
                        </label>
                        {agentBuilderSubagentsEnabled ? (
                          <div className="grid gap-3 sm:grid-cols-2">
                            <label className="flex items-center gap-2 text-sm sm:col-span-2">
                              <input type="checkbox" checked={builderUseParentModel}
                                onChange={event => setBuilderUseParentModel(event.target.checked)} />
                              Use parent agent's model
                            </label>
                            <div className="grid gap-1">
                              <label className="text-xs text-muted-foreground">Max child agents</label>
                              <input
                                type="number"
                                min={1}
                                max={12}
                                ref={agentBuilderSubagentMaxChildrenInputRef}
                                defaultValue={agentBuilderSubagentMaxChildren}
                                onBlur={(e) => setAgentBuilderSubagentMaxChildren(e.target.value)}
                                className="rounded-md border border-input bg-background px-3 py-2 text-sm"
                              />
                            </div>
                            <div className="grid gap-1">
                              <label className="text-xs text-muted-foreground">Max depth</label>
                              <input
                                type="number"
                                min={1}
                                max={4}
                                ref={agentBuilderSubagentMaxDepthInputRef}
                                defaultValue={agentBuilderSubagentMaxDepth}
                                onBlur={(e) => setAgentBuilderSubagentMaxDepth(e.target.value)}
                                className="rounded-md border border-input bg-background px-3 py-2 text-sm"
                              />
                            </div>
                            <div className="grid gap-1 sm:col-span-2">
                              <label className="text-xs text-muted-foreground">Allowed agent IDs</label>
                              <input
                                ref={agentBuilderSubagentAllowedAgentIdsInputRef}
                                defaultValue={agentBuilderSubagentAllowedAgentIds}
                                onBlur={(e) => setAgentBuilderSubagentAllowedAgentIds(e.target.value)}
                                placeholder="Leave blank to allow any saved agent"
                                className="rounded-md border border-input bg-background px-3 py-2 text-sm"
                              />
                            </div>
                          </div>
                        ) : (
                          <p className="text-xs text-muted-foreground">
                            Subagent delegation disabled.
                          </p>
                        )}
                      </div>
                    )}

                    {agentBuilderCurrentStep.id === 'appearance' && (
                      <div className="grid gap-3">
                        <div className="grid gap-1">
                          <label className="text-xs text-muted-foreground">Avatar</label>
                          <AgentAvatarPicker
                            selectedAvatar={agentBuilderAvatar}
                            selectedColor={agentBuilderAvatarColor}
                            selectedImageDataUrl={agentBuilderAvatarImageDataUrl}
                            onAvatarChange={setAgentBuilderAvatar}
                            onColorChange={setAgentBuilderAvatarColor}
                            onImageDataUrlChange={setAgentBuilderAvatarImageDataUrl}
                          />
                        </div>
                        <div className="grid gap-3 sm:grid-cols-2">
                          <div className="grid gap-1">
                            <label className="text-xs text-muted-foreground">Avatar frame</label>
                            <select
                              value={agentBuilderAvatarFrame}
                              onChange={(e) => setAgentBuilderAvatarFrame(e.target.value)}
                              className="rounded-md border border-input bg-background px-3 py-2 text-sm"
                            >
                              {AGENT_AVATAR_FRAME_OPTIONS.map((option) => (
                                <option key={option} value={option}>
                                  {option === 'none' ? 'Default' : option}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div className="grid gap-1">
                            <label className="text-xs text-muted-foreground">Accent color</label>
                            <div className="flex items-center gap-2">
                              <input
                                type="color"
                                value={agentBuilderAppearancePreviewAccentColor}
                                onChange={(e) => syncAgentBuilderTextFields({ appearanceAccentColor: e.target.value })}
                                className="h-9 w-11 shrink-0 rounded-md border border-input bg-background p-1"
                              />
                              <input
                                ref={agentBuilderAppearanceAccentColorInputRef}
                                defaultValue={agentBuilderAppearanceAccentColor}
                                onBlur={(e) => setAgentBuilderAppearanceAccentColor(e.target.value)}
                                placeholder="#38bdf8"
                                className="min-w-0 flex-1 rounded-md border border-input bg-background px-3 py-2 text-sm"
                              />
                            </div>
                          </div>
                          <div className="grid gap-1">
                            <label className="text-xs text-muted-foreground">Answer style</label>
                            <select
                              value={agentBuilderAnswerStyle}
                              onChange={(e) => setAgentBuilderAnswerStyle(e.target.value)}
                              className="rounded-md border border-input bg-background px-3 py-2 text-sm"
                            >
                              {AGENT_ANSWER_STYLE_OPTIONS.map((option) => (
                                <option key={option} value={option}>
                                  {option === 'balanced' ? 'Default' : option}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div className="grid gap-1">
                            <label className="text-xs text-muted-foreground">Presence animation</label>
                            <select
                              value={agentBuilderPresenceAnimation}
                              onChange={(e) => setAgentBuilderPresenceAnimation(e.target.value)}
                              className="rounded-md border border-input bg-background px-3 py-2 text-sm"
                            >
                              {AGENT_PRESENCE_ANIMATION_OPTIONS.map((option) => (
                                <option key={option} value={option}>
                                  {option === 'none' ? 'Default' : option}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div className="grid gap-1">
                            <label className="text-xs text-muted-foreground">Agent reactions</label>
                            <select
                              value={agentBuilderReactionMode}
                              onChange={(e) => setAgentBuilderReactionMode(e.target.value as AgentReactionModeOption)}
                              className="rounded-md border border-input bg-background px-3 py-2 text-sm"
                            >
                              {AGENT_REACTION_MODE_OPTIONS.map((option) => (
                                <option key={option} value={option}>
                                  {option === 'off'
                                    ? 'Off'
                                    : option === 'minimal'
                                      ? 'Minimal'
                                      : option === 'standard'
                                        ? 'Standard'
                                        : 'Playful'}
                                </option>
                              ))}
                            </select>
                          </div>
                          <label className="flex items-center gap-2 self-end rounded-md border border-border/60 bg-background px-3 py-2 text-xs text-foreground">
                            <input
                              type="checkbox"
                              checked={agentBuilderShowAvatarOnAnswers}
                              onChange={(e) => setAgentBuilderShowAvatarOnAnswers(e.target.checked)}
                            />
                            Show avatar on answers
                          </label>
                        </div>
                      </div>
                    )}

                    {agentBuilderCurrentStep.id === 'test' && (
                      <div className="grid gap-3">
                        <div className="grid gap-2">
                          {agentBuilderReadinessItems.map((item) => (
                            <div key={item.id} className="rounded-md border border-border/60 bg-background px-3 py-2">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="text-sm font-medium text-foreground">{item.title}</div>
                                <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${getAgentBuilderReadinessBadgeClass(item.status)}`}>
                                  {item.status === 'ok' ? 'Ready' : item.status === 'warning' ? 'Needs attention' : 'Info'}
                                </span>
                              </div>
                              <p className="mt-1 text-xs text-muted-foreground">{item.detail}</p>
                            </div>
                          ))}
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => void handleRunAgentBuilderReadinessCheck()}
                            disabled={agentBuilderReadinessRunning}
                          >
                            {agentBuilderReadinessRunning ? 'Checking...' : 'Run Chat tool compatibility check'}
                          </Button>
                          <span className="text-xs text-muted-foreground">
                            Uses the existing local compatibility proof and saved provider status only.
                          </span>
                        </div>
                        {agentBuilderReadinessError && (
                          <p className="text-xs text-destructive">{agentBuilderReadinessError}</p>
                        )}
                        {agentBuilderReadinessResult && (
                          <div className="rounded-md border border-border/60 bg-card px-3 py-2 text-xs text-muted-foreground">
                            <div className="font-medium text-foreground">
                              Safe to enable: {agentBuilderReadinessResult.safeToEnable ? 'Yes' : 'No'}
                            </div>
                            <div className="mt-1">Backend: {agentBuilderReadinessResult.backendAvailable ? 'Available' : 'Not available'}</div>
                            <div className="mt-1">Checked: {formatIsoDateTime(agentBuilderReadinessResult.checkedAt)}</div>
                            <div className="mt-1">{agentBuilderReadinessResult.recommendation}</div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setAgentBuilderStepIndex((prev) => Math.max(0, prev - 1))}
                        disabled={agentBuilderStepIndex === 0 || agentBuilderSaving}
                      >
                        Previous
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setAgentBuilderStepIndex((prev) => Math.min(AGENT_BUILDER_STEPS.length - 1, prev + 1))}
                        disabled={agentBuilderStepIndex === AGENT_BUILDER_STEPS.length - 1 || agentBuilderSaving}
                      >
                        Next
                      </Button>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {agentBuilderStatus && <span className="text-xs text-success">{agentBuilderStatus}</span>}
                      {agentBuilderError && <span className="text-xs text-destructive">{agentBuilderError}</span>}
                      <Button onClick={() => void handleSaveAgentBuilder()} disabled={agentBuilderSaving}>
                        {agentBuilderSaving ? 'Creating...' : 'Create agent'}
                      </Button>
                    </div>
                  </div>
            </div>
            )}

            <div className="mt-4 rounded-lg border border-border bg-card p-5 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="font-medium text-foreground">Settings Assistants</div>
                  <p className="mt-1 text-sm text-muted-foreground">
                    Configure model routing for in-settings assistants. Currently used by Skill Assistant and reused by future assistants.
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => openSkillAssistantDialog({ mode: 'general' })}
                >
                  Open Skill Assistant
                </Button>
              </div>

              <div className="rounded-lg border border-border/70 bg-background/70 p-3 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="text-xs text-muted-foreground">
                      Assistant model routing
                      <InfoTip text="Choose which model settings assistants use. Disable override to use the global model." />
                    </label>
                    <span className={`rounded-full px-2 py-0.5 text-[11px] ${
                      skillAssistantModelHasUnsavedChanges
                        ? 'bg-warning/10 text-warning'
                        : 'bg-success/10 text-success'
                    }`}>
                      {skillAssistantModelHasUnsavedChanges ? 'Unsaved changes' : 'Saved'}
                    </span>
                  </div>
                  <label className="flex items-center gap-2 text-xs text-foreground">
                    <input
                      type="checkbox"
                      checked={skillAssistantModelOverrideEnabled}
                      onChange={(e) => {
                        const enabled = e.target.checked;
                        setSkillAssistantModelOverrideEnabled(enabled);
                        if (enabled && !readSkillAssistantModelTextFields().modelId.trim()) {
                          applySkillAssistantModelForm(selectedModel ?? AGENT_FALLBACK_MODEL);
                        }
                      }}
                    />
                    Override global model
                  </label>
                </div>
                {!skillAssistantModelOverrideEnabled && (
                  <p className="text-xs text-muted-foreground">
                    Using global default: {formatSelectedModelLabel(selectedModel)}
                  </p>
                )}
                {skillAssistantModelOverrideEnabled && (
                  <div className="grid gap-3">
                    <div className="grid gap-1">
                      <label className="text-xs text-muted-foreground">Provider</label>
                      <select
                        value={skillAssistantModelProvider}
                        onChange={(e) => handleSkillAssistantModelProviderChange(e.target.value as ProviderType)}
                        className="rounded-md border border-input bg-background px-3 py-2 text-sm"
                      >
                        {modelProviders
                          .filter((entry) => entry.id !== 'ollama')
                          .map((entry) => (
                            <option key={entry.id} value={entry.id}>
                              {entry.name}
                            </option>
                          ))}
                        <option value="ollama">Ollama</option>
                        <option value="custom">Custom (manual)</option>
                      </select>
                    </div>
                    {skillAssistantModelProvider !== 'ollama'
                      && (modelProviders.find((entry) => entry.id === skillAssistantModelProvider)?.models?.length ?? 0) > 0 && (
                      <div className="grid gap-1">
                        <label className="text-xs text-muted-foreground">Model</label>
                        <select
                          value={skillAssistantModelId}
                          onChange={(e) => setSkillAssistantModelId(e.target.value)}
                          className="rounded-md border border-input bg-background px-3 py-2 text-sm"
                        >
                          {(modelProviders.find((entry) => entry.id === skillAssistantModelProvider)?.models ?? []).map((model) => (
                            <option key={model.fullId} value={model.fullId}>
                              {settingsModelLabel(model)}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                    {(skillAssistantModelProvider === 'custom'
                      || (skillAssistantModelProvider !== 'ollama'
                        && (modelProviders.find((entry) => entry.id === skillAssistantModelProvider)?.models?.length ?? 0) === 0)) && (
                      <div className="grid gap-1">
                        <label className="text-xs text-muted-foreground">Model ID</label>
                        <input
                          type="text"
                          ref={skillAssistantModelIdInputRef}
                          defaultValue={skillAssistantModelId}
                          onBlur={(e) => setSkillAssistantModelId(e.target.value)}
                          placeholder="provider/model-name"
                          className="rounded-md border border-input bg-background px-3 py-2 text-sm"
                        />
                      </div>
                    )}
                    {skillAssistantModelProvider === 'ollama' && (
                      <div className="grid gap-1">
                        <label className="text-xs text-muted-foreground">Ollama model</label>
                        {ollamaModels.length > 0 ? (
                          <select
                            value={skillAssistantModelId.replace(/^ollama\//, '')}
                            onChange={(e) => setSkillAssistantModelId(`ollama/${e.target.value}`)}
                            className="rounded-md border border-input bg-background px-3 py-2 text-sm"
                          >
                            {ollamaModels.map((model) => (
                              <option key={model.id} value={model.id}>
                                {settingsModelLabel(model)}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <input
                            type="text"
                            ref={skillAssistantModelIdInputRef}
                            defaultValue={skillAssistantModelId.replace(/^ollama\//, '')}
                            onBlur={(e) => setSkillAssistantModelId(e.target.value)}
                            placeholder="llama3.1:8b"
                            className="rounded-md border border-input bg-background px-3 py-2 text-sm"
                          />
                        )}
                      </div>
                    )}
                    {(skillAssistantModelProvider === 'custom'
                      || skillAssistantModelProvider === 'ollama'
                      || Boolean(modelProviders.find((entry) => entry.id === skillAssistantModelProvider)?.baseUrl)) && (
                      <div className="grid gap-1">
                        <label className="text-xs text-muted-foreground">Base URL (optional)</label>
                        <input
                          type="text"
                          ref={skillAssistantModelBaseUrlInputRef}
                          defaultValue={skillAssistantModelBaseUrl}
                          onBlur={(e) => setSkillAssistantModelBaseUrl(e.target.value)}
                          placeholder={skillAssistantModelProvider === 'ollama' ? (ollamaUrl || 'http://localhost:11434') : 'https://api.example.com/v1'}
                          className="rounded-md border border-input bg-background px-3 py-2 text-sm"
                        />
                      </div>
                    )}
                  </div>
                )}
                <div className="flex items-center gap-2">
                  <ButtonTip text="Restore only the Skill Assistant model routing section to its saved values. This does not reset other Settings sections.">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => revertSkillAssistantModelChanges()}
                      disabled={skillAssistantModelSaving || !skillAssistantModelHasUnsavedChanges}
                    >
                      Revert changes
                    </Button>
                  </ButtonTip>
                  <Button size="sm" onClick={() => void handleSaveSkillAssistantModel()} disabled={skillAssistantModelSaving}>
                    {skillAssistantModelSaving ? 'Saving...' : 'Save assistant model'}
                  </Button>
                  {skillAssistantModelStatus && (
                    <span className="text-xs text-success">{skillAssistantModelStatus}</span>
                  )}
                </div>
                {skillAssistantModelError && (
                  <p className="text-xs text-destructive">{skillAssistantModelError}</p>
                )}
              </div>
            </div>

            </>
            )} />
          </section>

          <section>
            <h2 className="mb-4 text-base font-medium text-foreground">
              Startup
              <InfoTip text="Control whether Open Deskmate launches on login or keeps running in the background. No extra installs required." />
            </h2>
            <SettingsPanel render={() => (
            <div className="rounded-lg border border-border bg-card p-5 space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex-1">
                  <div className="font-medium text-foreground">Run in background</div>
                  <p className="mt-1.5 text-sm text-muted-foreground leading-relaxed">
                    Close the window but keep tasks running in the system tray.
                  </p>
                </div>
                <div className="ml-4">
                  <ButtonTip text="Keep the app running after closing the window.">
                    <button
                      onClick={handleRunInBackgroundToggle}
                      disabled={startupSaving}
                      className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors duration-200 ease-accomplish ${
                        runInBackground ? 'bg-primary' : 'bg-muted'
                      }`}
                    >
                      <span
                        className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-sm transition-transform duration-200 ease-accomplish ${
                          runInBackground ? 'translate-x-6' : 'translate-x-1'
                        }`}
                      />
                    </button>
                  </ButtonTip>
                </div>
              </div>
              <div className="flex items-center justify-between">
                <div className="flex-1">
                  <div className="font-medium text-foreground">Launch at login</div>
                  <p className="mt-1.5 text-sm text-muted-foreground leading-relaxed">
                    Start Open Deskmate automatically when you sign in.
                  </p>
                </div>
                <div className="ml-4">
                  <ButtonTip text="Start Open Deskmate automatically when you sign in.">
                    <button
                      onClick={handleLaunchAtLoginToggle}
                      disabled={startupSaving}
                      className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors duration-200 ease-accomplish ${
                        launchAtLogin ? 'bg-primary' : 'bg-muted'
                      }`}
                    >
                      <span
                        className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-sm transition-transform duration-200 ease-accomplish ${
                          launchAtLogin ? 'translate-x-6' : 'translate-x-1'
                        }`}
                      />
                    </button>
                  </ButtonTip>
                </div>
              </div>
              {startupSaving && (
                <p className="text-xs text-muted-foreground">Saving startup settings…</p>
              )}
            </div>
            )} />
          </section>

          <section>
            <h2 className="mb-4 text-base font-medium text-foreground">
              Build Mode Safety
              <InfoTip text="Choose how Build Mode handles proposed code changes after AI runs." />
            </h2>
            <SettingsPanel render={() => (
            <div className="rounded-lg border border-border bg-card p-5 space-y-3">
              <BuildBudgetDefaults agent={activeAgentId ?? undefined} name={activeAgent?.name} />
              <label className="flex items-start gap-2 rounded-md border border-border/60 bg-background/70 p-3">
                <input
                  type="radio"
                  className="mt-0.5"
                  checked={buildDiffEnforcementMode === 'auto-apply'}
                  onChange={() => void handleBuildDiffEnforcementModeChange('auto-apply')}
                  disabled={buildDiffEnforcementSaving}
                />
                <div className="min-w-0">
                  <div className="text-sm font-medium text-foreground">Full Auto-Apply (No Approval Needed)</div>
                  <div className="text-xs text-muted-foreground">Accept everything automatically. Fastest workflow, lowest safety.</div>
                </div>
              </label>

              <label className="flex items-start gap-2 rounded-md border border-border/60 bg-background/70 p-3">
                <input
                  type="radio"
                  className="mt-0.5"
                  checked={buildDiffEnforcementMode === 'preview-only'}
                  onChange={() => void handleBuildDiffEnforcementModeChange('preview-only')}
                  disabled={buildDiffEnforcementSaving}
                />
                <div className="min-w-0">
                  <div className="text-sm font-medium text-foreground">Preview Only (No Approval Needed)</div>
                  <div className="text-xs text-muted-foreground">Show synthetic before/after diff, but do not block changes.</div>
                </div>
              </label>

              <label className="flex items-start gap-2 rounded-md border border-border/60 bg-background/70 p-3">
                <input
                  type="radio"
                  className="mt-0.5"
                  checked={buildDiffEnforcementMode === 'approval'}
                  onChange={() => void handleBuildDiffEnforcementModeChange('approval')}
                  disabled={buildDiffEnforcementSaving}
                />
                <div className="min-w-0">
                  <div className="text-sm font-medium text-foreground">Approval Mode (Safe Mode)</div>
                  <div className="text-xs text-muted-foreground">Changes stay pending until you approve or reject them.</div>
                </div>
              </label>

              {buildDiffEnforcementSaving ? (
                <p className="text-xs text-muted-foreground">Saving Build Mode safety mode…</p>
              ) : null}
            </div>
            )} />
          </section>

          <section>
            <h2 className="mb-4 text-base font-medium text-foreground">
              Execution Profiles
              <InfoTip text="Foundation for choosing where tasks run. This release stores non-secret local, SSH, Docker, and cloud worker metadata only; actual task execution remains local." />
            </h2>
            <SettingsPanel render={() => (
            <div className="rounded-lg border border-border bg-card p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="font-medium text-foreground">Profiles</div>
                  <p className="mt-1.5 text-sm text-muted-foreground leading-relaxed">
                    Save reusable execution targets without passwords, tokens, or private keys. Remote runners are placeholders in this v1 foundation.
                  </p>
                </div>
                <Button size="sm" variant="outline" onClick={resetExecutionProfileForm}>
                  New profile
                </Button>
              </div>

              {executionProfilesError && (
                <div className="rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">
                  {executionProfilesError}
                </div>
              )}
              {executionProfilesStatus && !executionProfilesError && (
                <div className="rounded-md bg-success/10 px-3 py-2 text-xs text-success">
                  {executionProfilesStatus}
                </div>
              )}

              <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(320px,420px)]">
                <div className="space-y-2">
                  {executionProfilesLoading ? (
                    <div className="text-sm text-muted-foreground">Loading profiles...</div>
                  ) : executionProfiles.length === 0 ? (
                    <div className="rounded-md border border-dashed border-border/70 px-3 py-4 text-sm text-muted-foreground">
                      No execution profiles found.
                    </div>
                  ) : (
                    executionProfiles.map((profile) => (
                      <div
                        key={profile.id}
                        className={`rounded-md border border-border/70 bg-background/70 p-3 ${profile.archived ? 'opacity-65' : ''}`}
                      >
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-medium text-foreground">{profile.name}</span>
                              <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
                                {EXECUTION_PROFILE_KIND_LABELS[profile.kind]}
                              </span>
                              {profile.id === executionProfilesDefaultId && (
                                <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-medium text-primary">
                                  Default
                                </span>
                              )}
                              {profile.archived && (
                                <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
                                  Archived
                                </span>
                              )}
                            </div>
                            <div className="mt-1 text-xs text-muted-foreground">
                              {describeExecutionProfile(profile)}
                            </div>
                            <div className="mt-1 text-xs text-muted-foreground">
                              Health: {profile.health.status.replace(/_/g, ' ')} - {profile.health.message}
                            </div>
                          </div>
                          <div className="flex shrink-0 items-center gap-2">
                            <Button size="sm" variant="outline" onClick={() => editExecutionProfile(profile)}>
                              Edit
                            </Button>
                            {profile.archived ? (
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => handleArchiveExecutionProfile(profile, false)}
                                disabled={executionProfilesSaving}
                              >
                                Restore
                              </Button>
                            ) : (
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => handleArchiveExecutionProfile(profile, true)}
                                disabled={executionProfilesSaving || profile.id === executionProfilesDefaultId}
                              >
                                Archive
                              </Button>
                            )}
                          </div>
                        </div>
                      </div>
                    ))
                  )}
                </div>

                <div className="space-y-3 rounded-md border border-border/70 bg-background/70 p-3">
                  <div>
                    <div className="text-sm font-medium text-foreground">
                      {executionProfileFormId ? 'Edit profile' : 'Create profile'}
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">
                      Connection secrets are intentionally omitted from this form.
                    </p>
                  </div>

                  <div className="grid gap-2">
                    <label className="text-xs text-muted-foreground">Name</label>
                    <input
                      type="text"
                      value={executionProfileName}
                      onChange={(e) => setExecutionProfileName(e.target.value)}
                      className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                      placeholder="e.g. Staging SSH"
                    />
                  </div>

                  <div className="grid gap-2">
                    <label className="text-xs text-muted-foreground">Kind</label>
                    <select
                      value={executionProfileKind}
                      onChange={(e) => setExecutionProfileKind(e.target.value as ExecutionProfileKind)}
                      disabled={executionProfileFormId === 'local-windows'}
                      className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                    >
                      {EXECUTION_PROFILE_KIND_OPTIONS.map((option) => (
                        <option key={option.kind} value={option.kind}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                    <div className="text-[11px] text-muted-foreground">
                      {EXECUTION_PROFILE_KIND_OPTIONS.find((option) => option.kind === executionProfileKind)?.description}
                    </div>
                  </div>

                  <div className="grid gap-2">
                    <label className="text-xs text-muted-foreground">Workspace root override</label>
                    <input
                      type="text"
                      value={executionProfileWorkspaceRoot}
                      onChange={(e) => setExecutionProfileWorkspaceRoot(e.target.value)}
                      className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                      placeholder="Optional path"
                    />
                  </div>

                  {executionProfileKind === 'local_windows' && (
                    <div className="grid gap-2">
                      <label className="text-xs text-muted-foreground">Shell</label>
                      <select
                        value={executionProfileShell}
                        onChange={(e) => setExecutionProfileShell(e.target.value === 'cmd' ? 'cmd' : 'powershell')}
                        className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                      >
                        <option value="powershell">PowerShell</option>
                        <option value="cmd">Command Prompt</option>
                      </select>
                    </div>
                  )}

                  {executionProfileKind === 'ssh' && (
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="grid gap-2 sm:col-span-2">
                        <label className="text-xs text-muted-foreground">Host</label>
                        <input
                          type="text"
                          value={executionProfileHost}
                          onChange={(e) => setExecutionProfileHost(e.target.value)}
                          className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                          placeholder="host.example.com"
                        />
                      </div>
                      <div className="grid gap-2">
                        <label className="text-xs text-muted-foreground">Port</label>
                        <input
                          type="number"
                          value={executionProfilePort}
                          onChange={(e) => setExecutionProfilePort(e.target.value)}
                          className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                          min={1}
                          max={65535}
                        />
                      </div>
                      <div className="grid gap-2">
                        <label className="text-xs text-muted-foreground">Username</label>
                        <input
                          type="text"
                          value={executionProfileUsername}
                          onChange={(e) => setExecutionProfileUsername(e.target.value)}
                          className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                          placeholder="Optional"
                        />
                      </div>
                    </div>
                  )}

                  {executionProfileKind === 'docker' && (
                    <div className="grid gap-3">
                      <div className="grid gap-2">
                        <label className="text-xs text-muted-foreground">Image</label>
                        <input
                          type="text"
                          value={executionProfileDockerImage}
                          onChange={(e) => setExecutionProfileDockerImage(e.target.value)}
                          className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                          placeholder="node:20"
                        />
                      </div>
                      <div className="grid gap-3 sm:grid-cols-2">
                        <div className="grid gap-2">
                          <label className="text-xs text-muted-foreground">Docker context</label>
                          <input
                            type="text"
                            value={executionProfileDockerContext}
                            onChange={(e) => setExecutionProfileDockerContext(e.target.value)}
                            className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                            placeholder="Optional"
                          />
                        </div>
                        <div className="grid gap-2">
                          <label className="text-xs text-muted-foreground">Container name</label>
                          <input
                            type="text"
                            value={executionProfileContainerName}
                            onChange={(e) => setExecutionProfileContainerName(e.target.value)}
                            className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                            placeholder="Optional"
                          />
                        </div>
                      </div>
                      <div className="grid gap-2">
                        <label className="text-xs text-muted-foreground">Working directory</label>
                        <input
                          type="text"
                          value={executionProfileWorkingDir}
                          onChange={(e) => setExecutionProfileWorkingDir(e.target.value)}
                          className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                          placeholder="Optional"
                        />
                      </div>
                    </div>
                  )}

                  {executionProfileKind === 'cloud_worker' && (
                    <div className="grid gap-3">
                      <div className="grid gap-2">
                        <label className="text-xs text-muted-foreground">Worker URL</label>
                        <input
                          type="url"
                          value={executionProfileWorkerUrl}
                          onChange={(e) => setExecutionProfileWorkerUrl(e.target.value)}
                          className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                          placeholder="https://worker.example.com"
                        />
                      </div>
                      <div className="grid gap-3 sm:grid-cols-2">
                        <div className="grid gap-2">
                          <label className="text-xs text-muted-foreground">Provider label</label>
                          <input
                            type="text"
                            value={executionProfileProviderLabel}
                            onChange={(e) => setExecutionProfileProviderLabel(e.target.value)}
                            className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                            placeholder="Optional"
                          />
                        </div>
                        <div className="grid gap-2">
                          <label className="text-xs text-muted-foreground">Region</label>
                          <input
                            type="text"
                            value={executionProfileRegion}
                            onChange={(e) => setExecutionProfileRegion(e.target.value)}
                            className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                            placeholder="Optional"
                          />
                        </div>
                      </div>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <Button size="sm" onClick={handleSaveExecutionProfile} disabled={executionProfilesSaving}>
                      {executionProfilesSaving ? 'Saving...' : executionProfileFormId ? 'Save changes' : 'Create profile'}
                    </Button>
                    {executionProfileFormId && (
                      <Button size="sm" variant="outline" onClick={resetExecutionProfileForm}>
                        Cancel edit
                      </Button>
                    )}
                    <Button size="sm" variant="outline" onClick={refreshExecutionProfiles} disabled={executionProfilesLoading}>
                      Refresh
                    </Button>
                  </div>
                </div>
              </div>
            </div>
            )} />
          </section>

          <section>
            <h2 className="mb-4 text-base font-medium text-foreground">
              Workspace Defaults
              <InfoTip text="Sets the default working folder for new tasks. No installs required." />
            </h2>
            <SettingsPanel render={() => (
            <div className="rounded-lg border border-border bg-card p-5 space-y-4">
              <div>
                <div className="font-medium text-foreground">Global fallback workspace</div>
                <p className="mt-1.5 text-sm text-muted-foreground leading-relaxed">
                  Used when the active agent does not have its own workspace folder.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <code className="rounded-md bg-muted px-2 py-1 text-xs text-foreground">
                  {workspaceRoot || 'Not set'}
                </code>
                <ButtonTip text="Choose the default workspace folder.">
                  <Button size="sm" variant="outline" onClick={handleSelectWorkspace} disabled={workspaceSaving}>
                    Choose folder
                  </Button>
                </ButtonTip>
                {workspaceRoot && (
                  <ButtonTip text="Clear the default workspace folder.">
                    <Button size="sm" variant="outline" onClick={handleClearWorkspace} disabled={workspaceSaving}>
                      Clear
                    </Button>
                  </ButtonTip>
                )}
              </div>
              {workspaceSaving && (
                <p className="text-xs text-muted-foreground">Saving workspace…</p>
              )}
            </div>
            )} />
          </section>

          <section>
            <h2 className="mb-4 text-base font-medium text-foreground">
              Memory (User Context)
              <InfoTip text="Stored as Markdown in your workspace. The assistant reads this as durable context." />
            </h2>
            <SettingsPanel render={() => (
            <div className="rounded-lg border border-border bg-card p-5 space-y-6">
              {workspaceRoot ? (
                <>
                  <div className="space-y-3 rounded-lg border border-border/70 bg-background/50 p-3">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <div className="font-medium text-foreground">Memory Manager</div>
                        <p className="mt-1 text-xs text-muted-foreground">
                          Search, edit, delete, and restore workspace memory files used as agent context.
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                        <span>{memoryDailyFiles.length} daily file{memoryDailyFiles.length === 1 ? '' : 's'}</span>
                        <span>{memorySnapshots.length} snapshot{memorySnapshots.length === 1 ? '' : 's'}</span>
                        <span>{memoryChanges.length} history item{memoryChanges.length === 1 ? '' : 's'}</span>
                      </div>
                    </div>
                    <div className="flex flex-col gap-2 sm:flex-row">
                      <div className="relative min-w-0 flex-1">
                        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                        <input
                          type="search"
                          value={memorySearchQuery}
                          onChange={(e) => setMemorySearchQuery(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              handleSearchMemory();
                            }
                          }}
                          className="w-full rounded-md border border-input bg-background py-2 pl-9 pr-3 text-sm"
                          placeholder="Search USER.md, MEMORY.md, daily notes, and snapshots"
                        />
                      </div>
                      <Button size="sm" variant="outline" onClick={handleSearchMemory} disabled={memoryLoading || !memorySearchQuery.trim()}>
                        <Search className="h-4 w-4" />
                        Search
                      </Button>
                      <Button size="sm" variant="outline" onClick={refreshMemoryState} disabled={memoryLoading}>
                        <RotateCcw className="h-4 w-4" />
                        Refresh
                      </Button>
                    </div>
                    {memorySearchResults.length > 0 && (
                      <div className="max-h-60 space-y-2 overflow-y-auto pr-1">
                        {memorySearchResults.map((result) => (
                          <button
                            type="button"
                            key={`${result.id}-${result.lineNumber || 'meta'}`}
                            className="w-full rounded-md border border-border/60 bg-card px-3 py-2 text-left hover:bg-accent/40"
                            onClick={() => {
                              if (result.kind === 'daily' && result.date) {
                                handleDailyDateChange(result.date);
                              }
                              if (result.kind === 'snapshot' && result.fileName) {
                                handleSelectMemorySnapshot(result.fileName);
                              }
                            }}
                          >
                            <div className="flex min-w-0 items-center justify-between gap-3">
                              <div className="min-w-0 truncate text-xs font-medium text-foreground">
                                {result.relativePath}
                              </div>
                              <div className="shrink-0 text-[11px] text-muted-foreground">
                                {result.kind}{result.lineNumber ? ` • line ${result.lineNumber}` : ''}
                              </div>
                            </div>
                            <div className="mt-1 line-clamp-2 whitespace-pre-wrap text-[11px] text-muted-foreground">
                              {result.matchExcerpt}
                            </div>
                          </button>
                        ))}
                      </div>
                    )}
                    {memoryStatus && (
                      <div className="rounded-md bg-green-500/10 px-3 py-2 text-xs text-green-700 dark:text-green-300">
                        {memoryStatus}
                      </div>
                    )}
                  </div>

                  <div className="space-y-3">
                    <div>
                      <div className="font-medium text-foreground">User profile memory (USER.md)</div>
                      <p className="mt-1.5 text-sm text-muted-foreground leading-relaxed">
                        Stable facts about the user, standing preferences, clients, and recurring working style.
                      </p>
                    </div>
                    <textarea
                      key={`memory-user-${activeAgentId || 'none'}-${workspaceRoot || 'none'}`}
                      ref={memoryUserRef}
                      defaultValue={memoryUser}
                      onBlur={(e) => setMemoryUser(e.target.value)}
                      className="w-full min-h-[120px] rounded-md border border-input bg-background px-3 py-2 text-sm"
                      placeholder="Add durable user profile notes here..."
                    />
                    <div className="flex items-center gap-2">
                      <Button size="sm" onClick={handleSaveUserMemory} disabled={memorySaving || memoryLoading}>
                        <Save className="h-4 w-4" />
                        {memorySaving ? 'Saving…' : 'Save USER.md'}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => handleDeleteMemoryFile('user', { label: 'USER.md' })}
                        disabled={memorySaving || memoryLoading || !memoryUser.trim()}
                      >
                        <Trash2 className="h-4 w-4" />
                        Delete
                      </Button>
                      <span className="text-xs text-muted-foreground">
                        {`${workspaceRoot}\\USER.md`}
                      </span>
                    </div>
                  </div>

                  <div className="space-y-3">
                    <div>
                      <div className="font-medium text-foreground">Long-term memory (MEMORY.md)</div>
                      <p className="mt-1.5 text-sm text-muted-foreground leading-relaxed">
                        Stable preferences and facts the assistant should remember.
                      </p>
                    </div>
                    <textarea
                      key={`memory-long-term-${activeAgentId || 'none'}-${workspaceRoot || 'none'}`}
                      ref={memoryLongTermRef}
                      defaultValue={memoryLongTerm}
                      onBlur={(e) => setMemoryLongTerm(e.target.value)}
                      className="w-full min-h-[140px] rounded-md border border-input bg-background px-3 py-2 text-sm"
                      placeholder="Add durable notes here..."
                    />
                    <div className="flex items-center gap-2">
                      <Button size="sm" onClick={handleSaveLongTermMemory} disabled={memorySaving || memoryLoading}>
                        <Save className="h-4 w-4" />
                        {memorySaving ? 'Saving…' : 'Save MEMORY.md'}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => handleDeleteMemoryFile('long-term', { label: 'MEMORY.md' })}
                        disabled={memorySaving || memoryLoading || !memoryLongTerm.trim()}
                      >
                        <Trash2 className="h-4 w-4" />
                        Delete
                      </Button>
                      <span className="text-xs text-muted-foreground">
                        {`${workspaceRoot}\\MEMORY.md`}
                      </span>
                    </div>
                  </div>

                  <div className="space-y-3">
                    <div>
                      <div className="font-medium text-foreground">Daily memory</div>
                      <p className="mt-1.5 text-sm text-muted-foreground leading-relaxed">
                        Short-term notes and running context. Stored under <code>memory/YYYY-MM-DD.md</code>.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-3">
                      <label className="text-xs text-muted-foreground">Date</label>
                      <input
                        type="date"
                        value={memoryDailyDate}
                        onChange={(e) => handleDailyDateChange(e.target.value)}
                        className="rounded-md border border-input bg-background px-3 py-2 text-sm"
                      />
                      {memoryDailyFiles.length > 0 && (
                        <select
                          value={memoryDailyDate}
                          onChange={(e) => handleDailyDateChange(e.target.value)}
                          className="rounded-md border border-input bg-background px-3 py-2 text-sm"
                        >
                          {memoryDailyFiles.map((date) => (
                            <option key={date} value={date}>{date}</option>
                          ))}
                        </select>
                      )}
                    </div>
                    <textarea
                      key={`memory-daily-${activeAgentId || 'none'}-${memoryDailyDate || 'none'}`}
                      ref={memoryDailyRef}
                      defaultValue={memoryDaily}
                      onBlur={(e) => setMemoryDaily(e.target.value)}
                      className="w-full min-h-[120px] rounded-md border border-input bg-background px-3 py-2 text-sm"
                      placeholder="Add daily notes here..."
                    />
                    <div className="flex items-center gap-2">
                      <Button size="sm" onClick={handleSaveDailyMemory} disabled={memorySaving || memoryLoading || !memoryDailyDate}>
                        <Save className="h-4 w-4" />
                        {memorySaving ? 'Saving…' : 'Save daily memory'}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => handleDeleteMemoryFile('daily', { date: memoryDailyDate, label: `memory/${memoryDailyDate}.md` })}
                        disabled={memorySaving || memoryLoading || !memoryDailyDate || !memoryDaily.trim()}
                      >
                        <Trash2 className="h-4 w-4" />
                        Delete
                      </Button>
                      <span className="text-xs text-muted-foreground">
                        {`${workspaceRoot}\\memory\\${memoryDailyDate || 'YYYY-MM-DD'}.md`}
                      </span>
                    </div>
                  </div>

                  <div className="space-y-3 rounded-lg border border-border/70 bg-background/50 p-3">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <div className="font-medium text-foreground">Session snapshots</div>
                        <p className="mt-1 text-xs text-muted-foreground">
                          Compact notes saved from prior sessions under <code>memory/YYYY-MM-DD-*.md</code>.
                        </p>
                      </div>
                      <div className="text-[11px] text-muted-foreground">
                        {memorySnapshots.length} available
                      </div>
                    </div>
                    {memorySnapshots.length > 0 ? (
                      <div className="grid gap-3 lg:grid-cols-[minmax(190px,260px)_minmax(0,1fr)]">
                        <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
                          {memorySnapshots.map((snapshot) => (
                            <button
                              key={snapshot.id}
                              type="button"
                              className={`w-full rounded-md border px-3 py-2 text-left ${memorySelectedSnapshotFileName === snapshot.fileName ? 'border-primary/50 bg-primary/5' : 'border-border/60 bg-card hover:bg-accent/40'}`}
                              onClick={() => snapshot.fileName && handleSelectMemorySnapshot(snapshot.fileName)}
                            >
                              <div className="flex min-w-0 items-center gap-2">
                                <FileText className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                                <span className="min-w-0 truncate text-xs font-medium text-foreground">
                                  {snapshot.fileName}
                                </span>
                              </div>
                              <div className="mt-1 text-[11px] text-muted-foreground">
                                {snapshot.updatedAt ? new Date(snapshot.updatedAt).toLocaleString() : 'Not saved'}
                              </div>
                              {snapshot.taskId && (
                                <div className="mt-1 truncate text-[11px] text-muted-foreground">
                                  task: {snapshot.taskId}
                                </div>
                              )}
                            </button>
                          ))}
                        </div>
                        <div className="min-w-0 space-y-3">
                          {memorySelectedSnapshotFileName ? (
                            <>
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="min-w-0">
                                  <div className="truncate text-xs font-medium text-foreground">
                                    {memorySelectedSnapshotFileName}
                                  </div>
                                  <div className="text-[11px] text-muted-foreground">
                                    {memorySnapshots.find((snapshot) => snapshot.fileName === memorySelectedSnapshotFileName)?.relativePath}
                                  </div>
                                </div>
                                <div className="flex shrink-0 items-center gap-2">
                                  {memorySnapshots.find((snapshot) => snapshot.fileName === memorySelectedSnapshotFileName)?.taskId && (
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      className="h-7 px-2 text-[11px]"
                                      onClick={() => {
                                        const taskId = memorySnapshots.find((snapshot) => snapshot.fileName === memorySelectedSnapshotFileName)?.taskId;
                                        if (taskId) handleOpenMemoryTask(taskId);
                                      }}
                                    >
                                      <ExternalLink className="h-3.5 w-3.5" />
                                      Open task
                                    </Button>
                                  )}
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    className="h-7 px-2 text-[11px]"
                                    onClick={() => handleDeleteMemoryFile('snapshot', {
                                      fileName: memorySelectedSnapshotFileName,
                                      label: memorySelectedSnapshotFileName,
                                    })}
                                    disabled={memorySaving || memoryLoading}
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                    Delete
                                  </Button>
                                </div>
                              </div>
                              <textarea
                                key={`memory-snapshot-${activeAgentId || 'none'}-${memorySelectedSnapshotFileName}`}
                                ref={memorySnapshotRef}
                                defaultValue={memorySnapshotContent}
                                onBlur={(e) => setMemorySnapshotContent(e.target.value)}
                                className="w-full min-h-[180px] rounded-md border border-input bg-background px-3 py-2 text-sm"
                                placeholder="Session snapshot content"
                              />
                              <Button size="sm" onClick={handleSaveMemorySnapshot} disabled={memorySaving || memoryLoading}>
                                <Save className="h-4 w-4" />
                                {memorySaving ? 'Saving…' : 'Save snapshot'}
                              </Button>
                            </>
                          ) : (
                            <div className="flex min-h-[180px] items-center justify-center rounded-md border border-dashed border-border/70 px-3 py-4 text-xs text-muted-foreground">
                              Select a session snapshot to inspect or edit it.
                            </div>
                          )}
                        </div>
                      </div>
                    ) : (
                      <div className="rounded-md border border-dashed border-border/70 px-3 py-4 text-xs text-muted-foreground">
                        No session snapshots saved yet.
                      </div>
                    )}
                  </div>

                  <div className="space-y-3 rounded-lg border border-border/70 bg-background/50 p-3">
                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <div className="flex items-center gap-2 font-medium text-foreground">
                          <History className="h-4 w-4 text-muted-foreground" />
                          Learning history
                        </div>
                        <p className="mt-1 text-xs text-muted-foreground">
                          Recent automatic, staged, and manual memory changes. Staged changes can be applied or rolled back here.
                        </p>
                      </div>
                      <Button size="sm" variant="outline" onClick={refreshMemoryState} disabled={memoryLoading}>
                        <RotateCcw className="h-4 w-4" />
                        Refresh
                      </Button>
                    </div>
                    {memoryChanges.length > 0 ? (
                      <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
                        {memoryChanges.map((change) => (
                          <div key={change.id} className="rounded-md border border-border/60 bg-card px-3 py-2">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="min-w-0">
                                <div className="truncate text-xs font-medium text-foreground">
                                  {change.preview.file}
                                </div>
                                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted-foreground">
                                  <span>{change.kind}</span>
                                  <span>{change.status}</span>
                                  <span>{new Date(change.createdAt).toLocaleString()}</span>
                                  {change.source && <span>source: {change.source}</span>}
                                </div>
                              </div>
                              <div className="flex shrink-0 items-center gap-2">
                                {change.taskId && (
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    className="h-7 px-2 text-[11px]"
                                    onClick={() => handleOpenMemoryTask(change.taskId!)}
                                    disabled={memorySaving}
                                  >
                                    <ExternalLink className="h-3.5 w-3.5" />
                                    Task
                                  </Button>
                                )}
                                {change.status === 'staged' && (
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    className="h-7 px-2 text-[11px]"
                                    onClick={() => handleApplyMemoryChange(change.id)}
                                    disabled={memorySaving}
                                  >
                                    <CheckCircle2 className="h-3.5 w-3.5" />
                                    Apply
                                  </Button>
                                )}
                                {change.status !== 'reverted' && (
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    className="h-7 px-2 text-[11px]"
                                    onClick={() => handleRollbackMemoryChange(change.id)}
                                    disabled={memorySaving}
                                  >
                                    <RotateCcw className="h-3.5 w-3.5" />
                                    {change.status === 'staged' ? 'Discard' : 'Restore'}
                                  </Button>
                                )}
                              </div>
                            </div>
                            {change.preview.afterExcerpt && (
                              <div className="mt-2 line-clamp-3 whitespace-pre-wrap rounded-md bg-background/70 px-2 py-1.5 text-[11px] text-muted-foreground">
                                {change.preview.afterExcerpt}
                              </div>
                            )}
                            {change.status === 'reverted' && change.preview.beforeExcerpt && (
                              <div className="mt-2 line-clamp-2 whitespace-pre-wrap rounded-md bg-background/70 px-2 py-1.5 text-[11px] text-muted-foreground">
                                Restored previous content: {change.preview.beforeExcerpt}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="rounded-md border border-dashed border-border/70 px-3 py-4 text-xs text-muted-foreground">
                        No memory learning changes recorded yet.
                      </div>
                    )}
                  </div>
                </>
              ) : (
                <div className="text-sm text-muted-foreground">
                  Set a workspace folder first to enable memory editing.
                </div>
              )}
              {memoryError && (
                <div className="rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">
                  {memoryError}
                </div>
              )}
            </div>
            )} />
          </section>

          <section>
            <h2 className="mb-4 text-base font-medium text-foreground">
              Browser Profile
              <InfoTip text="Select the browser automation profile for tasks. Useful if you want separate cookies/sessions. No installs required." />
            </h2>
            <SettingsPanel render={() => (
            <div className="rounded-lg border border-border bg-card p-5 space-y-4">
              <div>
                <div className="font-medium text-foreground">Active profile</div>
                <p className="mt-1.5 text-sm text-muted-foreground leading-relaxed">
                  Use separate browser profiles for different automations. Changing this requires restarting the app.
                </p>
              </div>
              <div className="flex gap-3">
                <div className="flex-1 grid gap-1">
                  <label className="text-xs text-muted-foreground">
                    Profile name
                    <InfoTip text="Profile name for browser automation. Changing requires restart." />
                  </label>
                  <input
                    type="text"
                    key={`browser-profile-${browserProfile}`}
                    ref={browserProfileInputRef}
                    defaultValue={browserProfile}
                    onBlur={(e) => setBrowserProfileState(e.target.value || 'default')}
                    className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                    placeholder="default"
                  />
                </div>
                <ButtonTip text="Save the browser profile name (restart required).">
                  <Button onClick={handleSaveBrowserProfile} disabled={browserProfileSaving}>
                    {browserProfileSaving ? 'Saving...' : 'Save'}
                  </Button>
                </ButtonTip>
              </div>
            </div>
            )} />
          </section>

          <section>
            <h2 className="mb-4 text-base font-medium text-foreground">
              Runtime Hooks
              <InfoTip text="Edit the JSON-backed runtime hook registry, inspect the registry path, and review recent hook matches and blocks." />
            </h2>
            <SettingsPanel render={() => (
            <div className="rounded-lg border border-border bg-card p-5 space-y-4">
              <div className="flex items-start justify-between gap-4">
                <div className="flex-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="font-medium text-foreground">Registry</div>
                    <span className={`rounded-full px-2 py-0.5 text-[11px] ${
                      runtimeHooksHasUnsavedChanges
                        ? 'bg-warning/10 text-warning'
                        : 'bg-success/10 text-success'
                    }`}>
                      {runtimeHooksHasUnsavedChanges ? 'Unsaved changes' : 'Saved'}
                    </span>
                  </div>
                  <p className="mt-1.5 text-sm text-muted-foreground leading-relaxed">
                    Hooks can block, patch, or annotate runtime actions before task dispatch, task resume, and node-tool execution.
                  </p>
                  <div className="mt-2 text-xs text-muted-foreground break-all">
                    {runtimeHooksPath || 'Loading registry path…'}
                  </div>
                </div>
                <div className="text-xs text-muted-foreground whitespace-nowrap">
                  {runtimeHooksLoading ? 'Loading…' : `${runtimeHooksHookCount} hook${runtimeHooksHookCount === 1 ? '' : 's'}`}
                </div>
              </div>
              <textarea
                ref={runtimeHooksTextRef}
                defaultValue={runtimeHooksText}
                onBlur={(e) => {
                  if (e.target.value !== runtimeHooksText) {
                    setRuntimeHooksText(e.target.value);
                  }
                  setRuntimeHooksStatus(null);
                }}
                className="min-h-[220px] w-full rounded-md border border-input bg-background px-3 py-2 font-mono text-xs"
                spellCheck={false}
                placeholder='{\n  "hooks": []\n}'
              />
              {parsedRuntimeHooksState.error && (
                <div className="rounded-xl border border-warning/30 bg-warning/10 px-3 py-2 text-sm text-warning">
                  JSON parse error: {parsedRuntimeHooksState.error}
                </div>
              )}
              {runtimeHooksError && (
                <div className="rounded-xl border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
                  {runtimeHooksError}
                </div>
              )}
              {runtimeHooksStatus && !runtimeHooksError && (
                <div className="rounded-xl border border-success/30 bg-success/10 px-3 py-2 text-sm text-success">
                  {runtimeHooksStatus}
                </div>
              )}
              <div className="flex flex-wrap items-center gap-2">
                <ButtonTip text="Insert a new hook template into the registry JSON.">
                  <Button size="sm" variant="outline" onClick={addRuntimeHookTemplate} disabled={Boolean(parsedRuntimeHooksState.error)}>
                    Add hook template
                  </Button>
                </ButtonTip>
                <ButtonTip text="Restore only the Runtime Hooks section to its saved registry text. This does not reset other Settings sections.">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={revertRuntimeHooksChanges}
                    disabled={runtimeHooksSaving || !runtimeHooksHasUnsavedChanges}
                  >
                    Revert changes
                  </Button>
                </ButtonTip>
                <ButtonTip text="Validate and save the runtime hooks registry JSON.">
                  <Button size="sm" onClick={saveRuntimeHooks} disabled={runtimeHooksSaving}>
                    {runtimeHooksSaving ? 'Saving…' : 'Save hooks'}
                  </Button>
                </ButtonTip>
                <ButtonTip text="Refresh recent hook matches, blocks, and notes captured during this app session.">
                  <Button size="sm" variant="outline" onClick={refreshRuntimeHookDiagnostics} disabled={runtimeHookDiagnosticsLoading}>
                    Refresh diagnostics
                  </Button>
                </ButtonTip>
                <ButtonTip text="Clear the in-memory runtime hook diagnostics captured during this app session.">
                  <Button size="sm" variant="outline" onClick={clearRuntimeHookDiagnostics} disabled={runtimeHookDiagnosticsLoading || runtimeHookDiagnostics.length === 0}>
                    Clear diagnostics
                  </Button>
                </ButtonTip>
              </div>
              <div className="space-y-2">
                <div className="font-medium text-foreground">Hooks</div>
                {parsedRuntimeHooksState.hooks.length === 0 ? (
                  <div className="text-sm text-muted-foreground">No hooks defined yet.</div>
                ) : (
                  <div className="space-y-2">
                    {parsedRuntimeHooksState.hooks.slice(0, 20).map((hook) => {
                      const hookId = String(hook.id || '');
                      const hookEnabled = hook.enabled !== false;
                      const hookEvent = String(hook.event || '');
                      const hookAction = String(hook.action || '');
                      return (
                        <div key={hookId} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border/60 p-3">
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-medium text-foreground">{hookId || 'unnamed-hook'}</span>
                              <span className="text-xs text-muted-foreground">{hookEvent}</span>
                              <span className="text-xs text-muted-foreground">{hookAction}</span>
                            </div>
                            <div className="mt-1 text-xs text-muted-foreground">
                              {hookEnabled ? 'Enabled' : 'Disabled'}
                            </div>
                          </div>
                          <div className="flex items-center gap-2">
                            <Button size="sm" variant="outline" onClick={() => toggleRuntimeHookEnabled(hookId)} disabled={!hookId}>
                              {hookEnabled ? 'Disable' : 'Enable'}
                            </Button>
                            <Button size="sm" variant="outline" onClick={() => removeRuntimeHook(hookId)} disabled={!hookId}>
                              Remove
                            </Button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-medium text-foreground">Recent diagnostics</div>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      value={runtimeHookDiagnosticsQuery}
                      onChange={(e) => setRuntimeHookDiagnosticsQuery(e.target.value)}
                      className="h-8 w-[220px] rounded-md border border-input bg-background px-2.5 text-xs"
                      placeholder="Search diagnostics"
                    />
                    <select
                      value={runtimeHookDiagnosticsFilter}
                      onChange={(e) => setRuntimeHookDiagnosticsFilter(e.target.value as 'all' | 'blocked' | 'matched')}
                      className="h-8 rounded-md border border-input bg-background px-2.5 text-xs"
                    >
                      <option value="all">All</option>
                      <option value="blocked">Blocked</option>
                      <option value="matched">Matched</option>
                    </select>
                  </div>
                </div>
                {runtimeHookDiagnosticsLoading ? (
                  <div className="text-sm text-muted-foreground">Loading diagnostics…</div>
                ) : filteredRuntimeHookDiagnostics.length === 0 ? (
                  <div className="text-sm text-muted-foreground">No hook activity recorded in this app session yet.</div>
                ) : (
                  <div className="space-y-2">
                    {filteredRuntimeHookDiagnostics.slice(0, 10).map((entry) => (
                      <div key={entry.id} className="rounded-xl border border-border/60 p-3">
                        <div className="flex flex-wrap items-center gap-2 text-sm">
                          <span className={`font-medium ${entry.ok ? 'text-foreground' : 'text-destructive'}`}>
                            {entry.event}
                          </span>
                          {entry.toolName && <span className="text-muted-foreground">{entry.toolName}</span>}
                          {entry.agentId && <span className="text-muted-foreground">agent:{entry.agentId}</span>}
                          <span className="text-xs text-muted-foreground">{formatIsoDateTime(entry.timestamp)}</span>
                        </div>
                        <div className="mt-1 text-xs text-muted-foreground">
                          Hooks: {entry.matchedHookIds.join(', ') || 'none'}
                        </div>
                        {entry.blockReason && (
                          <div className="mt-1 text-xs text-destructive">{entry.blockReason}</div>
                        )}
                        {entry.notes && entry.notes.length > 0 && (
                          <div className="mt-1 text-xs text-muted-foreground">{entry.notes.join(' | ')}</div>
                        )}
                        {(entry.inputPreview || entry.outputPreview) && (
                          <details className="mt-2 text-xs text-muted-foreground">
                            <summary className="cursor-pointer select-none">Payload preview</summary>
                            {entry.inputPreview && (
                              <pre className="mt-2 overflow-auto rounded-md border border-border/60 bg-background p-2 whitespace-pre-wrap break-all">
                                input: {entry.inputPreview}
                              </pre>
                            )}
                            {entry.outputPreview && (
                              <pre className="mt-2 overflow-auto rounded-md border border-border/60 bg-background p-2 whitespace-pre-wrap break-all">
                                output: {entry.outputPreview}
                              </pre>
                            )}
                          </details>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
            )} />
          </section>

          <section>
            <h2 className="mb-4 text-base font-medium text-foreground">
              Permission Policy
              <InfoTip text="Control default file and runtime permission behavior, then inspect the recent policy decisions the app recorded." />
            </h2>
            <SettingsPanel render={() => (
            policyReadFailed ? (
              <p role="alert" className="text-sm text-destructive">Unable to load permission settings. Reopen Settings to retry.</p>
            ) : <PermissionPolicyPanel
              loading={permissionPolicyLoading}
              saving={permissionPolicySaving}
              error={permissionPolicyError}
              message={permissionPolicyStatus}
              dirty={permissionPolicyHasUnsavedChanges}
              ruleCount={GLOBAL_EXECUTOR_BUILTIN_RULES.length}
              auditCount={permissionPolicyAuditEntries.length}
              workspace={{ value: permissionPolicyAllowWorkspaceWritesWithoutPrompt, change: value => {
                setPermissionPolicyAllowWorkspaceWritesWithoutPrompt(value);
                setPermissionPolicyStatus(null);
              } }}
              task={{ value: permissionPolicyAllowTaskScopedAllowAll, change: value => {
                setPermissionPolicyAllowTaskScopedAllowAll(value);
                setPermissionPolicyStatus(null);
              } }}
              files={{ value: permissionPolicyFileDefaultDecision, change: value => {
                setPermissionPolicyFileDefaultDecision(value);
                setPermissionPolicyStatus(null);
              } }}
              tools={{ value: permissionPolicyRuntimeDefaultToolDecision, change: value => {
                setPermissionPolicyRuntimeDefaultToolDecision(value);
                setPermissionPolicyStatus(null);
              } }}
              questions={{ value: permissionPolicyRuntimeDefaultQuestionDecision, change: value => {
                setPermissionPolicyRuntimeDefaultQuestionDecision(value);
                setPermissionPolicyStatus(null);
              } }}
              rules={
                <>
                  <div className="rounded-md border border-border/60 bg-background/60 p-3">
                    <div className="flex items-center gap-2 text-sm font-medium text-foreground">
                      Executor built-ins
                      <InfoTip text="Explicit OpenCode built-in rules that can be projected safely into executor config without relying on internal permission prompts the app cannot surface." />
                    </div>
                    <div className="mt-1 text-xs text-muted-foreground">
                      Choose Default to inherit the built-in rule. Review the saved results in Agent preview.
                    </div>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <span className="rounded-full bg-success/10 px-2.5 py-1 text-[11px] text-success">
                        Allow: {globalExecutorDecisionSummary.allow}
                      </span>
                      <span className="rounded-full bg-destructive/10 px-2.5 py-1 text-[11px] text-destructive">
                        Deny: {globalExecutorDecisionSummary.deny}
                      </span>
                      <span className="rounded-full bg-muted px-2.5 py-1 text-[11px] text-muted-foreground">
                        Default: {globalExecutorDecisionSummary.default}
                      </span>
                    </div>
                    <div className="mt-3 grid gap-2 min-[1250px]:grid-cols-2">
                      {GLOBAL_EXECUTOR_BUILTIN_RULES.map((rule) => {
                        const selectedDecision = getListedToolDecisionFromSets(
                          rule.name,
                          permissionPolicyAllowedToolNameSet,
                          permissionPolicyBlockedToolNameSet
                        );
                        const effectiveDecision = getCurrentGlobalExecutorBuiltInDecision(rule.name);
                        const defaultReason =
                          selectedDecision === 'default' && effectiveDecision === 'deny'
                            ? getGlobalExecutorDefaultReason(rule.name)
                            : null;
                        return (
                          <div key={`global-executor-${rule.name}`} className="rounded-md border border-border/50 bg-muted/20 px-3 py-3">
                            <div className="flex items-start justify-between gap-3">
                              <div>
                                <div className="flex flex-wrap items-center gap-2">
                                  <div className="text-sm font-medium text-foreground">{rule.label}</div>
                                  <span className={`rounded-full px-2 py-0.5 text-[11px] ${getExecutorDecisionBadgeClass(effectiveDecision)}`}>
                                    {effectiveDecision}
                                  </span>
                                </div>
                                <div className="mt-1 text-xs text-muted-foreground">{rule.description}</div>
                                {defaultReason && (
                                  <div className="mt-1 text-[11px] text-muted-foreground">
                                    Effective because: {defaultReason}
                                  </div>
                                )}
                              </div>
                              <select aria-label={rule.label + ' permission'}
                                value={selectedDecision}
                                onChange={(e) => applyGlobalExecutorBuiltInDecision(rule.name, e.target.value as ListedToolDecision)}
                                className="h-8 min-w-[92px] rounded-md border border-input bg-background px-2.5 text-xs"
                              >
                                <option value="default">Default</option>
                                <option value="allow">Allow</option>
                                <option value="deny">Deny</option>
                              </select>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                    <div className="mt-3 rounded-md border border-border/50 bg-muted/20 px-3 py-2 text-xs text-muted-foreground">
                      Fixed executor rules:
                      {' '}<span className="font-medium text-foreground">task</span> is always denied so helper-agent work stays in OpenDeskmate&apos;s tracked subagent system.
                      {' '}<span className="font-medium text-foreground">external_directory</span> is denied automatically when file policy is fully read-only.
                    </div>
                    {globalExecutorListConflicts.length > 0 && (
                      <div className="mt-3 rounded-md border border-warning/30 bg-warning/10 px-3 py-2.5">
                        <div className="text-xs font-medium text-foreground">
                          Conflicting raw built-in entries
                        </div>
                        <div className="mt-1 text-[11px] text-muted-foreground">
                          These built-ins appear in both the global allowlist and blocklist text areas. The selector resolves that conflict as <span className="font-medium text-foreground">deny</span> because blocked entries win.
                        </div>
                        <div className="mt-2 space-y-2 text-[11px] text-muted-foreground">
                          {globalExecutorListConflicts.map((conflict) => (
                            <div key={`global-executor-conflict-${conflict.ruleName}`} className="rounded-md border border-warning/20 bg-background/50 px-2.5 py-2">
                              <div>
                                <span className="font-medium text-foreground">{conflict.rule}</span>
                                {' '}appears in both raw lists.
                              </div>
                              <div className="mt-2 flex flex-wrap gap-2">
                                <Button
                                  size="sm"
                                  variant="outline"
                                  className="h-7 text-[11px]"
                                  onClick={() => applyGlobalExecutorBuiltInDecision(conflict.ruleName, 'deny')}
                                >
                                  Keep deny
                                </Button>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  className="h-7 text-[11px]"
                                  onClick={() => applyGlobalExecutorBuiltInDecision(conflict.ruleName, 'allow')}
                                >
                                  Keep allow
                                </Button>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  className="h-7 text-[11px]"
                                  onClick={() => applyGlobalExecutorBuiltInDecision(conflict.ruleName, 'default')}
                                >
                                  Reset to default
                                </Button>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                  <div className="grid gap-3 min-[1100px]:grid-cols-2">
                    <div className="grid gap-1.5">
                      <label className="text-xs text-muted-foreground">Allowed tool names</label>
                      <textarea
                        aria-label="Allowed tool names"
                      ref={permissionPolicyAllowedToolNamesRef}
                        defaultValue={permissionPolicyAllowedToolNames}
                        onChange={(e) => {
                          if (e.target.value !== permissionPolicyAllowedToolNames) {
                            setPermissionPolicyAllowedToolNames(e.target.value);
                          }
                          setPermissionPolicyStatus(null);
                        }}
                        className="min-h-[96px] rounded-md border border-input bg-background px-3 py-2 font-mono text-xs"
                        spellCheck={false}
                        placeholder="subagent_spawn&#10;build_mode_runtime_start"
                      />
                    </div>
                    <div className="grid gap-1.5">
                      <label className="text-xs text-muted-foreground">Blocked tool names</label>
                      <textarea
                        aria-label="Blocked tool names"
                      ref={permissionPolicyBlockedToolNamesRef}
                        defaultValue={permissionPolicyBlockedToolNames}
                        onChange={(e) => {
                          if (e.target.value !== permissionPolicyBlockedToolNames) {
                            setPermissionPolicyBlockedToolNames(e.target.value);
                          }
                          setPermissionPolicyStatus(null);
                        }}
                        className="min-h-[96px] rounded-md border border-input bg-background px-3 py-2 font-mono text-xs"
                        spellCheck={false}
                        placeholder="subagent_send"
                      />
                    </div>
                  </div>
                </>
              }
              preview={
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="font-medium text-foreground">OpenCode executor preview</div>
                      <p className="mt-1 text-sm text-muted-foreground">
                        Read-only preview of the built-in OpenCode permission rules generated from the saved global policy and the saved active or edited agent profile.
                      </p>
                    </div>
                    <Button size="sm" variant="outline" onClick={() => void refreshPermissionPolicyOpenCodePreview(permissionPolicyPreviewTargetAgentId)} disabled={permissionPolicyOpenCodePreviewLoading}>
                      {permissionPolicyOpenCodePreviewLoading ? 'Refreshing…' : 'Refresh preview'}
                    </Button>
                  </div>
                  <div className="rounded-md border border-border/60 bg-background/60 px-3 py-2 text-xs text-muted-foreground">
                    Preview target: {permissionPolicyOpenCodePreview?.targetAgentName
                      ? `${permissionPolicyOpenCodePreview.targetAgentName} (${permissionPolicyOpenCodePreview.targetAgentId})`
                      : (permissionPolicyPreviewTargetAgentId || 'Global only')}
                  </div>
                  <div className="grid gap-3 xl:grid-cols-3">
                    <div className="rounded-xl border border-border/60 p-3">
                      <div className="font-medium text-foreground">Global rules</div>
                      <pre className="mt-2 overflow-auto rounded-md border border-border/60 bg-background p-2 text-xs whitespace-pre-wrap break-all">
                        {JSON.stringify(permissionPolicyOpenCodePreview?.globalRules ?? {}, null, 2)}
                      </pre>
                    </div>
                    <div className="rounded-xl border border-border/60 p-3">
                      <div className="font-medium text-foreground">Agent override</div>
                      <pre className="mt-2 overflow-auto rounded-md border border-border/60 bg-background p-2 text-xs whitespace-pre-wrap break-all">
                        {JSON.stringify(permissionPolicyOpenCodePreview?.targetAgentOverride ?? {}, null, 2)}
                      </pre>
                    </div>
                    <div className="rounded-xl border border-border/60 p-3">
                      <div className="font-medium text-foreground">Effective rules</div>
                      <pre className="mt-2 overflow-auto rounded-md border border-border/60 bg-background p-2 text-xs whitespace-pre-wrap break-all">
                        {JSON.stringify(permissionPolicyOpenCodePreview?.effectiveRules ?? {}, null, 2)}
                      </pre>
                    </div>
                  </div>
                  <div className="rounded-xl border border-border/60 p-3">
                    <div className="font-medium text-foreground">Effective rule sources</div>
                    <p className="mt-1 text-xs text-muted-foreground">
                      Shows why each effective executor rule exists so you can distinguish defaults, explicit built-in overrides, agent overrides, and fixed app rules.
                    </p>
                    <div className="mt-3 space-y-2">
                      {(permissionPolicyOpenCodePreview?.effectiveRuleSources ?? []).length === 0 ? (
                        <div className="text-xs text-muted-foreground">No effective executor rules available.</div>
                      ) : (
                        permissionPolicyOpenCodePreview?.effectiveRuleSources.map((entry) => (
                          <div key={`permission-preview-source-${entry.rule}`} className="rounded-md border border-border/50 bg-background/60 px-3 py-2.5">
                            <div className="flex flex-wrap items-center gap-2 text-xs">
                              <span className="font-mono font-medium text-foreground">{entry.rule}</span>
                              <span className={`rounded-full px-2 py-0.5 ${
                                entry.action === 'deny'
                                  ? 'bg-destructive/10 text-destructive'
                                  : entry.action === 'allow'
                                    ? 'bg-success/10 text-success'
                                    : 'bg-muted text-muted-foreground'
                              }`}>
                                {entry.action}
                              </span>
                              <span className="rounded-full bg-muted px-2 py-0.5 text-muted-foreground">
                                {entry.source.replace(/_/g, ' ')}
                              </span>
                            </div>
                            <div className="mt-1 text-xs text-muted-foreground">{entry.reason}</div>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                </div>
              }
              log={
                <>
                  <div className="rounded-xl border border-border/60 p-4 space-y-3 xl:col-span-2">
                    <div>
                      <div className="font-medium text-foreground">Audit retention</div>
                      <p className="mt-1 text-sm text-muted-foreground">
                        Keep a short in-memory log of recent decisions so policy changes can be verified without opening debug logs.
                      </p>
                    </div>
                    <div className="grid gap-1.5">
                      <label className="text-xs text-muted-foreground">Maximum audit entries</label>
                      <input
                        type="number"
                        min={10}
                        max={1000}
                        step={10}
                        aria-label="Maximum audit entries"
                      ref={permissionPolicyAuditMaxEntriesRef}
                        defaultValue={permissionPolicyAuditMaxEntries}
                        onChange={(e) => {
                          if (e.target.value !== permissionPolicyAuditMaxEntries) {
                            setPermissionPolicyAuditMaxEntries(e.target.value);
                          }
                          setPermissionPolicyStatus(null);
                        }}
                        className="rounded-md border border-input bg-background px-3 py-2 text-sm"
                      />
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <ButtonTip text="Refresh the recent permission policy decisions captured during this app session.">
                      <Button size="sm" variant="outline" onClick={refreshPermissionPolicyAudit} disabled={permissionPolicyAuditLoading}>
                        Refresh audit
                      </Button>
                    </ButtonTip>
                    <ButtonTip text="Clear the in-memory permission policy audit list for this app session.">
                      <Button size="sm" variant="outline" onClick={clearPermissionPolicyAudit} disabled={permissionPolicyAuditLoading || permissionPolicyAuditEntries.length === 0}>
                        Clear audit
                      </Button>
                    </ButtonTip>
                  </div>
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="font-medium text-foreground">Recent decisions</div>
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="text"
                          value={permissionPolicyAuditQuery}
                          onChange={(e) => setPermissionPolicyAuditQuery(e.target.value)}
                          className="h-8 w-[220px] rounded-md border border-input bg-background px-2.5 text-xs"
                          placeholder="Search audit"
                        />
                        <select
                          aria-label="Filter by origin" value={permissionPolicyAuditOriginFilter}
                          onChange={(e) => setPermissionPolicyAuditOriginFilter(e.target.value as 'all' | PermissionPolicyAuditOrigin)}
                          className="h-8 rounded-md border border-input bg-background px-2.5 text-xs"
                        >
                          <option value="all">All origins</option>
                          <option value="file-permission-api">File API</option>
                          <option value="task-runtime">Task runtime</option>
                          <option value="desktop-runtime">Desktop runtime</option>
                        </select>
                        <select
                          aria-label="Filter by decision" value={permissionPolicyAuditDecisionFilter}
                          onChange={(e) => setPermissionPolicyAuditDecisionFilter(e.target.value as 'all' | PermissionPolicyAction)}
                          className="h-8 rounded-md border border-input bg-background px-2.5 text-xs"
                        >
                          <option value="all">All actions</option>
                          <option value="allow">Allow</option>
                          <option value="prompt">Prompt</option>
                          <option value="deny">Deny</option>
                        </select>
                      </div>
                    </div>
                    {permissionPolicyAuditLoading ? (
                      <div className="text-sm text-muted-foreground">Loading permission policy audit…</div>
                    ) : filteredPermissionPolicyAuditEntries.length === 0 ? (
                      <div className="text-sm text-muted-foreground">{permissionPolicyAuditEntries.length ? 'No matching decisions.' : 'No decisions recorded in this session yet.'}</div>
                    ) : (
                      <div className="space-y-2">
                        {filteredPermissionPolicyAuditEntries.slice(0, auditDisplayLimit).map((entry) => (
                          <div key={entry.id} className="rounded-xl border border-border/60 p-3">
                            <div className="flex flex-wrap items-center gap-2 text-sm">
                              <span className={`font-medium ${
                                entry.decision.action === 'deny'
                                  ? 'text-destructive'
                                  : entry.decision.action === 'allow'
                                    ? 'text-success'
                                    : 'text-foreground'
                              }`}>
                                {entry.decision.action.toUpperCase()}
                              </span>
                              <span className="text-muted-foreground">{entry.origin}</span>
                              <span className="text-muted-foreground">{entry.requestType}</span>
                              <span className="text-xs text-muted-foreground">{formatIsoDateTime(entry.createdAt)}</span>
                            </div>
                            <div className="mt-1 text-xs text-muted-foreground">
                              Source: {entry.decision.source} • {entry.decision.reason}
                            </div>
                            <div className="mt-1 text-xs text-muted-foreground">
                              {entry.agentId && <span>agent: {entry.agentId} • </span>}
                              {entry.toolName && <span>tool: {entry.toolName} • </span>}
                              {entry.fileOperation && <span>file op: {entry.fileOperation} • </span>}
                              {entry.filePath && <span>path: {entry.filePath} • </span>}
                              {entry.targetPath && <span>target: {entry.targetPath} • </span>}
                              {entry.taskId && <span>task: {entry.taskId}</span>}
                              {!entry.toolName && !entry.fileOperation && !entry.filePath && !entry.targetPath && !entry.taskId && !entry.question && (
                                <span>No extra context recorded.</span>
                              )}
                            </div>
                            {entry.question && (
                              <div className="mt-2 rounded-md border border-border/60 bg-background p-2 text-xs text-muted-foreground">
                                {entry.question}
                              </div>
                            )}
                          </div>
                        ))}
                        {filteredPermissionPolicyAuditEntries.length > auditDisplayLimit && (
                          <Button variant="outline" size="sm" onClick={() => setAuditDisplayLimit(limit => limit + 12)}>
                            Show more decisions ({filteredPermissionPolicyAuditEntries.length - auditDisplayLimit} remaining)
                          </Button>
                        )}
                      </div>
                    )}
                  </div>
                </>
              }
              actions={
                <>
                  <ButtonTip text="Restore only the Permission Policy section to its saved values. This does not reset other Settings sections.">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={revertPermissionPolicyChanges}
                      disabled={permissionPolicyLoading || permissionPolicySaving || !permissionPolicyHasUnsavedChanges}
                    >
                      Revert changes
                    </Button>
                  </ButtonTip>
                  <ButtonTip text="Save the current permission policy settings.">
                    <Button size="sm" className="bg-emerald-300 text-slate-950 hover:bg-emerald-200" onClick={savePermissionPolicy} disabled={permissionPolicyLoading || permissionPolicySaving}>
                      <Check className="mr-1.5 h-4 w-4" />{permissionPolicySaving ? 'Saving…' : 'Save policy'}
                    </Button>
                  </ButtonTip>
                </>
              }
            />
            )} />
          </section>

          <section>
            <h2 className="mb-4 text-base font-medium text-foreground">
              Developer
              <InfoTip text="Debug and diagnostics for local development. No installs required unless a specific tool is mentioned." />
            </h2>
            <SettingsPanel render={() => (
            <div className="rounded-lg border border-border bg-card p-5">
              <div className="flex items-center justify-between">
                <div className="flex-1">
                  <div className="font-medium text-foreground">Debug Mode</div>
                  <p className="mt-1.5 text-sm text-muted-foreground leading-relaxed">
                    Show detailed backend logs including Claude CLI commands, flags,
                    and stdout/stderr output in the task view.
                  </p>
                </div>
                <div className="ml-4">
                  {loadingDebug ? (
                    <div className="h-6 w-11 animate-pulse rounded-full bg-muted" />
                  ) : (
                    <ButtonTip text="Show detailed backend logs in the UI.">
                      <button
                        data-testid="settings-debug-toggle"
                        onClick={handleDebugToggle}
                        className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors duration-200 ease-accomplish ${
                          debugMode ? 'bg-primary' : 'bg-muted'
                        }`}
                      >
                        <span
                          className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-sm transition-transform duration-200 ease-accomplish ${
                            debugMode ? 'translate-x-6' : 'translate-x-1'
                          }`}
                        />
                      </button>
                    </ButtonTip>
                  )}
                </div>
              </div>
              {debugMode && (
                <div className="mt-4 rounded-xl bg-warning/10 p-3.5">
                  <p className="text-sm text-warning">
                    Debug mode is enabled. Backend logs will appear in the task view
                    when running tasks.
                  </p>
                </div>
              )}
              <div className="mt-5 flex flex-col gap-3 border-t border-border/60 pt-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <div className="font-medium text-foreground">Local search and audit</div>
                  <p className="mt-1.5 text-sm text-muted-foreground leading-relaxed">
                    Search local history and inspect unified audit events.
                  </p>
                </div>
                <Button size="sm" variant="outline" onClick={() => setSearchAuditOpen(true)}>
                  <FileSearch className="h-4 w-4" />
                  Open
                </Button>
              </div>
            </div>
            )} />
          </section>

          <section>
            <h2 className="mb-4 text-base font-medium text-foreground">
              Doctor
              <InfoTip text="Runs checks for model selection, API keys, and local services. Use this to verify setup." />
            </h2>
            <SettingsPanel render={() => (
            <div className="rounded-lg border border-border bg-card p-5 space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <div className="font-medium text-foreground">Diagnostics</div>
                  <p className="mt-1.5 text-sm text-muted-foreground leading-relaxed">
                    Run a quick health check for models and core skills.
                  </p>
                </div>
                <ButtonTip text="Run diagnostics for models, keys, and local services.">
                  <Button onClick={runDoctorChecks} disabled={doctorRunning} size="sm">
                    {doctorRunning ? 'Running…' : 'Run checks'}
                  </Button>
                </ButtonTip>
              </div>
              {doctorChecks.length > 0 && (
                <div className="space-y-3">
                  {doctorChecks.map((check) => (
                    <div key={check.id} className="flex items-start gap-3 rounded-xl border border-border/60 p-4">
                      {check.status === 'ok' && <CheckCircle2 className="h-5 w-5 text-success" />}
                      {check.status === 'warning' && <AlertCircle className="h-5 w-5 text-warning" />}
                      {check.status === 'error' && <AlertCircle className="h-5 w-5 text-destructive" />}
                      <div>
                        <div className="text-sm font-medium text-foreground">{check.title}</div>
                        <p className="text-xs text-muted-foreground">{check.message}</p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
            )} />
          </section>

          <section>
            <h2 className="mb-4 text-base font-medium text-foreground">
              About
              <InfoTip text="App version, platform, and links. No installs required." />
            </h2>
            <SettingsPanel render={() => (
            <div className="rounded-lg border border-border bg-card p-5">
              <div className="flex items-center gap-4">
                <img
                  src={appIcon}
                  alt="Open Deskmate"
                  className="h-12 w-12 rounded-xl"
                />
                <div>
                  <div className="font-medium text-foreground">Open Deskmate</div>
                  <div className="text-sm text-muted-foreground">Version {appVersion || 'loading...'}</div>
                  <div className="text-sm text-muted-foreground">Platform {appPlatform || 'unknown'}</div>
                  <button
                    type="button"
                    className="mt-1 text-sm text-primary underline"
                    onClick={() => void getAccomplish().openExternal('https://github.com/CarlHakim/open-deskmate/releases/latest')}
                  >
                    View latest release and downloads
                  </button>
                </div>
              </div>
              <p className="mt-4 text-sm text-muted-foreground leading-relaxed">
              Open Deskmate is a local computer-use AI agent platform for Windows with multi-agent workspaces, per-agent model/provider overrides, Active Automation Mode, heartbeat scheduling, and private/shared skill creation (including agent-generated skills). It integrates with channels like WhatsApp, Telegram, Slack, Discord, Google Chat, Signal, iMessage, Microsoft Teams, and WebChat, with an optional always-on assistant experience you control locally.
              </p>
            </div>
            )} />
          </section>
          </>
        )}

        {creatingUserSkill && (
        <Dialog
          open={creatingUserSkill}
          onOpenChange={(next) => {
            setCreatingUserSkill(next);
            if (!next) {
              syncUserSkillTextFields({
                newSkillId: '',
                newSkillName: '',
                newSkillDesc: '',
              });
            }
          }}
        >
          <DialogContent className="w-[92vw] max-w-lg">
            <DialogHeader>
              <DialogTitle>New skill</DialogTitle>
            </DialogHeader>
            <div className="space-y-4">
              <div className="grid gap-1.5">
                <label className="text-xs text-muted-foreground">Skill ID (folder name)</label>
                <input
                  ref={newUserSkillIdInputRef}
                  defaultValue={newUserSkillId}
                  onBlur={(e) => setNewUserSkillId(e.target.value)}
                  className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                  placeholder="e.g. camsnap"
                />
                <div className="text-[11px] text-muted-foreground">
                  Letters, numbers, dash, underscore. Stored under your managed skills directory.
                </div>
              </div>
              <div className="grid gap-1.5">
                <label className="text-xs text-muted-foreground">Name (optional)</label>
                <input
                  ref={newUserSkillNameInputRef}
                  defaultValue={newUserSkillName}
                  onBlur={(e) => setNewUserSkillName(e.target.value)}
                  className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                  placeholder="Human-friendly name"
                />
              </div>
              <div className="grid gap-1.5">
                <label className="text-xs text-muted-foreground">Description (optional)</label>
                <input
                  ref={newUserSkillDescInputRef}
                  defaultValue={newUserSkillDesc}
                  onBlur={(e) => setNewUserSkillDesc(e.target.value)}
                  className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                  placeholder="One-liner: what this skill is for"
                />
              </div>
              <div className="flex items-center justify-end gap-2">
                <Button
                  variant="outline"
                  onClick={() => setCreatingUserSkill(false)}
                  disabled={savingUserSkill}
                >
                  Cancel
                </Button>
                <Button onClick={handleCreateUserSkill} disabled={savingUserSkill}>
                  {savingUserSkill ? 'Creating…' : 'Create'}
                </Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>
        )}

        {importingUserSkillZip && (
        <Dialog
          open={importingUserSkillZip}
          onOpenChange={(next) => {
            setImportingUserSkillZip(next);
            if (!next) {
              void resetImportZipState();
            }
          }}
        >
          <DialogContent className="w-[92vw] max-w-2xl">
            <DialogHeader>
              <DialogTitle>Import skill from ZIP</DialogTitle>
            </DialogHeader>

            <div className="space-y-4">
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant={importZipMode === 'github' ? 'default' : 'outline'}
                  onClick={() => setImportZipMode('github')}
                  disabled={importZipInspecting || importZipInstalling}
                >
                  GitHub ZIP
                </Button>
                <Button
                  size="sm"
                  variant={importZipMode === 'local' ? 'default' : 'outline'}
                  onClick={() => setImportZipMode('local')}
                  disabled={importZipInspecting || importZipInstalling}
                >
                  Local ZIP
                </Button>
              </div>

              {importZipMode === 'github' ? (
                <div className="grid gap-1.5">
                  <label className="text-xs text-muted-foreground">GitHub URL (repo or .zip)</label>
                  <input
                    ref={importZipUrlInputRef}
                    defaultValue={importZipUrl}
                    onBlur={(e) => setImportZipUrl(e.target.value)}
                    className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                    placeholder="https://github.com/owner/repo or https://.../archive/refs/heads/main.zip"
                    disabled={importZipInspecting || importZipInstalling}
                  />
                  <div className="text-[11px] text-muted-foreground">
                    We download and scan for <code className="rounded bg-muted px-1 py-0.5">SKILL.md</code> files. Nothing is installed until you confirm.
                  </div>
                </div>
              ) : (
                <div className="grid gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs text-muted-foreground">Local .zip</div>
                      <div className="text-xs text-foreground truncate">
                        {importZipLocalPath || 'No file selected'}
                      </div>
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => void handlePickImportZipLocal()}
                      disabled={importZipInspecting || importZipInstalling}
                    >
                      Choose file
                    </Button>
                  </div>
                </div>
              )}

              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void handleInspectImportZip()}
                  disabled={importZipInspecting || importZipInstalling}
                >
                  {importZipInspecting ? 'Inspecting…' : 'Inspect ZIP'}
                </Button>
                {importZipSession && (
                  <span className="text-xs text-muted-foreground">
                    Found {importZipCandidates.length} skill{importZipCandidates.length === 1 ? '' : 's'}
                  </span>
                )}
              </div>

              {importZipCandidates.length > 0 && (
                <div className="space-y-3">
                  <div className="grid gap-1.5">
                    <label className="text-xs text-muted-foreground">Skill in ZIP</label>
                    <select
                      value={importZipSelected?.relPath || ''}
                      onChange={(e) => {
                        const selected = importZipCandidates.find((c) => c.relPath === e.target.value) || null;
                        setImportZipSelected(selected);
                        syncUserSkillTextFields({ importZipDestId: selected?.skillId || '' });
                      }}
                      className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                      disabled={importZipInspecting || importZipInstalling}
                    >
                      {importZipCandidates.map((c) => (
                        <option key={c.relPath} value={c.relPath}>
                          {c.name} ({c.relPath})
                        </option>
                      ))}
                    </select>
                    {importZipSelected?.description && (
                      <div className="text-[11px] text-muted-foreground">{importZipSelected.description}</div>
                    )}
                  </div>

                  <div className="grid gap-1.5">
                    <label className="text-xs text-muted-foreground">Destination skill ID (folder name)</label>
                    <input
                      ref={importZipDestIdInputRef}
                      defaultValue={importZipDestId}
                      onBlur={(e) => setImportZipDestId(e.target.value)}
                      className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                      placeholder="e.g. my-skill"
                      disabled={importZipInspecting || importZipInstalling}
                    />
                  </div>

                  <label className="flex items-center gap-2 text-xs text-muted-foreground">
                    <input
                      type="checkbox"
                      checked={importZipOverwrite}
                      onChange={(e) => setImportZipOverwrite(e.target.checked)}
                      disabled={importZipInspecting || importZipInstalling}
                    />
                    Overwrite if a skill with this ID already exists
                  </label>

                  <div className="flex items-center justify-end gap-2">
                    <Button
                      variant="outline"
                      onClick={() => setImportingUserSkillZip(false)}
                      disabled={importZipInspecting || importZipInstalling}
                    >
                      Cancel
                    </Button>
                    <Button
                      onClick={() => void handleInstallImportZip()}
                      disabled={importZipInspecting || importZipInstalling}
                    >
                      {importZipInstalling ? 'Installing…' : 'Install'}
                    </Button>
                  </div>
                </div>
              )}

              {importZipError && (
                <div className="text-xs text-destructive">{importZipError}</div>
              )}
            </div>
          </DialogContent>
        </Dialog>
        )}

        {showHeartbeatAutomationModeDialog && (
        <Dialog
          open={showHeartbeatAutomationModeDialog}
          onOpenChange={(next) => {
            if (!next) {
              setShowHeartbeatAutomationModeDialog(false);
            }
          }}
        >
          <DialogContent className="w-[92vw] max-w-md">
            <DialogHeader>
              <DialogTitle>Enable Active Automation Mode</DialogTitle>
            </DialogHeader>
            <div className="space-y-4">
              <p className="text-sm text-muted-foreground">
                Heartbeat requires Active Automation Mode to be enabled for this agent.
              </p>
              <div className="flex items-center justify-end gap-2">
                <Button
                  variant="outline"
                  onClick={() => {
                    setShowHeartbeatAutomationModeDialog(false);
                    setAgentHeartbeatEnabled(false);
                  }}
                >
                  Cancel
                </Button>
                <Button
                  onClick={() => {
                    setAgentLoopEnabled(true);
                    setAgentHeartbeatEnabled(true);
                    setShowHeartbeatAutomationModeDialog(false);
                  }}
                >
                  Enable mode
                </Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>
        )}

        {Boolean(sharingUserSkill) && (
        <Dialog
          open={Boolean(sharingUserSkill)}
          onOpenChange={(next) => {
            if (!next) {
              setSharingUserSkill(null);
              setShareUserSkillScope('private');
              setShareUserSkillAgentIds([]);
              setShareUserSkillError(null);
            }
          }}
        >
          <DialogContent className="w-[92vw] max-w-xl">
            <DialogHeader>
              <DialogTitle>
                {sharingUserSkill ? `Share skill: ${sharingUserSkill.name}` : 'Share skill'}
              </DialogTitle>
            </DialogHeader>
            <div className="space-y-4">
              <div className="text-xs text-muted-foreground">
                Agent-created skills default to private. You can keep it private, share with selected agents, or share with all agents.
              </div>
              <div className="grid gap-1">
                <label className="text-xs text-muted-foreground">Sharing scope</label>
                <select
                  value={shareUserSkillScope}
                  onChange={(e) => setShareUserSkillScope((e.target.value as 'private' | 'selected' | 'all') || 'private')}
                  className="rounded-md border border-input bg-background px-3 py-2 text-sm"
                >
                  <option value="private">Private to owner agent</option>
                  <option value="selected">Share with selected agents</option>
                  <option value="all">Share with all agents</option>
                </select>
              </div>
              {shareUserSkillScope === 'selected' && (
                <div className="grid gap-2">
                  <div className="text-xs text-muted-foreground">Selected agents</div>
                  <div className="max-h-56 overflow-auto rounded-md border border-border p-2 space-y-2">
                    {agents
                      .filter((agent) => agent.id !== (sharingUserSkill?.visibilityOwnerAgentId || ''))
                      .map((agent) => {
                        const checked = shareUserSkillAgentIds.includes(agent.id);
                        return (
                          <label key={agent.id} className="flex items-center justify-between gap-2 text-sm">
                            <span>{agent.name}</span>
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) => toggleShareAgentId(agent.id, e.target.checked)}
                            />
                          </label>
                        );
                      })}
                  </div>
                </div>
              )}
              {shareUserSkillError && <p className="text-xs text-destructive">{shareUserSkillError}</p>}
              <div className="flex items-center justify-end gap-2">
                <Button
                  variant="outline"
                  onClick={() => {
                    setSharingUserSkill(null);
                    setShareUserSkillScope('private');
                    setShareUserSkillAgentIds([]);
                    setShareUserSkillError(null);
                  }}
                  disabled={savingShareUserSkill}
                >
                  Cancel
                </Button>
                <Button onClick={handleSaveShareUserSkill} disabled={savingShareUserSkill}>
                  {savingShareUserSkill ? 'Saving…' : 'Save sharing'}
                </Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>
        )}

        {skillAssistantOpen && (
        <Dialog
          open={skillAssistantOpen}
          onOpenChange={(next) => {
            setSkillAssistantOpen(next);
            if (!next) {
              setSkillAssistantError(null);
              setSkillAssistantAnswer('');
              setSkillAssistantDraftContent('');
            }
          }}
        >
          <DialogContent className="w-[92vw] max-w-3xl max-h-[80vh] overflow-hidden flex flex-col">
            <DialogHeader>
              <DialogTitle>Skill Assistant</DialogTitle>
            </DialogHeader>
            <div className="flex-1 overflow-auto space-y-3">
              <div className="text-xs text-muted-foreground">
                Ask how to configure or edit a skill using your current app setup.
                {' '}
                Model:
                {' '}
                <span className="font-medium text-foreground">
                  {skillAssistantModelOverrideEnabled
                    ? formatSelectedModelLabel(normalizeSkillAssistantSelectedModel())
                    : `Global (${formatSelectedModelLabel(selectedModel)})`}
                </span>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="grid min-w-0 gap-1">
                  <label className="text-xs text-muted-foreground">Mode</label>
                  <select
                    key={`skill-assistant-mode-${skillAssistantFormVersion}`}
                    ref={skillAssistantModeInputRef}
                    defaultValue={skillAssistantMode}
                    className="w-full min-w-0 max-w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                  >
                    <option value="general">General</option>
                    <option value="configure">Configure</option>
                    <option value="edit">Edit</option>
                  </select>
                </div>
                <div className="grid min-w-0 gap-1">
                  <label className="text-xs text-muted-foreground">Skill (optional)</label>
                  <select
                    key={`skill-assistant-target-${skillAssistantFormVersion}`}
                    ref={skillAssistantTargetInputRef}
                    defaultValue={skillAssistantTargetValue}
                    className="w-full min-w-0 max-w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                  >
                    <option value="">Auto-detect from your message</option>
                    {skillAssistantTargets.map((entry) => {
                      const fullLabel = `${entry.name} (${entry.source}/${entry.id})`;
                      const shortLabel = fullLabel.length > 72 ? `${fullLabel.slice(0, 69)}...` : fullLabel;
                      return (
                        <option key={entry.value} value={entry.value} title={fullLabel}>
                          {shortLabel}
                        </option>
                      );
                    })}
                  </select>
                </div>
              </div>

              <div className="grid gap-1">
                <label className="text-xs text-muted-foreground">Question</label>
                <textarea
                  key={`skill-assistant-question-${skillAssistantFormVersion}`}
                  ref={skillAssistantQuestionInputRef}
                  defaultValue={skillAssistantQuestion}
                  rows={4}
                  className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                  placeholder="Example: For camera-snapshot-analysis, exactly what config keys should I set and with what values?"
                />
              </div>

              {skillAssistantAnswer && (
                <div className="grid gap-1">
                  <label className="text-xs text-muted-foreground">Assistant response</label>
                  <textarea
                    readOnly
                    value={skillAssistantAnswer}
                    rows={10}
                    className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm font-mono"
                  />
                </div>
              )}
              {skillAssistantError && <p className="text-xs text-destructive">{skillAssistantError}</p>}
            </div>
            <div className="mt-4 flex items-center justify-end gap-2">
              <Button variant="outline" onClick={() => setSkillAssistantOpen(false)} disabled={skillAssistantLoading}>
                Close
              </Button>
              <Button onClick={() => void handleAskSkillAssistant()} disabled={skillAssistantLoading}>
                {skillAssistantLoading ? 'Asking...' : 'Ask Assistant'}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
        )}

        {Boolean(editingUserSkill) && (
        <Dialog
          open={Boolean(editingUserSkill)}
          onOpenChange={(next) => {
            if (!next) {
              setEditingUserSkill(null);
              syncUserSkillTextFields({ editingContent: '' });
            }
          }}
        >
          <DialogContent className="w-[92vw] max-w-3xl max-h-[80vh] overflow-hidden flex flex-col">
            <DialogHeader>
              <DialogTitle>{editingUserSkill ? `Edit skill: ${editingUserSkill.name}` : 'Edit skill'}</DialogTitle>
            </DialogHeader>
            <div className="flex-1 overflow-auto space-y-3">
              {editingUserSkill && (
                <div className="text-xs text-muted-foreground">
                  <div>
                    Source: <span className="font-medium text-foreground">{editingUserSkill.source}</span>
                  </div>
                  <div className="mt-1">
                    File: <code className="rounded bg-muted px-1 py-0.5">{editingUserSkill.filePath}</code>
                  </div>
                </div>
              )}
              <textarea
                ref={editingUserSkillContentRef}
                defaultValue={editingUserSkillContent}
                onBlur={(e) => setEditingUserSkillContent(e.target.value)}
                className="w-full min-h-[360px] rounded-md border border-input bg-background px-3 py-2 text-sm font-mono"
                spellCheck={false}
              />
            </div>
            <div className="mt-4 flex items-center justify-end gap-2">
              <Button
                variant="outline"
                onClick={() => openSkillAssistantDialog({
                  mode: 'edit',
                  skill: editingUserSkill,
                  draftContent: readUserSkillTextFields().editingContent,
                  question: 'What should I change in this skill and why?',
                })}
                disabled={savingUserSkill}
              >
                Ask Assistant
              </Button>
              <Button
                variant="outline"
                onClick={() => {
                  setEditingUserSkill(null);
                  syncUserSkillTextFields({ editingContent: '' });
                }}
                disabled={savingUserSkill}
              >
                Close
              </Button>
              <Button onClick={handleSaveUserSkill} disabled={savingUserSkill || !editingUserSkill?.editable}>
                {savingUserSkill ? 'Saving…' : 'Save'}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
        )}

        {Boolean(configuringUserSkill) && (
        <Dialog
          open={Boolean(configuringUserSkill)}
          onOpenChange={(next) => {
            if (!next) {
              setConfiguringUserSkill(null);
              syncUserSkillTextFields({ configuringJson: '' });
              setConfiguringUserSkillError(null);
            }
          }}
        >
          <DialogContent className="w-[92vw] max-w-3xl max-h-[80vh] overflow-hidden flex flex-col">
            <DialogHeader>
              <DialogTitle>
                {configuringUserSkill ? `Configure skill: ${configuringUserSkill.name}` : 'Configure skill'}
              </DialogTitle>
            </DialogHeader>
            <div className="flex-1 overflow-auto space-y-3">
              {configuringUserSkill && (
                <div className="text-xs text-muted-foreground">
                  <div>
                    Skill key:{' '}
                    <code className="rounded bg-muted px-1 py-0.5">{configuringUserSkill.skillKey}</code>
                  </div>
                  <div className="mt-1">
                    Required config keys come from <code className="rounded bg-muted px-1 py-0.5">metadata.opendeskmate.requires.config</code>.
                  </div>
                  <div className="mt-1">
                    Paths without <code className="rounded bg-muted px-1 py-0.5">skills.</code> are treated as local to this skill config (for example <code className="rounded bg-muted px-1 py-0.5">camera.nodes</code>).
                  </div>
                </div>
              )}
              {configuringRequiredConfigPaths.length > 0 && (
                <div className="rounded-md border border-border/70 bg-muted/20 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs font-medium text-foreground">Required fields</div>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={handleInsertRequiredSkillConfig}
                      disabled={
                        configuringRequiredConfigStatus.filter((entry) => entry.localPath && !entry.satisfied).length === 0
                      }
                    >
                      Add missing fields
                    </Button>
                  </div>
                  <div className="mt-2 space-y-1">
                    {configuringRequiredConfigStatus.map((entry) => (
                      <div key={entry.path} className="flex items-center justify-between gap-2 text-xs">
                        <code className="rounded bg-muted px-1 py-0.5 text-foreground">{entry.path}</code>
                        <span className={entry.satisfied ? 'text-success' : 'text-warning'}>
                          {entry.satisfied ? 'Set' : 'Missing'}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              <textarea
                ref={configuringUserSkillJsonRef}
                defaultValue={configuringUserSkillJson}
                onBlur={(e) => setConfiguringUserSkillJson(e.target.value)}
                className="w-full min-h-[320px] rounded-md border border-input bg-background px-3 py-2 text-sm font-mono"
                spellCheck={false}
              />
              {configuringUserSkillError && (
                <p className="text-xs text-destructive">{configuringUserSkillError}</p>
              )}
            </div>
            <div className="mt-4 flex items-center justify-end gap-2">
              <Button
                variant="outline"
                onClick={() => openSkillAssistantDialog({
                  mode: 'configure',
                  skill: configuringUserSkill,
                  draftContent: readUserSkillTextFields().configuringJson,
                  question: 'What config do I need to set for this skill?',
                })}
                disabled={savingUserSkillConfig}
              >
                Ask Assistant
              </Button>
              <Button
                variant="outline"
                onClick={() => {
                  setConfiguringUserSkill(null);
                  syncUserSkillTextFields({ configuringJson: '' });
                  setConfiguringUserSkillError(null);
                }}
                disabled={savingUserSkillConfig}
              >
                Close
              </Button>
              <Button onClick={handleSaveUserSkillConfig} disabled={savingUserSkillConfig}>
                {savingUserSkillConfig ? 'Saving…' : 'Save'}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
        )}
        <DeferredSearchAuditDialog open={searchAuditOpen} onOpenChange={setSearchAuditOpen} />
      </DialogContent>
    </Dialog>
  );
}

