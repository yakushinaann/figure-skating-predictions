import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createCatalogService } from '../server/catalog.js';
import { parseRussianCalendar } from '../server/fsrussia.js';
import { parseIsuCalendar } from '../server/isu.js';
import { boardEntries, download, parseEntryTable } from '../server/source-utils.js';

// Small synthetic fixtures reproduce the public page structures for offline tests.
const html = body => '<html><body><main>' + body + '</main></body></html>';
const ruCard = (date, title, labels, link = '') => `<tr><td>${date}</td><td>${title}<br>${labels}</td><td>Город</td><td>${link}</td></tr>`;
const ruCalendar = (rows, month = 'Декабрь') => html(`<section>
  <h2>Одиночное и парное катание, танцы на льду</h2><h4>2026 год</h4>
  <div class="accordion-inner"><h2>${month}</h2><table>${rows}</table></div></section>`);
const isuCalendar = html(`<div class="event-card-box-inner">
  <h5>30.12-02.01, 2027</h5><h3>Test Junior Cup</h3>
  <span>Cancelled</span><a href="/en/figure-skating/events/eventdetail/test-junior-cup/">Details</a>
</div>`);
const entryTable = (names, empty = false) => html(`<h1>Entries</h1><table><thead>
  <tr><th>No.</th><th>Name</th><th>Nation</th></tr></thead><tbody>
  ${empty ? '<tr><td colspan="3">no_entries_found</td></tr>' :
    names.map((name, i) => `<tr><td>${i + 1}</td><td>${name}</td><td>GBR</td></tr>`).join('')}
  </tbody></table>`);
const board = (...labels) => '<table>' + labels.map((label, i) =>
  `<tr><td>${label}</td><td><a href="CAT00${i + 1}EN.htm">Список участников</a></td></tr>
  <tr><td></td><td>Короткая программа</td></tr><tr><td></td><td>Произвольная программа</td></tr>`).join('') + '</table>';

test('ISU calendar keeps competition identity and parses a year boundary', () => {
  const [event] = parseIsuCalendar(isuCalendar, '2026/2027');
  assert.equal(event.id, 'isu-2026-test-junior-cup');
  assert.equal(event.start, '2026-12-30');
  assert.equal(event.end, '2027-01-02');
  assert.equal(event.defaultGroup, 'junior');
  assert.equal(event.cancelled, true);
});

test('Russian calendar discovers rows without links and keeps identity after publication and rescheduling', () => {
  const [first] = parseRussianCalendar(ruCalendar(ruCard('30 декабря - 02 января', 'Первенство', 'Одиночное катание – КМС')));
  const [updated] = parseRussianCalendar(ruCalendar(ruCard('19-22', 'Первенство', 'Одиночное катание – КМС',
    '<a href="/sorevnovaniya/fixture">Турнир</a>')));
  assert.equal(first.start, '2026-12-30');
  assert.equal(first.end, '2027-01-02');
  assert.equal(first.page, null);
  assert.equal(first.id, updated.id);
  assert.equal(updated.page, 'https://fsrussia.ru/sorevnovaniya/fixture');
});

test('official board keeps the same discipline separate for MS, KMS and rank 1', () => {
  const choices = boardEntries(board('МС - Мужчины', 'КМС - Юниоры', '1 спортивный разряд - Юноши',
    'МС - Парное катание'), 'https://fsrussia.ru/results/fixture/', 'ru');
  assert.deepEqual(choices.map(({ group, discipline }) => [group, discipline]),
    [['ms', 'men'], ['kms', 'men'], ['rank1', 'men']]);
  assert.deepEqual(boardEntries(board('МС - Мужчины').replace('Произвольная программа', ''),
    'https://fsrussia.ru/results/fixture/', 'ru'), []);
});

test('entry parser distinguishes explicit unpublished data from invalid or duplicate data', () => {
  assert.equal(parseEntryTable(entryTable([], true), 'fixture'), null);
  assert.equal(parseEntryTable(entryTable(['Example One', 'Example Two', 'Example Three']), 'fixture').athletes.length, 3);
  assert.throws(() => parseEntryTable(html('Invalid'), 'fixture'), /table missing/);
  assert.throws(() => parseEntryTable(entryTable(['Example One', 'example one']), 'fixture'), /Invalid participant/);
});

test('catalog and last verified lists survive a restart and a single source failure', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'prediction-test-'));
  try {
    let russianAvailable = true;
    let entryAvailable = true;
    const fixture = ruCalendar(ruCard('19-22', 'Первенство', 'Одиночное катание – КМС',
      '<a href="/sorevnovaniya/fixture">Турнир</a>'));
    const request = async url => {
      if (url.hostname === 'isu-skating.com') return new Response(isuCalendar);
      if (url.pathname === '/calendar' && russianAvailable) return new Response(fixture);
      if (url.pathname === '/sorevnovaniya/fixture') return new Response(html(
        '<h1>Первенство</h1><a href="/results/fixture/index.htm">Онлайн-табло соревнований</a>'));
      if (url.pathname.endsWith('/index.htm')) return new Response(board('КМС - Юниоры'));
      if (entryAvailable && url.pathname.endsWith('CAT001EN.htm')) {
        return new Response(entryTable(['Example One', 'Example Two', 'Example Three']));
      }
      return new Response('', { status: 503 });
    };
    const options = {
      cachePath: join(directory, 'catalog.json'), legacyPath: join(directory, 'entries.json'),
      now: () => new Date('2026-12-13T12:00:00Z'), request, logger: { warn() {} },
    };
    let service = createCatalogService(options);
    const catalog = await service();
    const { id } = catalog.events.find(event => event.source === 'ru');
    assert.equal((await service({ id })).groups.kms.men.athletes.length, 3);
    russianAvailable = false;
    entryAvailable = false;
    service = createCatalogService(options);
    const recovered = await service({ force: true });
    assert.equal(recovered.sources.ru.status, 'stale');
    assert.equal(recovered.sources.isu.status, 'current');
    assert.ok(recovered.events.some(event => event.id === 'finlandia'));
    assert.ok(recovered.events.some(event => event.id === id));
    const list = (await service({ id, force: true })).groups.kms.men;
    assert.equal(list.status, 'stale');
    assert.equal(list.athletes.length, 3);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('cold failure keeps the IDZ1 archive and reports both sources unavailable', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'prediction-test-'));
  try {
    const catalog = await createCatalogService({
      cachePath: join(directory, 'catalog.json'), legacyPath: join(directory, 'entries.json'),
      request: async () => { throw new Error('offline'); }, logger: { warn() {} },
    })();
    assert.deepEqual(catalog.events.map(event => event.id), ['finlandia', 'nhk']);
    assert.equal(catalog.sources.isu.status, 'unavailable');
    assert.equal(catalog.sources.ru.status, 'unavailable');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('source downloads reject unexpected redirect destinations', async () => {
  let calls = 0;
  await assert.rejects(download('https://fsrussia.ru/calendar', async () => {
    calls++;
    return new Response('', { status: 302, headers: { location: 'https://example.test/' } });
  }), /Unexpected source URL/);
  assert.equal(calls, 1);
});

test('ISU Entries resolves a shared tab ID and imports categories from the official client response', async () => {
  const { isuEntries } = await import('../server/isu.js');
  const page = 'https://isu-skating.com/en/figure-skating/events/eventdetail/test-cup/';
  const choices = ['Men', 'Women', 'Junior Men'].map((name, index) => ({
    event_result_id: index + 40, event_id: 25, discipline_id: 1, api_id: 'fixture-id', name,
  }));
  const pages = html(`<a href="?tab=entries_11">Entries</a><script>${JSON.stringify(choices)}</script>`);
  const requested = [];
  const read = async (url, options) => {
    if (String(url).startsWith(page)) return Buffer.from(pages);
    const body = JSON.parse(options.body);
    assert.equal(options.method, 'POST');
    assert.equal(new URL(url).hostname, 'front-api.isu.org');
    assert.equal(body.event_id, 25);
    requested.push(body.event_result_id);
    const fixtureName = body.event_result_id === 42 ? 'Junior Example' : 'Senior Example';
    const data = body.event_result_id === 41 ? [] :
      ['Active', 'Withdrawn'].map(participant_status_name => ({
        event_id: 25, event_result_id: body.event_result_id, participant_status_name,
        skaters: { full_name: fixtureName, organization_code: 'CAN' },
      }));
    return Buffer.from(JSON.stringify({ status: 200, data }));
  };
  const lists = await isuEntries({ page, defaultGroup: 'senior' }, read);
  assert.deepEqual(requested.sort(), [40, 41, 42]);
  assert.deepEqual(lists.map(({ group, discipline, roster }) => [group, discipline, roster?.athletes.map(x => x.name)]), [
    ['senior', 'men', ['Senior Example']], ['senior', 'women', undefined], ['junior', 'men', ['Junior Example']],
  ]);
});

test('scoreboard separates different published age brackets within one rank', () => {
  const choices = boardEntries(board('КМС - Юниоры (13-15 лет)', 'КМС - Юниоры (16-19 лет)',
    'КМС - Юниорки (13-15 лет)', 'КМС - Юниорки (16-19 лет)'), 'https://fsrussia.ru/results/fixture/', 'ru');
  assert.deepEqual(choices.map(({ group, discipline }) => [group, discipline]), [
    ['kms~(13-15 лет)', 'men'], ['kms~(16-19 лет)', 'men'],
    ['kms~(13-15 лет)', 'women'], ['kms~(16-19 лет)', 'women'],
  ]);
});
