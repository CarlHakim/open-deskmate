import type { UserSkillEntry } from '@accomplish/shared';

type Skill = Pick<UserSkillEntry, 'id' | 'name' | 'description'>;
const stop = new Set('the this that then with from for and into using please should build task help make create output check file'.split(' '));
function words(value: string) {
  return new Set((value.toLowerCase().match(/[\p{L}\p{N}]+/gu) || []).filter(w => w.length >= 2 && !stop.has(w)));
}

/** Match complete terms and weight rare task words above shared catalog vocabulary. */
export function rankSkills<T extends Skill>(skills: T[], query: string, limit = 2): T[] {
  const requested = words(query);
  const phrase = ' ' + [...(query.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])].join(' ') + ' ';
  const entries = skills.map(skill => ({skill, title: words(skill.id + ' ' + skill.name), metadata: words(skill.description || '')}));
  const frequencies = new Map<string,number>();
  for (const entry of entries) for (const term of new Set([...entry.title,...entry.metadata])) {
    frequencies.set(term,(frequencies.get(term) ?? 0) + 1);
  }
  const scored = entries.map(({skill,title,metadata}) => {
    let score = 0;
    for (const token of requested) {
      if (!title.has(token) && !metadata.has(token)) continue;
      const frequency = frequencies.get(token)!;
      score += Math.log(1 + entries.length / frequency) * (title.has(token) ? 3 : 1);
    }
    for (const name of [skill.id,skill.name]) {
      const exact = (name.toLowerCase().match(/[\p{L}\p{N}]+/gu) || []).join(' ');
      if (exact && phrase.includes(' ' + exact + ' ')) { score += 12; break; }
    }
    return { skill,score };
  });
  return scored.filter(entry => entry.score > 0).sort((a,b) => b.score - a.score || a.skill.id.localeCompare(b.skill.id))
    .slice(0,limit).map(entry => entry.skill);
}

export function measureSkillSelection() {
  const catalog = [
    {id:'ledger',name:'Ledger reconciliation',description:'Reconcile invoice totals and settlement discrepancies'},
    {id:'csv',name:'CSV export',description:'Serialize records as a delimited table'},
    {id:'accessibility',name:'Accessibility review',description:'Inspect keyboard navigation and contrast'},
    {id:'palette',name:'Color palette',description:'Review brand color and contrast'},
    {id:'log',name:'Runtime log review',description:'Inspect runtime crash logs and stack traces'},
    {id:'test',name:'Regression suite',description:'Run regression tests'},
  ];
  const labels: Array<[string,string[]]> = [
    ['Reconcile invoice settlement discrepancies and export CSV', ['ledger','csv']],
    ['Review keyboard navigation and brand contrast', ['accessibility','palette']],
    ['Inspect runtime crash logs and run regression tests', ['log','test']],
    ['Export the invoice totals as a delimited table', ['ledger','csv']],
    ['Inspect keyboard navigation using a regression suite', ['accessibility','test']],
  ];
  let hits = 0;
  for (const [query,relevant] of labels) hits += rankSkills(catalog,query).filter(skill => relevant.includes(skill.id)).length;
  return { cases:labels.length, precisionAtTwo:hits/(2*labels.length), recallAtTwo:hits/labels.reduce((n,[,ids]) => n+ids.length,0) };
}
