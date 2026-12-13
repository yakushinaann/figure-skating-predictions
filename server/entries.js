import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { load } from 'cheerio';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { disciplines, events } from '../src/events.js';

const series = 'https://isu-skating.com/en/figure-skating/events/isu-grand-prix/';
const datePattern = /^\d{2}\.\d{2}\.\d{4}$/;
const countryPattern = /^[A-Z]{3}\d?$/;

function normalizeCity(city) {
  return city.replace(/\s*,\s*/g, ', ');
}

class Unpublished extends Error {}

function discover(html) {
  const $ = load(html);
  const tab = $('button').filter((_, button) => $(button).text().trim() === 'Entries');
  const grid = tab.closest('nav').parent().next().find('.event-documents-grid').first();
  if (tab.length !== 1 || !grid.length) throw new Error('Entries section not found');
  return Object.keys(disciplines).map(key => {
    const link = grid.find('a').filter((_, anchor) => $(anchor).find('h3').text().trim().toLowerCase() === key);
    if (!link.length) throw new Unpublished('Missing ISU document: ' + key);
    const url = new URL(link.attr('href'), series);
    const version = link.find('p').text().trim();
    if (link.length !== 1 || url.protocol !== 'https:' || !/\.pdf$/i.test(url.pathname) || !datePattern.test(version)) {
      throw new Error('Unexpected ISU link: ' + key);
    }
    return { key, url, version };
  });
}

function rowsOf(cells) {
  const rows = [];
  for (const cell of [...cells].sort((a, b) => b.y - a.y)) {
    const last = rows.at(-1);
    if (last && Math.abs(last.y - cell.y) < 2) last.cells.push(cell);
    else rows.push({ y: cell.y, cells: [cell] });
  }
  return rows.map(({ y, cells }) => ({
    y,
    cells,
    value: [...cells].sort((a, b) => a.x - b.x).map(cell => cell.value).join(' '),
  }));
}

function parseColumn(cells, header, centers) {
  const index = centers.indexOf(header.center);
  const left = index === 0 ? -Infinity : (header.center + centers[index - 1]) / 2;
  const right = index === centers.length - 1 ? Infinity : (header.center + centers[index + 1]) / 2;
  const rows = rowsOf(cells.filter(cell => cell.center > left && cell.center < right && cell.y < header.y - 2));
  const city = rows.find(row => /, [A-Z]{3}$/.test(row.value));
  const dates = rows.find(row => /^[A-Z][a-z]+\.? \d+\s*[–-].*, 2026$/.test(row.value));
  const total = rows.find(row => /^\d{1,2}$/.test(row.value) && row.y < (dates?.y ?? 0));
  if (!city || !dates || !total) throw new Error('Incomplete table: ' + header.value);

  const body = rows.filter(row => row.y < dates.y && row.y > total.y);
  const athletes = body.flatMap((row, index) => {
    const countries = row.cells.filter(cell => countryPattern.test(cell.value));
    if (!countries.length) return [];
    const previous = body[index - 1];
    const name = previous?.value;
    if (countries.length !== 1 || !name || !/^\p{L}[\p{L}\p{M} .’'-]+$/u.test(name) || previous.y - row.y > 18) {
      throw new Error('Invalid athlete row: ' + header.value);
    }
    return [{ name, country: countries[0].value }];
  });
  if (!athletes.length || athletes.length !== Number(total.value) || new Set(athletes.map(athlete => athlete.name)).size !== athletes.length) {
    throw new Error('Roster total mismatch: ' + header.value);
  }
  return { title: header.value + ' 2026', city: city.value, dates: dates.value, athletes };
}

async function parsePdf(bytes, key, version) {
  const document = getDocument({ data: new Uint8Array(bytes), useSystemFonts: true, isEvalSupported: false });
  try {
    const pdf = await document.promise;
    const results = {};
    for (let number = 1; number <= pdf.numPages; number++) {
      const page = await pdf.getPage(number);
      const { items } = await page.getTextContent();
      const cells = items.filter(item => item.str?.trim()).map(item => ({
        value: item.str.trim(),
        x: item.transform[4],
        y: item.transform[5],
        center: item.transform[4] + item.width / 2,
      }));
      const headers = events.map(event => cells.find(cell => event.titlePattern.test(cell.value)));
      if (headers.every(header => !header)) continue;
      const pdfDate = cells.find(cell => /^As of /.test(cell.value));
      const date = pdfDate?.value.match(/^As of (\w+) (\d{1,2}), (\d{4})$/);
      if (!date || !cells.some(cell => cell.value.toLowerCase() === key) ||
        !cells.some(cell => /Grand Prix.*2026\/27/i.test(cell.value))) {
        throw new Error('Unexpected PDF heading: ' + key);
      }
      const [, month, day, year] = date;
      const parsed = new Date(month + ' ' + day + ', ' + year + ' UTC');
      const pdfVersion = new Intl.DateTimeFormat('ru-RU', { timeZone: 'UTC' }).format(parsed);
      if (pdfVersion !== version) throw new Error('ISU version mismatch: ' + key);

      for (const [index, header] of headers.entries()) {
        if (!header) continue;
        const id = events[index].id;
        if (results[id]) throw new Error('Duplicate table: ' + id);
        const centers = cells.filter(cell => Math.abs(cell.y - header.y) < 2).map(cell => cell.center).sort((a, b) => a - b);
        results[id] = parseColumn(cells, header, centers);
      }
    }
    if (events.some(event => !results[event.id])) throw new Error('Missing competition table: ' + key);
    return results;
  } finally {
    await document.destroy();
  }
}

async function saveCache(path, data) {
  await mkdir(dirname(path), { recursive: true });
  const temp = path + '.' + randomUUID() + '.tmp';
  try {
    await writeFile(temp, JSON.stringify(data), { flag: 'wx' });
    await rename(temp, path);
  } finally {
    await unlink(temp).catch(error => { if (error.code !== 'ENOENT') throw error; });
  }
}

export function createEntriesService({ cachePath, request = fetch, logger = console } ) {
  let pending;
  let latest;
  async function download(url) {
    const response = await request(url, { signal: AbortSignal.timeout(12000), cache: 'no-store' });
    if (!response.ok) throw new Error('ISU HTTP ' + response.status);
    return response;
  }

  async function refresh() {
    if (!latest) {
      try {
        const cache = JSON.parse(await readFile(cachePath, 'utf8'));
        if (events.every(({ id }) => Object.keys(disciplines).every(key =>
          cache.events?.[id]?.entries?.[key]?.athletes?.length && typeof cache.fingerprints?.[key] === 'string'))) {
          latest = cache;
        }
      } catch (error) {
        if (error.code !== 'ENOENT') logger.warn('ISU cache:', error.message);
      }
    }
    try {
      const links = discover(await (await download(series)).text());
      const documents = await Promise.all(links.map(async link => {
        const bytes = await (await download(link.url)).arrayBuffer();
        const fingerprint = createHash('sha256').update(Buffer.from(bytes)).digest('hex');
        const unchanged = fingerprint === latest?.fingerprints[link.key];
        if (unchanged && link.version !== latest.events.finlandia.entries[link.key].version) {
          throw new Error('ISU metadata changed without a PDF revision: ' + link.key);
        }
        const tables = unchanged
          ? Object.fromEntries(events.map(({ id }) => [id, {
            ...latest.events[id], athletes: latest.events[id].entries[link.key].athletes,
          }]))
          : await parsePdf(bytes, link.key, link.version);
        return { ...link, fingerprint, unchanged, tables };
      }));

      if (!documents.every(document => document.unchanged)) {
        const next = { fingerprints: {}, events: {} };
        for (const document of documents) next.fingerprints[document.key] = document.fingerprint;
        for (const { id } of events) {
          const { title, city: rawCity, dates } = documents[0].tables[id];
          const city = normalizeCity(rawCity);
          const entries = {};
          for (const { key, version, url, tables } of documents) {
            const table = tables[id];
            if (table.title !== title || normalizeCity(table.city) !== city || table.dates !== dates) {
              throw new Error('ISU competition metadata mismatch: ' + id);
            }
            entries[key] = { version, source: String(url), athletes: table.athletes };
          }
          next.events[id] = { title, city, dates, entries };
        }
        await saveCache(cachePath, next);
        latest = next;
      }
      return { status: 'current', events: latest.events };
    } catch (error) {
      logger.warn('ISU entries:', error.message);
      if (latest) return { status: 'stale', events: latest.events };
      return { status: error instanceof Unpublished ? 'unpublished' : 'unavailable' };
    }
  }

  return function entries() {
    pending ??= refresh().finally(() => { pending = undefined; });
    return pending;
  };
}
