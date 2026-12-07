export type EvidenceEntry = { call: string; tool: string; reference: string; excerpt: string };

// Keep references and excerpts together as tool data. The original conversation
// and the order of native tool calls stay intact in either layout.
export function withRecentEvidence(output: string, entries: EvidenceEntry[]): string {
  const recent = entries.slice(-4).map(({ call, tool, reference, excerpt }) =>
    ({ call: call.slice(0, 128), tool: tool.slice(0, 96), reference: reference.slice(0, 330), excerpt: excerpt.slice(0, 180) }));
  if (!recent.length) return output;
  return output + '\n\n[Earlier tool results from this session]\n' + JSON.stringify(recent);
}
