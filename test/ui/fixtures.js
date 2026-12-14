import { vi } from 'vitest';

export const now = '2026-12-10T12:00:00Z';
export const names = ['Алекс', 'Борис', 'Виктор', 'Глеб'];
export const alternate = [names[2], names[0], names[3]];
export const podium = names.slice(0, 3);
export const noRecords = ['none', 'none', 'none'];
export const marks = ['sb', 'pb', 'none'];

export const international = {
  id: 'isu-test', source: 'isu', title: 'Тестовый кубок ISU',
  start: '2026-12-11', end: '2026-12-12', defaultGroup: 'senior',
};
export const russian = {
  id: 'ru-test', source: 'ru', title: 'Тестовый кубок ФФККР',
  start: '2026-12-11', end: '2026-12-12', defaultGroup: 'ms',
};
export const scope = {
  user_id: 'account-a', event_id: international.id, category_id: 'senior', discipline: 'men',
};

export function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

export function createFixtures({ event = international, rows = [] } = {}) {
  const stored = structuredClone(rows);
  const unexpectedRequests = [];
  const roster = { status: 'current', athletes: names.map(name => ({ name })) };
  const groups = {
    ...(event.source === 'ru' ? { ms: { men: roster } } : {
      senior: { men: roster },
      junior: { men: roster, women: roster },
    }),
  };
  const fetch = vi.fn(async input => {
    const url = new URL(input, 'http://localhost');
    if (url.origin === 'http://localhost' && url.pathname === '/api/entries') {
      const id = url.searchParams.get('event');
      if (id === null) return Response.json({ events: [event], sources: {} });
      if (id === event.id) return Response.json({ event, status: 'current', groups });
    }
    unexpectedRequests.push(url.href);
    throw new Error('Unexpected fetch: ' + url.href);
  });

  let account = scope.user_id;
  let onAuthChange;
  const session = () => ({ user: { id: account } });
  const read = vi.fn(async filter => ({
    data: stored.filter(row => Object.entries(filter).every(([key, value]) => row[key] === value))
      .map(({ section, names, records }) => structuredClone({ section, names, records })),
    error: null,
  }));
  const commit = ({ names, records, ...key }) => {
    const index = stored.findIndex(row => Object.entries(key).every(([field, value]) => row[field] === value));
    const row = structuredClone({ ...key, names, records });
    if (index < 0) stored.push(row);
    else stored[index] = row;
    return { data: structuredClone({ names, records }), error: null };
  };
  const write = vi.fn(async row => commit(row));
  const supabase = {
    auth: {
      getSession: async () => ({ data: { session: session() }, error: null }),
      onAuthStateChange: listener => {
        onAuthChange = listener;
        return { data: { subscription: { unsubscribe: () => { onAuthChange = undefined; } } } };
      },
    },
    from(table) {
      if (table !== 'predictions') throw new Error('Unexpected table: ' + table);
      return {
        select: () => ({ match: filter => ({ abortSignal: signal => read(filter, signal) }) }),
        upsert: (row, options) => ({
          select: () => ({ single: () => ({ abortSignal: signal => write(row, options, signal) }) }),
        }),
      };
    },
  };

  return {
    fetch, read, write, supabase, commit, unexpectedRequests,
    changeAccount(id) {
      account = id;
      onAuthChange('SIGNED_IN', session());
    },
  };
}

export function installDomStubs() {
  vi.stubGlobal('matchMedia', query => ({
    matches: false,
    media: query,
    addEventListener() {},
    removeEventListener() {},
  }));
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
}
