/** These definitions are shared by the shipped MCP tools and the controlled wording trial. */
export const toolWording = {
  search: ['Search available toolsets and capabilities by keyword.', 'For an unfamiliar task, search for a capability, e.g. {"query":"browser"}.'],
  describe: ['Describe a named tool or capability.', 'For a known name, inspect its purpose before enabling it, e.g. {"name":"research"}.'],
  enabled_list: ['List the enabled tools and toolsets for the current task.', 'To check what you can already call, pass {}.'],
  enable: ['Enable a relevant toolset for the current task.', 'After locating a needed toolset, activate it, e.g. {"toolsetIds":["research"],"reason":"Read the selected public source."}.'],
  get_runtime_logs: ['Read application runtime logs.', 'Inspect server startup and preview errors here. Use a prior nextCursor to continue.'],
  get_terminal_snapshot: ['Read the active terminal and recent output.', 'Inspect interactive shell output, e.g. a command the user just entered in Terminal 1.'],
  get_page_snapshot: ['Inspect preview title, controls, labels and console errors.', 'Use this to find semantic selectors or a control label before clicking.'],
  capture_full_page_preview: ['Capture the entire preview as a PNG with dimensions and clipping status.', 'Use for a screenshot that includes content below the current viewport.'],
  capture_preview_screenshot: ['Capture the visible preview as a PNG with dimensions.', 'Use to see only the viewport that the user is currently looking at.'],
  run_quality_checks: ['Run selected project checks and return outcomes.', 'Use kinds to request build, tests or lint. Use detailed to inspect the raw failure output.'],
} as const;
export type WordingMode = 'standard' | 'examples';
export function toolDescription(name: string, mode: WordingMode): string | undefined {
  const entry = Object.hasOwn(toolWording, name) ? toolWording[name as keyof typeof toolWording] : undefined;
  return entry && (mode === 'examples' ? entry.join(' ') : entry[0]);
}
