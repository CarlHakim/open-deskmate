import { useCallback, useEffect, useRef, useState } from 'react';
import type { BuildWorkspaceBaselineCaptureResult, BuildWorkspaceBaselineResolveResult } from '@accomplish/shared';
import { getAccomplish } from '@/lib/accomplish';

type Checkpoint = BuildWorkspaceBaselineCaptureResult;
type List = { key: string; items: Checkpoint[]; selected: string | null };
const empty: List = { key: '', items: [], selected: null };

export function useBuildCheckpoints(agentId: string | null | undefined, workspace: string, scopeId: string | null) {
  const [list, setList] = useState<List>(empty);
  const [listError, setListError] = useState('');
  const generation = useRef(0);
  const keyOf = useCallback((scope: string) => JSON.stringify([agentId, workspace || '.', scope]), [agentId, workspace]);
  const key = scopeId ? keyOf(scopeId) : '';
  useEffect(() => {
    const request = ++generation.current;
    setListError('');
    if (!scopeId || !agentId) return;
    let active = true;
    void getAccomplish().listBuildWorkspaceBaselines({ agentId, relativePath: workspace || '.', scopeId })
      .then(items => {
        if (!active || request !== generation.current) return;
        setList(current => ({ key, items,
          selected: current.key === key && items.some(item => item.baselineId === current.selected)
            ? current.selected : items[0]?.baselineId ?? null }));
      })
      .catch(error => {
        if (active && request === generation.current) setListError(error instanceof Error ? error.message : 'Could not load Build checkpoints.');
      });
    return () => { active = false; };
  }, [agentId, workspace, scopeId, key]);

  const capture = useCallback(async (scope: string) => {
    if (!agentId) throw new Error('Choose a Build agent first.');
    const scopeKey = keyOf(scope);
    const result = await getAccomplish().captureBuildWorkspaceBaseline({ agentId, relativePath: workspace || '.', scopeId: scope });
    // Load persisted entries as well, including earlier conflicts after a restart.
    const items = await getAccomplish().listBuildWorkspaceBaselines({ agentId, relativePath: workspace || '.', scopeId: scope });
    generation.current++;
    setList({ key: scopeKey, items, selected: result.baselineId });
    setListError('');
    return result.baselineId;
  }, [agentId, keyOf, workspace]);

  const applyResolution = useCallback((result: BuildWorkspaceBaselineResolveResult) => {
    generation.current++;
    setList(current => {
      if (current.key !== key) return current;
      const needsReview = !!result.reviewFiles?.length;
      const items = needsReview
        ? current.items.map(item => item.baselineId === result.baselineId ? { ...item, reviewFiles: result.reviewFiles } : item)
        : current.items.filter(item => item.baselineId !== result.baselineId);
      return { key, items, selected: needsReview ? result.baselineId : items[0]?.baselineId ?? null };
    });
  }, [key]);

  const select = useCallback((id: string) => {
    setList(current => current.key === key && current.items.some(item => item.baselineId === id)
      ? { ...current, selected: id } : current);
  }, [key]);
  const visible = list.key === key ? list : empty;
  return { checkpoints: visible.items, pendingDiffBaselineId: visible.selected, capture, select, applyResolution, listError };
}
