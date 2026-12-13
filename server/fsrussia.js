import { createHash } from 'node:crypto';
import { load } from 'cheerio';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { boardEntries, category, clean, dateKey, mapLimited, officialUrl, parseEntryTable, roster } from './source-utils.js';

const calendar = 'https://fsrussia.ru/calendar';
const months = 'январь февраль март апрель май июнь июль август сентябрь октябрь ноябрь декабрь'.split(' ');
const genitive = 'января февраля марта апреля мая июня июля августа сентября октября ноября декабря'.split(' ');

function dates(text, year, month) {
  const value = clean(text.toLowerCase());
  const range = /^(\d{1,2})(?:[.](\d{1,2})|\s+([а-я]+))?\s*[-–—]\s*(\d{1,2})(?:[.](\d{1,2})|\s+([а-я]+))?$/.exec(value);
  if (!range && /^\d{1,2}$/.test(value)) {
    const day = dateKey(year, month, value);
    return { start: day, end: day };
  }
  if (!range) return null;
  const [, day, firstNumeric, firstWord, lastDay, lastNumeric, lastWord] = range;
  const first = Number(firstNumeric) || (firstWord ? genitive.indexOf(firstWord) + 1 : month);
  const last = Number(lastNumeric) || (lastWord ? genitive.indexOf(lastWord) + 1 : month);
  return {
    start: dateKey(year - Number(first > month), first, day),
    end: dateKey(year + Number(last < month), last, lastDay),
  };
}

export function parseRussianCalendar(html) {
  const $ = load(html);
  const panel = $('h2').filter((_, el) => /одиночное и парное катание/i.test($(el).text())).first().parent();
  const events = [];
  let year;
  panel.find('h4, .accordion-inner table').each((_, node) => {
    const el = $(node);
    if (node.name === 'h4') {
      year = Number(/\b(20\d\d)\b/.exec(el.text())?.[1]);
      return;
    }
    const month = months.indexOf(clean(el.prev('h2').text().toLowerCase())) + 1;
    if (!month || !year) throw new Error('Russian calendar month or year missing');
    el.find('tr').each((_, row) => {
      const cells = $(row).children('td');
      if (cells.length < 3) return;
      const [title, ...labels] = cells.eq(1).html().split(/<br\s*\/?\s*>/i)
        .map(value => clean(load(value).text()));
      const details = labels.join(' ');
      if (!/одиночн|все виды/i.test(details) ||
        /спецпрограмма|командный турнир|по прыжковым элементам|шоу программ/i.test(title + ' ' + details)) return;
      const range = dates(cells.eq(0).text(), year, month);
      if (!range) return;
      const city = clean(load(cells.eq(2).html().split(/<br\s*\/?\s*>/i)[0]).text()).replace(/,$/, '');
      const href = cells.eq(3).find('a').first().attr('href');
      const seasonYear = year - Number(month < 7);
      const season = seasonYear + '/' + (seasonYear + 1);
      const identity = [season, title.toLowerCase().replace(/[«»"“”]/g, '').replace(/[-–—]/g, ' '), details.toLowerCase()]
        .map(clean).join('|');
      events.push({
        id: 'ru-' + createHash('sha256').update(identity).digest('hex').slice(0, 20),
        source: 'ru', season, title, city, ...range,
        page: href ? String(officialUrl(href, calendar)) : null,
        cancelled: /отмен[её]н/i.test($(row).text()),
        defaultGroup: /(?:^|[^а-я])мс(?:$|[^а-я])/i.test(details) ? 'ms' : 'kms',
      });
    });
  });
  if (!events.length) throw new Error('Russian calendar rows missing');
  if (new Set(events.map(event => event.id)).size !== events.length) {
    throw new Error('Duplicate Russian calendar identity');
  }
  return events;
}

export async function russianCatalog(read) {
  return { events: parseRussianCalendar((await read(calendar)).toString()) };
}

export async function parseRussianPdf(bytes, url, preliminary) {
  const document = getDocument({ data: new Uint8Array(bytes), isEvalSupported: false });
  const groups = new Map();
  try {
    const pdf = await document.promise;
    if (pdf.numPages > 40) throw new Error('Russian entries PDF too long');
    for (let index = 1; index <= pdf.numPages; index++) {
      const { items } = await (await pdf.getPage(index)).getTextContent();
      const lines = new Map();
      for (const item of items) {
        if (!item.str?.trim()) continue;
        const y = Math.round(item.transform[5]);
        if (!lines.has(y)) lines.set(y, []);
        lines.get(y).push(item);
      }
      const text = [...lines].sort(([a], [b]) => b - a).map(([, row]) =>
        clean(row.sort((a, b) => a.transform[4] - b.transform[4]).map(item => item.str).join(' ')));
      const header = text.findIndex(line => /имя участника\s+год рождения\s+регион/i.test(line));
      const choice = header > 0 ? category(text[header - 1], 'ru') : null;
      if (!choice) continue;
      const key = choice.group + '-' + choice.discipline;
      const group = groups.get(key) ?? { ...choice, athletes: [] };
      for (const line of text.slice(header + 1)) {
        if (!/^\d+\s/.test(line)) continue;
        const match = /^(\d+)\s+(.+?)\s+\d{4}\s+([\p{L}\d-]+)$/u.exec(line);
        if (!match || Number(match[1]) !== group.athletes.length + 1) {
          throw new Error('Unexpected Russian entries PDF row');
        }
        group.athletes.push({ name: match[2], country: match[3] });
      }
      groups.set(key, group);
    }
    if (!groups.size) throw new Error('Russian entries PDF layout not recognized');
    return [...groups.values()].map(({ athletes, ...choice }) => ({
      ...choice, roster: roster(athletes, url, preliminary ? 'preliminary' : 'current'),
    }));
  } finally {
    await document.destroy();
  }
}

export async function russianEntries(event, read, previous = {}) {
  if (!event.page) return [];
  const $ = load((await read(event.page)).toString());
  if (!$('h1').filter((_, el) => /соре?внован|чемпионат|первенство|кубок|гран.при/i.test($(el).text())).length) {
    throw new Error('Russian competition page missing');
  }
  const links = $('a[href]').map((_, el) => ({ label: clean($(el).text()), href: $(el).attr('href') })).get();
  const board = links.find(link => /онлайн[-\s]табло/i.test(link.label));
  const documents = links.filter(link => /спис(?:ок|ки) участников/i.test(link.label));
  const results = new Map();
  let sourceError;
  // Prefer official category tables when they contain a full entry list.
  if (board) {
    try {
      const url = officialUrl(board.href, event.page);
      const choices = boardEntries((await read(url)).toString(), url, 'ru');
      const lists = await mapLimited(choices, 3, async choice => {
        try {
          return { ...choice, roster: parseEntryTable((await read(choice.url)).toString(), choice.url) };
        } catch {
          return { ...choice, error: true };
        }
      });
      for (const choice of lists) results.set(choice.group + choice.discipline, choice);
    } catch (error) {
      sourceError = error;
    }
  }
  for (const doc of documents.sort((a, b) => Number(/предваритель/i.test(a.label)) - Number(/предваритель/i.test(b.label)))) {
    try {
      const url = officialUrl(doc.href, event.page);
      if (!/\.pdf$/i.test(url.pathname)) throw new Error('Russian entry document format not supported');
      const bytes = await read(url);
      const fingerprint = createHash('sha256').update(bytes).digest('hex');
      const documentStatus = /предваритель/i.test(doc.label) ? 'preliminary' : 'current';
      const reused = Object.entries(previous).flatMap(([group, entries]) =>
        Object.entries(entries).filter(([, entry]) => entry.fingerprint === fingerprint && entry.source === String(url))
          .map(([discipline, entry]) => ({ group, discipline, roster: { ...entry, status: documentStatus } })));
      const complete = reused.length > 0 && reused.every(choice => choice.roster.documentLists === reused.length);
      const lists = complete ? reused : await parseRussianPdf(bytes, String(url), documentStatus === 'preliminary');
      for (const choice of lists) {
        const key = choice.group + choice.discipline;
        if (!results.get(key)?.roster) results.set(key, { ...choice, roster: { ...choice.roster, fingerprint, documentLists: lists.length } });
      }
    } catch (error) {
      sourceError = error;
    }
  }
  if (sourceError && !results.size) throw sourceError;
  if (sourceError) {
    for (const discipline of ['men', 'women']) {
      if (!results.has(event.defaultGroup + discipline)) {
        results.set(event.defaultGroup + discipline, { group: event.defaultGroup, discipline, error: true });
      }
    }
  }
  return [...results.values()];
}
