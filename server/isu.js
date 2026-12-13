import { load } from 'cheerio';
import { boardEntries, category, clean, dateKey, mapLimited, officialUrl, parseEntryTable, roster } from './source-utils.js';

const calendar = 'https://isu-skating.com/en/figure-skating/events/';

const decodedMarkup = html => html.replace(/\\+"/g, '"');

function calendarTimes(html) {
  const result = new Map();
  for (const record of decodedMarkup(html).split(/\{"event_id":"\d+",/).slice(1)) {
    const slug = /"slug":"([^"]+)"/.exec(record)?.[1];
    const startAt = /"from_date_utc":"([^"]+)"/.exec(record)?.[1];
    const endAt = /"to_date_utc":"([^"]+)"/.exec(record)?.[1];
    if (slug && Number.isFinite(Date.parse(startAt)) && Number.isFinite(Date.parse(endAt))) {
      result.set(slug, { startAt, endAt });
    }
  }
  return result;
}

export function parseIsuCalendar(html, season) {
  const $ = load(html);
  const cards = $('.event-card-box-inner');
  const times = calendarTimes(html);
  if (!cards.length) {
    if (/no_events_found|no events found/i.test($('main').text())) return [];
    throw new Error('ISU calendar cards missing');
  }
  return cards.map((_, el) => {
    const card = $(el);
    const title = clean(card.find('h3').first().text());
    const href = card.find('a[href*="/eventdetail/"]').first().attr('href');
    const date = /^(\d\d)\.(\d\d)(?:\s*[-–]\s*(\d\d)\.(\d\d))?,\s*(\d{4})$/.exec(clean(card.find('h5').first().text()));
    if (!title || !date || !href) throw new Error('Unexpected ISU calendar card');
    const [, day, month, endDay = day, endMonth = month, year] = date;
    const startYear = Number(year) - Number(Number(month) > Number(endMonth));
    const page = officialUrl(href, calendar);
    const slug = page.pathname.split('/').filter(Boolean).at(-1);
    const legacy = /finlandia-trophy.*2026/i.test(page.pathname) ? 'finlandia' :
      /nhk-trophy.*2026/i.test(page.pathname) ? 'nhk' : null;
    return {
      id: legacy ?? 'isu-' + season.slice(0, 4) + '-' + slug,
      source: 'isu', season, title, page: String(page), ...times.get(slug),
      city: clean(card.find('img').first().parent().parent().text()),
      start: dateKey(startYear, month, day), end: dateKey(year, endMonth, endDay),
      cancelled: card.find('span, p, div').filter((_, element) => /^cancelled$/i.test(clean($(element).text()))).length > 0,
      defaultGroup: /\bjunior\b/i.test(title) ? 'junior' : 'senior',
    };
  }).get().filter(event => !/solo (?:ice )?dance|ice dance international|world (?:figure skating )?team trophy|synchronized/i.test(event.title));
}

export async function isuCatalog(read, now, warn = () => {}) {
  const year = now.getUTCFullYear() - Number(now.getUTCMonth() < 6);
  const seasons = [year, year + 1].map(value => value + '/' + (value + 1));
  const results = await Promise.allSettled(seasons.flatMap(season => ['ISU', 'International'].map(async level => {
    const url = new URL(calendar);
    url.search = new URLSearchParams({ season, month: 'All', eventLevel: level });
    return parseIsuCalendar((await read(url)).toString(), season);
  })));
  const missingCurrent = results.slice(0, 2).filter(result => result.status === 'rejected');
  if (missingCurrent.length === 2) throw missingCurrent[0].reason;
  missingCurrent.forEach(result => warn(result.reason));
  return {
    events: results.flatMap(result => result.status === 'fulfilled' ? result.value : []),
    partial: missingCurrent.length > 0,
  };
}

// The public Entries page serializes the category choices used by its type filter.
function isuChoices(html, tabId) {
  const choices = new Map();
  const options = decodedMarkup(html).matchAll(/"event_result_id":\s*(\d+),\s*"event_id":\s*(\d+),\s*"discipline_id":\s*\d+,\s*"api_id":\s*"[^"]+",\s*"name":\s*"([^"]+)"/g);
  for (const [, id, parent, label] of options) {
    if (!choices.has(parent)) choices.set(parent, new Map());
    const parsed = category(label, 'isu');
    if (parsed) choices.get(parent).set(id, { ...parsed, label, parent });
  }
  // Some international pages use a shared tab id (such as entries_11).
  return choices.get(tabId) ?? (choices.size === 1 ? choices.values().next().value : new Map());
}

export async function isuEntries(event, read) {
  const $ = load((await read(event.page)).toString());
  const board = $('a[href]').map((_, el) => $(el).attr('href')).get()
    .find(href => /^https:\/\/results\.isu\.org\/results\//i.test(href));
  const entries = $('a[href]').filter((_, el) => /^Entries$/i.test(clean($(el).text()))).first().attr('href');
  let boardError;
  if (board) {
    try {
      const url = officialUrl(board, event.page);
      const choices = boardEntries((await read(url)).toString(), url, 'isu');
      if (choices.length) {
        return mapLimited(choices.map(choice => ({
          ...choice, group: event.defaultGroup === 'junior' ? 'junior' : choice.group,
        })), 3, async choice => {
          try {
            return { ...choice, roster: parseEntryTable((await read(choice.url)).toString(), choice.url) };
          } catch {
            return { ...choice, error: true };
          }
        });
      }
    } catch (error) {
      boardError = error;
    }
  }
  if (!entries) {
    if (boardError) throw boardError;
    if (!$('main, [class*="event"]').length) throw new Error('ISU event page missing');
    return [];
  }
  const url = officialUrl(entries, event.page);
  const html = (await read(url)).toString();
  const eventId = /entries_(\d+)$/.exec(url.searchParams.get('tab') ?? '')?.[1];
  const choices = isuChoices(html, eventId);
  if (!choices.size) {
    if (parseEntryTable(html, String(url)) === null) return [];
    throw new Error('ISU category filters missing');
  }
  const entryPage = load(html);
  return mapLimited([...choices], 3, async ([id, { label, parent, ...choice }]) => {
    const group = event.defaultGroup === 'junior' ? 'junior' : choice.group;
    try {
      const selected = entryPage('button').filter((_, el) => clean(entryPage(el).text()) === label).length;
      const data = await loadIsuCategory(read, url, parent, id).catch(error => {
        if (!selected) throw error;
        return parseEntryTable(html, String(url));
      });
      return { ...choice, group, roster: data };
    } catch {
      return { ...choice, group, error: true };
    }
  });
}

async function loadIsuCategory(read, publicPage, eventId, categoryId) {
  // The official Entries page calls this read-only endpoint when a category is selected.
  const endpoint = 'https://front-api.isu.org/events/get-event-result-entrylist-single';
  const response = JSON.parse((await read(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', language_code: 'en' },
    body: JSON.stringify({ event_id: Number(eventId), event_result_id: Number(categoryId), country_code: '' }),
  })).toString());
  if (response.status !== 200 || !Array.isArray(response.data)) throw new Error('Invalid ISU entries response');
  if (!response.data.length) return null;
  const athletes = response.data.filter(entry => !/withdrawn|reserve|alternate/i.test(
    [entry.participant_status_name, entry.participant_role_name].filter(Boolean).join(' '),
  )).map(entry => {
    if (String(entry.event_id) !== eventId || String(entry.event_result_id) !== categoryId || !entry.skaters) {
      throw new Error('Unexpected ISU entry category');
    }
    return {
      name: clean(entry.skaters.full_name || [entry.skaters.first_name, entry.skaters.last_name].filter(Boolean).join(' ')),
      country: clean(entry.started_for_nf_code || entry.skaters.organization_code || ''),
    };
  });
  if (!athletes.length) return null;
  const source = new URL(publicPage);
  source.searchParams.set('type', categoryId);
  return roster(athletes, String(source));
}
