export const BUILD_AI_TESTS_INSTRUCTION = 'For code changes, add or update focused automated tests, run relevant checks and fix regressions. If appropriate and missing, add a lightweight test setup. Report unrelated failures or blockers without repeatedly rerunning unchanged checks.';

export function buildAiTestsInstruction(enabled: boolean): string | null {
  return enabled ? BUILD_AI_TESTS_INSTRUCTION : null;
}

