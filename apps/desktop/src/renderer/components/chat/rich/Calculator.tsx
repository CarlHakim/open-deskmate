import { useState } from 'react';
import { useRichAnswer } from './context';
import type { Fields } from './answer-data';

type Variable = { name: string; label?: string; min: number; max: number; value: number; step?: number };
// Small arithmetic grammar, never JavaScript. A bounded expression is also used for plotting.
export function calculate(formula: string, values: Map<string, number>) {
  if (!formula || formula.length > 300) return NaN;
  const tokens = formula.match(/\d*\.?\d+(?:e[+-]?\d+)?|[A-Za-z]\w*|[^\s]/gi) || [];
  const precedence: Record<string, number> = { '+': 1, '-': 1, '*': 2, '/': 2, '^': 4 };
  let pos = 0;
  function parse(min = 1): number {
    const t = tokens[pos++];
    let value = NaN;
    if (t === '(') {
      value = parse();
      if (tokens[pos++] !== ')') return NaN;
    } else if (t === '-' || t === '+') value = (t === '-' ? -1 : 1) * parse(3);
    else if (values.has(t)) value = values.get(t)!;
    else if (t === 'pi') value = Math.PI;
    else if (['sin', 'cos', 'sqrt', 'log', 'abs', 'tan', 'exp', 'round'].includes(t) && tokens[pos] === '(') {
      value = Math[t as 'sin'](parse(5));
    } else value = Number(t);
    while (pos < tokens.length && Object.hasOwn(precedence, tokens[pos]) && precedence[tokens[pos]] >= min) {
      const op = tokens[pos++];
      const rhs = parse(precedence[op] + (op === '^' ? 0 : 1));
      value =
        op === '+'
          ? value + rhs
          : op === '-'
            ? value - rhs
            : op === '*'
              ? value * rhs
              : op === '/'
                ? value / rhs
                : value ** rhs;
    }
    return value;
  }
  const result = parse();
  return pos === tokens.length && Number.isFinite(result) ? result : NaN;
}

export function validCalculator(data: Fields) {
  return (
    typeof data.formula === 'string' &&
    data.formula.length <= 300 &&
    Array.isArray(data.variables) &&
    data.variables.length > 0 &&
    data.variables.length <= 12 &&
    data.variables.every(
      (v: Variable) =>
        v &&
        typeof v.name === 'string' &&
        /^[a-z]\w{0,31}$/i.test(v.name) &&
        (v.label === undefined || typeof v.label === 'string') &&
        [v.min, v.max, v.value].every(Number.isFinite) &&
        v.max > v.min &&
        v.min <= v.value &&
        v.value <= v.max &&
        (v.step === undefined || (Number.isFinite(v.step) && v.step > 0))
    ) &&
    new Set(data.variables.map((v) => v.name)).size === data.variables.length
  );
}
export function Calculator({ data }: { data: Fields }) {
  const { draft } = useRichAnswer();
  const variables = data.variables as Variable[];
  const formula = String(data.formula);
  const [values, set] = useState(() => new Map(variables.map((v) => [v.name, v.value])));
  const [axis, setAxis] = useState(0);
  const x = variables[axis];
  const result = calculate(formula, values);
  const samples = Array.from({ length: 101 }, (_, i) =>
    calculate(formula, new Map(values).set(x.name, x.min + ((x.max - x.min) * i) / 100))
  );
  const points = samples.filter(Number.isFinite);
  const min = Math.min(...points),
    max = Math.max(...points);
  const y = (v: number) => 94 - (88 * (v - min)) / (max - min || 1);
  const fmt = (n: number) =>
    Number.isFinite(n) ? n.toLocaleString(undefined, { maximumSignificantDigits: 9 }) : 'Undefined';
  return (
    <div className="space-y-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <code>{formula}</code>
        <output aria-live="polite" className="text-xl font-semibold text-primary">
          {fmt(result)} {typeof data.unit === 'string' && data.unit}
        </output>
      </div>
      {variables.map((v) => (
        <label key={v.name} className="flex flex-wrap items-center gap-2">
          {v.label || v.name}
          {(['range', 'number'] as const).map((type) => (
            <input
              key={type}
              type={type}
              aria-label={v.name + ' ' + type}
              className={type === 'range' ? 'min-w-16 flex-1' : 'w-24 rounded border bg-background p-1'}
              min={v.min}
              max={v.max}
              step={v.step || 'any'}
              value={values.get(v.name)}
              onChange={(e) => {
                const n = e.currentTarget.valueAsNumber;
                if (Number.isFinite(n)) set(new Map(values).set(v.name, Math.max(v.min, Math.min(v.max, n))));
              }}
            />
          ))}
        </label>
      ))}
      {points.length > 1 && (
        <>
          <label>
            Plot against{' '}
            <select
              className="rounded border bg-background px-2 py-1"
              value={axis}
              onChange={(e) => setAxis(Number(e.target.value))}
            >
              {variables.map((v, i) => (
                <option key={v.name} value={i}>
                  {v.label || v.name}
                </option>
              ))}
            </select>
          </label>
          <svg
            className="w-full rounded-md bg-muted/40 text-primary"
            viewBox="0 0 300 100"
            role="img"
            aria-label={'Range ' + fmt(min) + ' to ' + fmt(max)}
          >
            <path
              stroke="currentColor"
              fill="none"
              strokeWidth="1.5"
              d={samples
                .map((v, i) =>
                  Number.isFinite(v)
                    ? (Number.isFinite(samples[i - 1]) ? 'L' : 'M') + (i * 2.9 + 5) + ' ' + y(v)
                    : ''
                )
                .join(' ')}
            />
            {Number.isFinite(result) && (
              <circle
                fill="currentColor"
                cx={5 + (290 * (values.get(x.name)! - x.min)) / (x.max - x.min)}
                cy={y(result)}
                r="3"
              />
            )}
          </svg>
          <div className="flex justify-between">
            <span>{fmt(x.min)}</span>
            <span>
              Range {fmt(min)} – {fmt(max)}
            </span>
            {fmt(x.max)}
          </div>
        </>
      )}
      <button className="ra-btn" onClick={() => set(new Map(variables.map((v) => [v.name, v.value])))}>
        Reset
      </button>
      {draft && (
        <button
          className="ra-btn"
          onClick={() =>
            draft(
              'Explain the result for ' +
                formula +
                ' with ' +
                JSON.stringify(Object.fromEntries(values)) +
                ' = ' +
                fmt(result)
            )
          }
        >
          Ask about result
        </button>
      )}
    </div>
  );
}
