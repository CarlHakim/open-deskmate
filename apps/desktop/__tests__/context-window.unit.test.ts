import { describe, expect, it } from 'vitest';
import { computeContextStats } from '@main/services/context/context-math';
import { computeCompactionThresholds } from '@main/services/context/compaction-thresholds';
import { trimHistoryToFit } from '@main/services/context/trim-history';
import { compactSessionLines, type SessionLine } from '@main/services/context/session-history';
import { normalizeOpenCodeUsage, normalizeProviderUsage } from '@main/services/context/usage-normalize';
import type { OpenCodeStepFinishMessage } from '@accomplish/shared';

describe('compactSessionLines', () => {
  it('retains pinned turns and recent history in order with logarithmic estimation work', () => {
    const lines: SessionLine[] = Array.from({ length: 2048 }, (_, i) => ({
      role: 'user', content: String(i), pinned: i === 1,
    }));
    let estimates = 0;
    const result = compactSessionLines(lines, remaining => {
      estimates++;
      return remaining.length <= 3;
    });
    expect(result.included).toEqual([lines[1], lines[2046], lines[2047]]);
    expect(result.dropped).toHaveLength(2045);
    expect(estimates).toBeLessThanOrEqual(12);
    expect(compactSessionLines(lines, () => false).included).toEqual([]);
  });
});

describe('computeContextStats', () => {
  it('computes pct + remaining + safeRemainingForReply', () => {
    const stats = computeContextStats({
      contextLimitTokens: 1000,
      promptTokens: 500,
      maxOutputTokens: 200,
      headroomSafetyTokens: 100,
    });

    expect(stats.contextLimitTokens).toBe(1000);
    expect(stats.promptTokens).toBe(500);
    expect(stats.usedPct).toBeCloseTo(0.5);
    expect(stats.remainingInput).toBe(500);
    expect(stats.safeRemainingForReply).toBe(200);
  });
});

describe('trimHistoryToFit', () => {
  it('compacts oldest messages until safeRemainingForReply reaches the cushion target', () => {
    const systemTextBase = 'x'.repeat(800); // ~200 tokens
    const newMessageText = 'y'.repeat(400); // ~100 tokens
    const historyLines = Array.from({ length: 8 }).map((_, i) => ({
      role: i % 2 === 0 ? 'user' : 'assistant',
      content: 'h'.repeat(300), // ~75 tokens per line (+ formatting)
    }));

    const contextLimitTokens = 510;
    const thresholds = computeCompactionThresholds({ contextLimitTokens });
    const result = trimHistoryToFit({
      provider: 'openai',
      contextLimitTokens,
      maxOutputTokens: 100,
      headroomSafetyTokens: 50,
      systemTextBase,
      newMessageText,
      historyLines,
      summaryAfterDropped: 6,
    });

    expect(result.droppedMessages).toBeGreaterThan(0);
    // Token estimation is heuristic, so allow a 1-token rounding wiggle.
    expect(result.context.safeRemainingForReply).toBeGreaterThanOrEqual(thresholds.targetTokens - 1);
  });

  it('inserts a summary when more than N messages are dropped', () => {
    const systemTextBase = 'x'.repeat(800); // ~200 tokens
    const newMessageText = 'y'.repeat(400); // ~100 tokens
    const historyLines = Array.from({ length: 20 }).map((_, i) => ({
      role: i % 2 === 0 ? 'user' : 'assistant',
      content: `line-${i} ` + 'h'.repeat(260),
    }));

    const result = trimHistoryToFit({
      provider: 'openai',
      contextLimitTokens: 700,
      maxOutputTokens: 100,
      headroomSafetyTokens: 50,
      systemTextBase,
      newMessageText,
      historyLines,
      summaryAfterDropped: 6,
    });

    expect(result.droppedMessages).toBeGreaterThan(6);
    expect(result.summaryInserted).toBe(true);
    expect(result.summaryText).toMatch(/Session compaction summary \(auto\):/);
  });
});

describe('normalizeOpenCodeUsage', () => {
  it('maps OpenCode step_finish tokens into NormalizedUsage', () => {
    const msg: OpenCodeStepFinishMessage = {
      type: 'step_finish',
      part: {
        id: 'prt_1',
        sessionID: 'ses_1',
        messageID: 'msg_1',
        type: 'step-finish',
        reason: 'end_turn',
        tokens: {
          input: 10,
          output: 5,
          reasoning: 2,
          cache: { read: 3, write: 0 },
        },
      },
    };

    const usage = normalizeOpenCodeUsage(msg);
    expect(usage).not.toBeNull();
    expect(usage?.inputTokens).toBe(10);
    expect(usage?.outputTokens).toBe(7);
    expect(usage?.totalTokens).toBe(20);
    expect(usage?.cachedInputTokens).toBe(3);
    expect(usage?.inputHitTokens).toBe(3);
    expect(usage?.inputMissTokens).toBe(10);
    expect(usage?.estimated).toBe(false);
  });
});

it('counts cache and reasoning once across separate and inclusive provider fields', () => {
  const openai = normalizeProviderUsage('openai', {
    prompt_tokens: 1000, prompt_tokens_details: { cached_tokens: 900 },
    completion_tokens: 10, completion_tokens_details: { reasoning_tokens: 4 },
  });
  const anthropic = normalizeProviderUsage('anthropic', {
    input_tokens: 80, cache_creation_input_tokens: 20, cache_read_input_tokens: 900, output_tokens: 10,
  });
  const openCode = normalizeOpenCodeUsage({ type: 'step_finish', part: {
    tokens: { input: 80, cache: { read: 900, write: 20 }, output: 6, reasoning: 4 },
  } } as OpenCodeStepFinishMessage);
  for (const usage of [openai, anthropic, openCode]) {
    expect(usage).toMatchObject({ totalTokens: 1010, inputHitTokens: 900, outputTokens: 10 });
  }
});
