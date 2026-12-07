import type { OpenCodeToolUseMessage } from '@accomplish/shared';

/** Reads and host checks can be attempted again without replaying a delivery or edit. */
export function isObservationTool(name: string): boolean {
  return /^(read|glob|grep|list|ls|webfetch|websearch|read_file|list_files|search_files)$/.test(name)
    || /(?:^|_)get_(?:runtime_status|runtime_logs|terminal_snapshot|page_snapshot|git_summary)$/.test(name)
    || /(?:^|_)(?:run_quality_checks|capture_preview_screenshot|capture_full_page_preview)$/.test(name);
}

export function observedToolOutcome(state: OpenCodeToolUseMessage['part']['state'], tool: string) {
  const exit = state.metadata?.exit ?? state.metadata?.exitCode;
  const exitCode = typeof exit === 'number' && Number.isInteger(exit) ? exit : undefined;
  let failure: 'tool-error' | 'exit-code' | 'result-error' | undefined =
    state.status === 'error' ? 'tool-error' : exitCode !== undefined && exitCode !== 0 ? 'exit-code' : undefined;
  if (!failure && /^(?:mcp__|build_runtime_tools_|node_tools_|workboard_)/i.test(tool)
    && typeof state.output === 'string' && state.output.length <= 1_000_000 && state.output.trimStart().startsWith('{')) {
    try {
      const envelope = JSON.parse(state.output);
      if (envelope?.isError === true || envelope?.ok === false) failure = 'result-error';
    } catch { /* Plain tool output can begin with a brace. */ }
  }
  return { status: failure ? 'error' as const : 'completed' as const, failure, exitCode };
}
