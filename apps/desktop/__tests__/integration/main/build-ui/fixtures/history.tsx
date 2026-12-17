import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';

function History() {
  const [query, setQuery] = useState('');
  return <main>
    <svg width="200" height="100"><g onClick={() => setQuery('Chart')}>
      <rect id="annual-column" role="button" aria-label="Annual growth" width="50" height="80" />
    </g></svg>
    {query === 'Chart' && <p>Annual growth +702k</p>}
    <input id="history-search" type="search" value={query} onChange={event => setQuery(event.target.value)} />
    <p>{query === 'Coffee' ? '1 filter active' : 'Showing your whole log.'}</p>
    {query && <button onClick={() => setQuery('')}>Clear filters</button>}
  </main>;
}

createRoot(document.getElementById('root')!).render(<History />);
