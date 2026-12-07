/** Factor only the two known numeric defaults. Arbitrary code has no inferred controls. */
export function sourceControls(baseline: string, candidate: string): string[] {
  const trigger = baseline.replace(' : 0.03;', ' : 0.04;');
  const target = baseline.replace(' : 0.07;', ' : 0.08;');
  const both = trigger.replace(' : 0.07;', ' : 0.08;');
  return trigger !== baseline && target !== baseline && both === candidate ? [trigger, target] : [];
}

export function interaction(predictions: number[][][], score: (i: number, output: number[]) => boolean[]) {
  if (predictions.length !== 4 || predictions.some(arm => !arm.length || arm.length !== predictions[0].length))
    throw new Error('All four ablation arms must complete with identical cases.');
  const arms = predictions.map((outputs, arm) => {
    const checks = outputs.map((out, i) => score(i, out));
    return { name: ['Installed defaults', 'Trigger only', 'Target only', 'Both changes'][arm],
      criteria: checks.flat().filter(Boolean).length, tasks: checks.filter(item => item.every(Boolean)).length };
  });
  const delta = (key: 'criteria' | 'tasks') => arms[3][key] - arms[1][key] - arms[2][key] + arms[0][key];
  return { arms, criteriaDelta: delta('criteria'), tasksDelta: delta('tasks') };
}
