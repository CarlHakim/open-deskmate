(() => {
  const id = (name) => document.getElementById(name);
  const all = (selector, node = document) => Array.from(node.querySelectorAll(selector));
  const theme = document.querySelector('.theme');
  function updateTheme() {
    const dark = document.documentElement.dataset.theme === 'dark';
    theme.textContent = dark ? '☀' : '☾';
    theme.title = 'Switch to ' + (dark ? 'light' : 'dark') + ' theme';
    theme.setAttribute('aria-label', theme.title);
    theme.hidden = false;
  }
  theme.onclick = () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem('odm-theme', next);
    } catch {}
    updateTheme();
  };
  updateTheme();
  const browse = document.querySelector('.guide-index button');
  if (browse)
    browse.onclick = () => {
      const open = browse.getAttribute('aria-expanded') !== 'true';
      browse.setAttribute('aria-expanded', open);
      browse.textContent = open ? 'Close sections −' : 'Browse sections +';
    };
  const query = id('query');
  document.addEventListener('keydown', (event) => {
    if (
      event.key !== '/' ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      event.target.matches('input,textarea,[contenteditable]') ||
      document.querySelector('dialog[open]')
    )
      return;
    event.preventDefault();
    if (query) query.focus();
    else location.href = '/guides/#search';
  });
  const words = (input) => input.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (query) {
    const focus = () => {
      if (location.hash === '#search') query.focus();
    };
    focus();
    window.addEventListener('hashchange', focus);
    let index;
    const status = document.querySelector('.search output'),
      results = id('results');
    query.oninput = async () => {
      results.replaceChildren();
      if (!words(query).length) {
        status.textContent = '';
        return;
      }
      status.textContent = 'Searching…';
      try {
        index ??= fetch('/search.json').then((response) => response.json());
        const pages = await index;
        const terms = words(query);
        if (!terms.length) return;
        const matches = pages.filter((p) =>
          terms.every((t) =>
            (p.title + ' ' + p.group + ' ' + p.description + ' ' + p.text).toLowerCase().includes(t)
          )
        );
        const rank = (p) => terms.filter((t) => p.title.toLowerCase().includes(t)).length;
        const links = matches
          .sort((a, b) => rank(b) - rank(a))
          .map((p) => {
            const a = document.createElement('a'),
              strong = document.createElement('strong');
            a.href = p.route;
            strong.textContent = p.title + ' · ' + p.group;
            const pos = p.text.toLowerCase().indexOf(terms[0]);
            a.append(
              strong,
              pos < 0
                ? p.description
                : (pos > 45 ? '…' : '') + p.text.slice(Math.max(0, pos - 45), pos + 110) + '…'
            );
            return a;
          });
        results.replaceChildren(...links);
        status.textContent = links.length
          ? links.length + ' matching page' + (links.length === 1 ? '' : 's')
          : 'No matches. Try fewer words.';
      } catch {
        index = null;
        status.textContent = 'Search unavailable. Browse the sections below or try again.';
      }
    };
  }
  all('.filter').forEach((box) => {
    const input = box.querySelector('input'),
      items = all('[data-key]', box);
    input.oninput = () => {
      const terms = words(input);
      for (const item of items) item.hidden = !terms.every((t) => item.dataset.key.includes(t));
      const count = items.filter((i) => !i.hidden).length;
      box.querySelector('output').textContent = count
        ? count + ' of ' + items.length + ' connectors'
        : 'No matches. Try another name or action.';
    };
    input.oninput();
  });
  all('.annotated').forEach((figure) => {
    const pins = all('[data-note]', figure),
      toggle = figure.querySelector('[data-pins]'),
      caption = figure.querySelector('figcaption');
    pins.forEach(
      (pin) =>
        (pin.onclick = () => {
          pins.forEach((p) => p.setAttribute('aria-pressed', String(p === pin)));
          const title = document.createElement('strong');
          title.textContent = pin.getAttribute('aria-label');
          caption.replaceChildren(title, ' ' + pin.dataset.note);
        })
    );
    toggle.onclick = () => {
      pins.forEach((p) => (p.hidden = !p.hidden));
      caption.hidden = pins[0].hidden;
      toggle.textContent = caption.hidden ? 'Show annotations' : 'Hide annotations';
    };
  });
  if (!id('demo')) return;
  function choose(selector, callback) {
    const buttons = all(selector);
    buttons.forEach(
      (button, i) =>
        (button.onclick = () => {
          buttons.forEach((b) => b.setAttribute('aria-pressed', String(b === button)));
          callback(button, i);
        })
    );
  }
  choose('[data-sample]', (button) =>
    all('.sample').forEach((s) => (s.hidden = s.id !== button.dataset.sample))
  );
  choose(
    '.steps button',
    (_, i) =>
      (id('explain').textContent = [
        'The agent reads relevant files and identifies the cause of the issue.',
        'Review the proposed changes and how the agent will check them.',
        'The agent updates the affected files in the chosen workspace.',
        'Run the agreed checks and review the results and file changes.',
      ][i])
  );
  function calculate() {
    id('quantity').value = id('units').value;
    id('price').value = '€' + id('cost').value;
    id('total').value = 'Total €' + id('units').value * id('cost').value;
  }
  id('units').oninput = id('cost').oninput = calculate;
  calculate();
  function checklist() {
    id('complete').value = all('#answer input:checked').length + ' of 2 complete';
  }
  all('#answer input').forEach((c) => (c.onchange = checklist));
  checklist();
  id('draft').onclick = () => (id('followup').value = 'Explain how to check the mobile navigation.');
  id('alternative').onclick = () =>
    (id('followup').value = 'Suggest a different way to review the layout before launch.');
  const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];
  let values, table;
  function render() {
    id('chart-swap').textContent = table ? 'Show chart' : 'Edit table';
    id('bars').replaceChildren(
      ...days.map((day, i) => {
        const el = document.createElement(table ? 'label' : 'button');
        el.textContent = day;
        if (table) {
          const input = document.createElement('input');
          input.type = 'number';
          input.min = 0;
          input.max = 100;
          input.value = values[i];
          input.onchange = () => {
            input.value = values[i] = Math.round(Math.max(0, Math.min(100, Number(input.value))));
          };
          el.append(input);
        } else {
          const bar = document.createElement('span');
          bar.textContent = values[i];
          bar.style.height = 24 + (105 * values[i]) / Math.max(...values, 1) + 'px';
          el.prepend(bar);
          el.onclick = () =>
            (id('insight').textContent =
              day + ' · ' + values[i] + ' of ' + values.reduce((a, b) => a + b) + ' tickets');
        }
        return el;
      })
    );
    id('insight').textContent = table ? 'Set daily totals from 0 to 100.' : 'Select a bar to inspect a day.';
  }
  id('chart-swap').onclick = () => {
    table = !table;
    render();
  };
  id('chart-reset').onclick = () => {
    values = [6, 11, 8, 15, 12];
    table = false;
    render();
  };
  id('chart-reset').click();
})();
