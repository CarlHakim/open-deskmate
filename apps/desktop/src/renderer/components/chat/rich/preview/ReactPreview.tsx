import { parse } from '@babel/parser';
import type { Node, JSXElement } from '@babel/types';
import { createElement, Fragment, useMemo, useState, type ReactNode, type SyntheticEvent } from 'react';
import { invalid } from './markup';

type Value = number | string | boolean | null;
type State = Map<string, Value>;
type Update = (name: string, value: () => Value) => void;

const tags = new Set(
  (
    'div span p main section article aside header footer h1 h2 h3 h4 h5 h6 label button input select option output ' +
    'small strong em b i br hr ul ol li dl dt dd details summary progress meter table thead tbody tr th td code pre'
  ).split(' ')
);
const attrs = new Set('aria-label title checked disabled min max step value open placeholder'.split(' '));
const styles = new Set(
  (
    'color backgroundColor background padding margin border borderRadius fontSize fontFamily fontWeight textAlign ' +
    'lineHeight display gap alignItems justifyContent flex flexDirection flexWrap width maxWidth height maxHeight gridTemplateColumns'
  ).split(' ')
);
const math = new Map<string, (...args: number[]) => number>([
  ['round', Math.round],
  ['floor', Math.floor],
  ['ceil', Math.ceil],
  ['sqrt', Math.sqrt],
  ['abs', Math.abs],
  ['max', Math.max],
  ['min', Math.min],
  ['pow', Math.pow],
  ['sin', Math.sin],
  ['cos', Math.cos],
]);

function unsupported(): never {
  throw Error(
    'Use a single JSX component with local useState controls and simple expressions. Scripts and external libraries cannot run here.'
  );
}

function compute(operator: string, a: Value, b: Value): Value {
  const x = Number(a);
  const y = Number(b);
  switch (operator) {
    case '+':
      return typeof a === 'string' || typeof b === 'string' ? String(a) + String(b) : x + y;
    case '-':
      return x - y;
    case '*':
      return x * y;
    case '/':
      return x / y;
    case '%':
      return x % y;
    case '**':
      return x ** y;
    case '>':
      return x > y;
    case '<':
      return x < y;
    case '>=':
      return x >= y;
    case '<=':
      return x <= y;
    case '===':
      return a === b;
    case '!==':
      return a !== b;
    default:
      return unsupported();
  }
}

function callName(node: Node) {
  if (node.type === 'Identifier') return node.name;
  if (
    node.type === 'MemberExpression' &&
    !node.computed &&
    node.object.type === 'Identifier' &&
    node.object.name === 'React' &&
    node.property.type === 'Identifier'
  )
    return node.property.name;
}

// Interpret a small data-only subset of JSX as React elements. No input is transpiled,
// evaluated, imported or passed to the DOM as markup. Bindings hold only scalar values.
export function previewTree(program: Node[], state: State, update: Update): ReactNode {
  const vars = new Map<string, Value>();
  const setters = new Map<string, string>();
  let remaining = 5000;
  let characters = 120000;
  function value(node: Node): Value {
    if (--remaining < 0) throw Error(invalid);
    const result = evaluate(node);
    if (typeof result === 'string' && (result.length > 8000 || (characters -= result.length) < 0))
      throw Error(invalid);
    return result;
  }

  function evaluate(node: Node): Value {
    switch (node.type) {
      case 'StringLiteral':
      case 'NumericLiteral':
      case 'BooleanLiteral':
        return node.value;
      case 'NullLiteral':
        return null;
      case 'Identifier':
        return vars.has(node.name) ? vars.get(node.name)! : unsupported();
      case 'TemplateLiteral':
        return node.quasis
          .map(
            (part, index) =>
              part.value.raw + (node.expressions[index] ? String(value(node.expressions[index])) : '')
          )
          .join('');
      case 'BinaryExpression':
        return compute(node.operator, value(node.left), value(node.right));
      case 'LogicalExpression': {
        const a = value(node.left);
        if (node.operator === '&&') return a && value(node.right);
        if (node.operator === '||') return a || value(node.right);
        return a ?? value(node.right);
      }
      case 'ConditionalExpression':
        return value(node.test) ? value(node.consequent) : value(node.alternate);
      case 'UnaryExpression': {
        if (node.operator === '!') return !value(node.argument);
        if (node.operator === '-') return -Number(value(node.argument));
        if (node.operator === '+') return Number(value(node.argument));
        return unsupported();
      }
      case 'MemberExpression':
        if (
          !node.computed &&
          node.object.type === 'MemberExpression' &&
          !node.object.computed &&
          node.object.object.type === 'Identifier' &&
          node.object.property.type === 'Identifier' &&
          node.object.property.name === 'target' &&
          node.property.type === 'Identifier'
        ) {
          const key = node.object.object.name + '.' + node.property.name;
          if (vars.has(key)) return vars.get(key)!;
        }
        return unsupported();
      case 'CallExpression': {
        const { callee, arguments: args } = node;
        if (callee.type === 'Identifier' && args.length === 1) {
          if (callee.name === 'Number') return Number(value(args[0]));
          if (callee.name === 'String') return String(value(args[0]));
          if (callee.name === 'parseFloat') return parseFloat(String(value(args[0])));
          if (callee.name === 'parseInt') return parseInt(String(value(args[0])), 10);
        }
        if (callee.type === 'MemberExpression' && !callee.computed && callee.property.type === 'Identifier') {
          const key = callee.property.name;
          if (callee.object.type === 'Identifier' && callee.object.name === 'Math' && math.has(key)) {
            return math.get(key)!(...args.map((arg) => Number(value(arg))));
          }
          if (key === 'toFixed')
            return Number(value(callee.object)).toFixed(
              Math.min(12, Math.max(0, args[0] ? Number(value(args[0])) : 0))
            );
          if (key === 'toLocaleString') return Number(value(callee.object)).toLocaleString();
        }
        return unsupported();
      }
      default:
        return unsupported();
    }
  }

  function handler(fn: Node) {
    if (
      fn.type !== 'ArrowFunctionExpression' ||
      fn.body.type !== 'CallExpression' ||
      fn.body.callee.type !== 'Identifier' ||
      fn.body.arguments.length !== 1
    )
      return unsupported();
    const key = setters.get(fn.body.callee.name);
    const arg = fn.body.arguments[0];
    const param = fn.params[0];
    if (!key) return unsupported();
    return (event: SyntheticEvent<HTMLInputElement>) => {
      update(key, () => {
        if (param?.type === 'Identifier') {
          vars.set(param.name + '.value', event.currentTarget.value);
          vars.set(param.name + '.valueAsNumber', event.currentTarget.valueAsNumber);
          vars.set(param.name + '.checked', event.currentTarget.checked);
        }
        if (arg.type === 'ArrowFunctionExpression' && arg.params[0]?.type === 'Identifier') {
          vars.set(arg.params[0].name, vars.get(key)!);
          return value(arg.body);
        }
        return value(arg);
      });
    };
  }

  function properties(node: JSXElement) {
    const props: Record<string, unknown> = {};
    for (const attr of node.openingElement.attributes) {
      if (attr.type !== 'JSXAttribute' || attr.name.type !== 'JSXIdentifier') return unsupported();
      const name = attr.name.name;
      const expression = attr.value?.type === 'JSXExpressionContainer' ? attr.value.expression : attr.value;
      if (name === 'className' || name === 'key') continue;
      if (name === 'style' && expression?.type === 'ObjectExpression') {
        const style: Record<string, Value> = {};
        for (const property of expression.properties) {
          if (
            property.type !== 'ObjectProperty' ||
            property.key.type !== 'Identifier' ||
            !styles.has(property.key.name)
          )
            continue;
          const val = value(property.value);
          if (
            /^[\w.,% #()+-]{1,160}$/.test(String(val)) &&
            !/(?:url|image|src|var|repeat|attr)\s*\(/i.test(String(val))
          ) {
            style[property.key.name] = val;
          }
        }
        props.style = style;
      } else if (['onClick', 'onChange', 'onInput'].includes(name) && expression) {
        props[name] = handler(expression);
      } else if (name === 'type' && expression) {
        const type = value(expression);
        if (typeof type !== 'string' || !['number', 'range', 'checkbox', 'text', 'button'].includes(type))
          return unsupported();
        props.type = type;
      } else if (attrs.has(name)) props[name] = expression ? value(expression) : true;
      else return unsupported();
    }
    return props;
  }

  function render(node: Node): ReactNode {
    if (--remaining < 0) throw Error(invalid);
    if (node.type === 'ConditionalExpression')
      return render(value(node.test) ? node.consequent : node.alternate);
    if (node.type === 'LogicalExpression' && node.operator === '&&')
      return value(node.left) ? render(node.right) : null;
    if (node.type === 'JSXEmptyExpression') return null;
    if (node.type !== 'JSXElement' && node.type !== 'JSXFragment') return value(node);
    const children = node.children.map((child) => {
      if (child.type === 'JSXText') return child.value.replace(/\s+/g, ' ');
      if (child.type === 'JSXExpressionContainer') return render(child.expression);
      return render(child);
    });
    if (node.type === 'JSXFragment') return createElement(Fragment, null, ...children);
    const name = node.openingElement.name;
    if (name.type !== 'JSXIdentifier' || !tags.has(name.name)) return unsupported();
    const props = properties(node);
    if (name.name === 'button') props.type = 'button';
    if (name.name === 'input') props.autoComplete = 'off';
    if (['input', 'br', 'hr'].includes(name.name) && children.length) return unsupported();
    return createElement(name.name, props, ...children);
  }

  function declarations(list: Node[]): ReactNode {
    for (const node of list) {
      if (node.type === 'ImportDeclaration' && node.source.value === 'react') continue;
      if (node.type === 'ExportDefaultDeclaration') return declarations([node.declaration]);
      if (node.type === 'FunctionDeclaration' || node.type === 'ArrowFunctionExpression') {
        return node.body.type === 'BlockStatement' ? declarations(node.body.body) : render(node.body);
      }
      if (node.type === 'JSXElement' || node.type === 'JSXFragment') return render(node);
      if (node.type === 'ExpressionStatement') return render(node.expression);
      if (node.type === 'ReturnStatement' && node.argument) return render(node.argument);
      if (node.type !== 'VariableDeclaration') return unsupported();
      for (const { id, init } of node.declarations) {
        if (!init) return unsupported();
        if (init.type === 'ArrowFunctionExpression') return declarations([init]);
        if (id.type === 'Identifier') {
          vars.set(id.name, value(init));
        } else if (
          id.type === 'ArrayPattern' &&
          init.type === 'CallExpression' &&
          callName(init.callee) === 'useState' &&
          init.arguments.length === 1 &&
          id.elements[0]?.type === 'Identifier' &&
          id.elements[1]?.type === 'Identifier'
        ) {
          const name = id.elements[0].name;
          vars.set(name, state.has(name) ? state.get(name)! : value(init.arguments[0]));
          setters.set(id.elements[1].name, name);
        } else return unsupported();
      }
    }
    return unsupported();
  }
  return declarations(program);
}

export default function ReactPreview({ source }: { source: string }) {
  const [values, setValues] = useState<State>(new Map());
  const [error, setError] = useState('');
  const program = useMemo(() => {
    if (source.length > 32000) return;
    try {
      return parse(source, { sourceType: 'module', plugins: ['jsx', 'typescript'] }).program.body;
    } catch {
      return;
    }
  }, [source]);
  let content: ReactNode;
  try {
    if (!program) throw Error('Provide a complete JSX component under 32,000 characters.');
    content = previewTree(program, values, (key, read) => {
      try {
        setValues(new Map(values).set(key, read()));
        setError('');
      } catch {
        setError('This interaction requires an unsupported expression.');
      }
    });
  } catch (reason) {
    content = <p>{reason instanceof Error ? reason.message : 'Preview unavailable.'}</p>;
  }
  return (
    <div className="ra-pane not-prose text-sm">
      <div className="ra-fill isolate max-h-[60vh] overflow-auto break-words bg-card p-3 [contain:paint] [&_button]:rounded-md [&_button]:border [&_button]:px-2 [&_button]:py-1 [&_input]:max-w-full [&_input]:rounded [&_input]:border [&_input]:bg-background [&_input]:p-1 [&_select]:bg-background">
        {content}
      </div>
      {error && <p role="status">{error}</p>}
      <div className="flex items-center justify-between gap-2 p-2 text-xs text-muted-foreground">
        <span>Local JSX preview · Limited to built-in controls and calculations</span>
        <button
          type="button"
          className="underline"
          onClick={() => {
            setValues(new Map());
            setError('');
          }}
        >
          Reset
        </button>
      </div>
    </div>
  );
}
