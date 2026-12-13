import { load } from 'cheerio';

const hosts = new Set([
  'isu-skating.com', 'www.isu-skating.com', 'results.isu.org', 'isu.org', 'www.isu.org', 'front-api.isu.org',
  'isu-d8g8b4b7ece7aphs.a03.azurefd.net', 'fsrussia.ru', 'www.fsrussia.ru',
]);

export const clean = value => value.replace(/\s+/g, ' ').trim();
export const dateKey = (year, month, day) => {
  const value = [year, String(month).padStart(2, '0'), String(day).padStart(2, '0')].join('-');
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString().slice(0, 10) !== value) {
    throw new Error('Invalid competition date');
  }
  return value;
};

export function officialUrl(href, base) {
  const url = new URL(href, base);
  if (url.protocol !== 'https:' || url.port || url.username || url.password || !hosts.has(url.hostname)) {
    throw new Error('Unexpected source URL');
  }
  return url;
}

export async function download(href, request = fetch, options = {}) {
  let url = officialUrl(href);
  const signal = AbortSignal.timeout(10000);
  for (let redirects = 0; redirects < 5; redirects++) {
    const response = await request(url, { ...options, signal, redirect: 'manual' });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const target = response.headers.get('location');
      await response.body?.cancel();
      if (!target || options.method === 'POST') throw new Error('Unexpected source redirect');
      url = officialUrl(target, url);
      continue;
    }
    const maxBytes = 12 * 1024 * 1024;
    if (!response.ok || Number(response.headers.get('content-length')) > maxBytes || !response.body) {
      await response.body?.cancel();
      throw new Error('Source response: ' + response.status);
    }
    const reader = response.body.getReader();
    const chunks = [];
    let size = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > maxBytes) throw new Error('Source document too large');
        chunks.push(value);
      }
    } finally {
      await reader.cancel();
    }
    return Buffer.concat(chunks);
  }
  throw new Error('Too many redirects');
}

export function category(label, source) {
  const name = clean(label).toLowerCase();
  if (source === 'isu') {
    const match = /^(?:(junior|senior) )?(men|women)$/.exec(name);
    if (!match) return null;
    return { group: match[1] === 'junior' ? 'junior' : 'senior', discipline: match[2] };
  }
  const match = /(?:^|\s)(мужчины|женщины|юниоры|юниорки|юноши|девушки)(?:\s|,|$)/i.exec(name);
  if (!match) return null;
  const group = /\b1\s*(?:-й\s*)?(?:спортивный\s*)?разряд/.test(name) ? 'rank1'
    : /(?:^|[^а-я])кмс(?:[^а-я]|$)/.test(name) ? 'kms'
      : /(?:^|[^а-я])мс(?:[^а-я]|$)/.test(name) ? 'ms' : null;
  if (!group) return null;
  return { group, discipline: /^(мужчины|юниоры|юноши)$/.test(match[1]) ? 'men' : 'women' };
}

export function roster(athletes, source, status = 'current', version = null) {
  const names = athletes.map(({ name }) => name.normalize('NFC').toLowerCase());
  if (!athletes.length || new Set(names).size !== names.length ||
    athletes.some(({ name }) => !name || !/\p{L}/u.test(name))) {
    throw new Error('Invalid participant rows');
  }
  return { athletes, source, status, version };
}

export function parseEntryTable(html, url) {
  const $ = load(html);
  const header = $('tr').filter((_, el) => {
    const headings = $(el).children('th').map((i, cell) => clean($(cell).text()).toLowerCase()).get();
    return headings.length >= 3 && ['name', 'имя'].includes(headings[1]) &&
      ['nation', 'регион'].includes(headings.at(-1));
  }).first();
  if (!header.length) throw new Error('Entry table missing');
  const table = header.closest('table');
  const rows = table.find('tr').filter((_, el) => $(el).closest('table')[0] === table[0] && $(el).children('td').length);
  if (rows.length === 1 && /^no_entries_found$/i.test(clean(rows.text()))) return null;
  const athletes = rows.map((_, el) => {
    const cells = $(el).children('td');
    if (cells.length < 3) throw new Error('Malformed entry row');
    return { name: clean(cells.eq(1).text()), country: clean(cells.last().text()).replace(/\s/g, '') };
  }).get();
  const version = /(?:Last Update|Последнее обновление)\s*:\s*(\d{2}\.\d{2}\.\d{4}(?:\s+\d{2}:\d{2})?)/i.exec($.text())?.[1];
  return roster(athletes, url, 'current', version);
}

export function boardEntries(html, base, source) {
  const $ = load(html);
  const entries = [];
  $('a').filter((_, el) => /^(?:Entries|Список участников)$/i.test(clean($(el).text()))).each((_, el) => {
    const row = $(el).closest('tr');
    const label = clean(row.children('td').first().text());
    const parsed = category(label, source);
    if (!parsed) return;
    const segments = row.nextUntil('tr:has(a[href*="EN."])').map((i, segment) =>
      clean($(segment).children('td').eq(1).text()).toLowerCase()).get();
    if (!segments.some(value => /short program|короткая программа/.test(value)) ||
        !segments.some(value => /free skating|произвольная программа/.test(value))) return;
    entries.push({ ...parsed, label, url: String(officialUrl($(el).attr('href'), base)) });
  });
  const splitGroups = new Set(entries.filter(entry => entries.some(other => other !== entry &&
    other.group === entry.group && other.discipline === entry.discipline)).map(entry => entry.group));
  const separated = entries.map(({ label, ...entry }) => {
    if (!splitGroups.has(entry.group)) return entry;
    const qualifier = clean(label.toLowerCase().replace(/(?:мужчины|женщины|юниоры|юниорки|юноши|девушки)/g, '')
      .replace(/(?:мс|кмс|1 спортивный разряд)/g, '').replace(/^[\s-]+|[\s-]+$/g, '').replace(/[:~]/g, ''));
    return { ...entry, group: entry.group + '~' + (qualifier || label.replace(/[:~]/g, '')) };
  });
  if (new Set(separated.map(entry => entry.group + ':' + entry.discipline)).size !== separated.length) {
    throw new Error('Ambiguous scoreboard categories');
  }
  return separated;
}

export async function mapLimited(values, limit, action) {
  const results = [];
  let index = 0;
  await Promise.all(Array.from({ length: Math.min(limit, values.length) }, async () => {
    while (index < values.length) {
      const next = index++;
      results[next] = await action(values[next]);
    }
  }));
  return results;
}
