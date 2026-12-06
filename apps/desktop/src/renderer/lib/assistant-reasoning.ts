interface AssistantReasoningParts {
  reasoning: string;
  answer: string;
  hasReasoning: boolean;
}

export function splitAssistantReasoningContent(content: string): AssistantReasoningParts {
  const source = String(content || '');
  const answerParts: string[] = [];
  const reasoningParts: string[] = [];
  const reasoningTagPattern = 'think|thinks|thinking|reasoning';
  const openTagPattern = new RegExp(`<(${reasoningTagPattern})>`, 'gi');
  const closeTagPattern = new RegExp(`</(?:${reasoningTagPattern})>`, 'i');
  let cursor = 0;

  while (cursor < source.length) {
    openTagPattern.lastIndex = cursor;
    const openMatch = openTagPattern.exec(source);
    const orphanCloseMatch = closeTagPattern.exec(source.slice(cursor));
    if (orphanCloseMatch && (!openMatch || cursor + orphanCloseMatch.index < openMatch.index)) {
      const closeStart = cursor + orphanCloseMatch.index;
      const closeEnd = closeStart + orphanCloseMatch[0].length;
      const reasoning = source.slice(cursor, closeStart);
      if (reasoning.trim()) reasoningParts.push(reasoning.trim());
      cursor = closeEnd;
      continue;
    }

    if (!openMatch) break;

    const before = source.slice(cursor, openMatch.index);
    if (before.trim()) answerParts.push(before.trim());

    const reasoningStart = openTagPattern.lastIndex;
    const closeMatch = closeTagPattern.exec(source.slice(reasoningStart));

    if (!closeMatch) {
      const fallbackReasoning = source.slice(reasoningStart);
      if (fallbackReasoning.trim()) reasoningParts.push(fallbackReasoning.trim());
      cursor = source.length;
      break;
    }

    const closeStart = reasoningStart + closeMatch.index;
    const closeEnd = closeStart + closeMatch[0].length;
    const reasoning = source.slice(reasoningStart, closeStart);
    if (reasoning.trim()) reasoningParts.push(reasoning.trim());
    cursor = closeEnd;
  }

  const after = source.slice(cursor);
  if (after.trim()) answerParts.push(after.trim());

  const reasoning = reasoningParts.join('\n\n').trim();
  return {
    reasoning,
    answer: answerParts.join('\n\n').trim(),
    hasReasoning: reasoning.length > 0,
  };
}
