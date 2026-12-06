import { describe, expect, test } from 'vitest';
import {
  BUILD_AI_TESTS_INSTRUCTION,
  buildAiTestsInstruction,
} from '@/lib/build-ai-tests-instruction';

describe('build AI tests instruction', () => {
  test('does not inject anything when switched off', () => {
    expect(buildAiTestsInstruction(false)).toBeNull();
  });

  test('injects the exact configured instruction when switched on', () => {
    expect(buildAiTestsInstruction(true)).toBe(BUILD_AI_TESTS_INSTRUCTION);
    expect(BUILD_AI_TESTS_INSTRUCTION).toMatch(/For code changes, add or update focused automated tests/);
    expect(BUILD_AI_TESTS_INSTRUCTION).toMatch(/without repeatedly rerunning unchanged checks/);
  });
});

