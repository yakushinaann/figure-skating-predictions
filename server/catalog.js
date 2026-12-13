import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { createEntriesService } from './entries.js';
import { isuCatalog, isuEntries } from './isu.js';
import { russianCatalog, russianEntries } from './fsrussia.js';
import { download } from './source-utils.js';

const archived = [
  { id: 'finlandia', title: 'Finlandia Trophy 2026', start: '2026-11-20', end: '2026-11-21' },
  { id: 'nhk', title: 'NHK Trophy 2026', start: '2026-11-27', end: '2026-11-29' },
].map(event => ({ ...event, source: 'isu', season: '2026/2027', defaultGroup: 'senior' }));

const imports = {
  isu: { calendar: isuCatalog, entries: isuEntries },
  ru: { calendar: russianCatalog, entries: russianEntries },
};
const ttl = 10 * 60 * 1000;

function staleGroups(groups) {
  return Object.fromEntries(Object.entries(groups).map(([group, entries]) => [
    group,
    Object.fromEntries(Object.entries(entries).map(([discipline, list]) => [
      discipline, list.athletes ? { ...list, status: 'stale' } : { status: 'unavailable' },
    ])),
  ]));
}

function mergeLists(previous, lists, timestamp) {
  const groups = staleGroups(previous);
  for (const { group, discipline, roster, error } of lists) {
    groups[group] ??= {};
    if (roster) {
      groups[group][discipline] = { ...roster, checkedAt: timestamp };
    } else if (!groups[group][discipline]?.athletes) {
      groups[group][discipline] = { status: error ? 'unavailable' : 'unpublished' };
    }
  }
  return groups;
}

export function createCatalogService({ cachePath, legacyPath, request = fetch, now = () => new Date(), logger = console }) {
  let downloads = 0;
  const waiting = [];
  async function read(url, options) {
    if (downloads >= 6) await new Promise(resolve => waiting.push(resolve));
    else downloads++;
    try {
      return await download(url, request, options);
    } finally {
      if (waiting.length) waiting.shift()();
      else downloads--;
    }
  }
  const legacy = createEntriesService({
    cachePath: legacyPath,
    request: async url => new Response(await read(url)),
  });
  let writeQueue = Promise.resolve();
  const pending = new Map();
  const initial = readFile(cachePath, 'utf8').then(JSON.parse).then(cache => {
    if (cache.version !== 1 || !cache.events || !cache.details || !cache.sources) throw new Error('Invalid catalog cache');
    return cache;
  }).catch(error => {
    if (error.code !== 'ENOENT') logger.warn('Catalog cache:', error.message);
    return { version: 1, events: {}, details: {}, sources: {} };
  });

  async function persist(state) {
    const json = JSON.stringify(state);
    const save = writeQueue.then(async () => {
      const temporary = cachePath + '.' + randomUUID() + '.tmp';
      await mkdir(dirname(cachePath), { recursive: true });
      try {
        await writeFile(temporary, json, { flag: 'wx' });
        await rename(temporary, cachePath);
      } finally {
        await rm(temporary, { force: true });
      }
    });
    writeQueue = save.catch(error => logger.warn('Catalog cache write:', error.message));
    await writeQueue;
  }

  function once(key, action) {
    if (!pending.has(key)) pending.set(key, action().finally(() => pending.delete(key)));
    return pending.get(key);
  }

  async function catalog(force) {
    const state = await initial;
    await Promise.all(Object.entries(imports).map(([source, importer]) => once(source, async () => {
      const previous = state.sources[source];
      const timestamp = now();
      if (!force && previous?.checkedAt && timestamp - Date.parse(previous.checkedAt) < ttl) return;
      try {
        const result = await importer.calendar(read, timestamp, error => logger.warn(source, error.message));
        for (const event of result.events) state.events[event.id] = event;
        state.sources[source] = {
          status: result.partial ? 'stale' : 'current',
          checkedAt: timestamp.toISOString(),
          version: result.partial ? previous?.version : timestamp.toISOString(),
        };
        await persist(state);
      } catch (error) {
        logger.warn(source + ' calendar:', error.message);
        state.sources[source] = {
          status: previous?.version || Object.values(state.events).some(event => event.source === source) ? 'stale' : 'unavailable',
          checkedAt: timestamp.toISOString(),
          version: previous?.version,
        };
      }
    })));
    return {
      events: Object.values({ ...Object.fromEntries(archived.map(event => [event.id, event])), ...state.events }),
      sources: state.sources,
    };
  }

  async function details(id, force) {
    const state = await initial;
    let event = state.events[id] ?? archived.find(entry => entry.id === id);
    if (!event) {
      const result = await catalog(false);
      event = result.events.find(entry => entry.id === id);
    }
    if (!event) return null;
    return once('event:' + id, async () => {
      const previous = state.details[id];
      const timestamp = now();
      if (!force && previous && previous.event.page === event.page &&
          previous.event.start === event.start && timestamp - Date.parse(previous.checkedAt) < ttl) {
        return { ...previous, event };
      }
      let groups;
      let status = 'current';
      try {
        const isLegacy = archived.some(entry => entry.id === id);
        const lists = event.page ? await imports[event.source].entries(event, read, previous?.groups).catch(error => {
          if (!isLegacy) throw error;
          logger.warn(id + ' entries:', error.message);
          return [];
        }) : [];
        if (isLegacy && ['men', 'women'].some(discipline =>
          !lists.some(list => list.discipline === discipline && list.roster))) {
          // Existing checked IDZ1 data is sufficient for the read-only archive.
          const old = await readFile(legacyPath, 'utf8').then(JSON.parse).catch(() => null);
          const result = old?.events?.[id] ? old : await legacy();
          if (result.events?.[id]?.entries) {
            for (const [discipline, entry] of Object.entries(result.events[id].entries)) {
              if (entry.athletes?.length && !lists.some(list => list.discipline === discipline && list.roster)) {
                lists.push({ group: 'senior', discipline, roster: { ...entry, status: 'stale' } });
              }
            }
          } else if (!lists.length) {
            throw new Error('Legacy entries unavailable');
          }
        }
        groups = mergeLists(previous?.groups ?? {}, lists, timestamp.toISOString());
        status = lists.some(list => list.error) ? 'partial' : 'current';
      } catch (error) {
        logger.warn(id + ' entries:', error.message);
        groups = staleGroups(previous?.groups ?? {});
        status = 'unavailable';
      }
      const result = { event, status, groups, checkedAt: timestamp.toISOString() };
      state.details[id] = result;
      await persist(state);
      return result;
    });
  }

  return async ({ id, force = false } = {}) => id ? details(id, force) : catalog(force);
}

export function createCatalogMiddleware(options) {
  const service = createCatalogService(options);
  return async (request, response, next) => {
    const url = new URL(request.url, 'http://localhost');
    if (url.pathname !== '/api/entries' || request.method !== 'GET') return next();
    response.setHeader('Content-Type', 'application/json; charset=utf-8');
    response.setHeader('Cache-Control', 'no-store');
    try {
      const id = url.searchParams.get('event');
      const result = await service({ id, force: url.searchParams.get('refresh') === '1' });
      response.statusCode = result ? 200 : 404;
      response.end(JSON.stringify(result ?? { status: 'unavailable' }));
    } catch {
      response.statusCode = 503;
      response.end(JSON.stringify({ status: 'unavailable' }));
    }
  };
}
