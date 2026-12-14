import { expect, test } from '@playwright/test';
import { disciplines } from '../../src/events.js';

const sourceLabels = { isu: 'Международные', ru: 'Российские' };
const catalogTimeout = 90_000;
const entriesTimeout = 45_000;

function credentials() {
  const { SMOKE_TEST_EMAIL: email, SMOKE_TEST_PASSWORD: password } = process.env;
  if (!email?.trim()) throw new Error('Задайте переменную окружения SMOKE_TEST_EMAIL.');
  if (!password) throw new Error('Задайте переменную окружения SMOKE_TEST_PASSWORD.');
  return { email, password };
}

function upcoming(event) {
  const now = Date.now();
  const moscowDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Moscow' });
  const cutoff = now + 10 * 60_000;
  return !event.cancelled && (event.startAt
    ? Date.parse(event.startAt) > cutoff
    : event.start > moscowDate.format(cutoff));
}

function entriesResponse(page, baseURL, eventId, timeout) {
  return page.waitForResponse(response => {
    const url = new URL(response.url());
    return response.request().method() === 'GET' && url.origin === baseURL &&
      url.pathname === '/api/entries' && url.searchParams.get('event') === eventId;
  }, { timeout });
}

async function openCompetition(page, baseURL, event) {
  await page.getByRole('radiogroup', { name: 'Раздел соревнований' })
    .getByText(sourceLabels[event.source], { exact: true }).click();
  const formatDate = date => date.split('-').reverse().join('.');
  const dates = event.start === event.end ? formatDate(event.start)
    : formatDate(event.start) + ' – ' + formatDate(event.end);
  const card = page.locator('button.card').filter({ hasText: dates })
    .filter({ has: page.getByText(event.title, { exact: true }) });
  const [response] = await Promise.all([
    entriesResponse(page, baseURL, event.id, entriesTimeout).catch(() => null),
    card.click(),
  ]);
  return response?.ok() ? response.json() : null;
}

function eligibleScope(detail) {
  if (!detail?.event || !upcoming(detail.event)) return null;
  const groups = Object.entries(detail.groups ?? {});
  for (const [category, rosters] of groups) {
    for (const discipline of Object.keys(disciplines)) {
      const roster = rosters[discipline];
      if (['current', 'preliminary'].includes(roster?.status) &&
          new Set(roster.athletes?.map(athlete => athlete.name)).size >= 3) {
        return { category, discipline };
      }
    }
  }
  return null;
}

async function openPodium(page, detail, { category, discipline }) {
  if (Object.keys(detail.groups).length > 1) {
    await page.getByRole('combobox', { name: 'Категория' }).selectOption(category);
  }
  const disciplineLabel = disciplines[discipline];
  const disciplinesControl = page.getByRole('radiogroup', { name: 'Дисциплина' });
  await disciplinesControl.getByText(disciplineLabel, { exact: true }).click();
  await expect(disciplinesControl.getByRole('radio', { name: disciplineLabel })).toBeChecked();
  const section = page.locator('.prediction').filter({
    has: page.getByRole('button', { name: /^Итог по сумме баллов/ }),
  });
  await section.getByRole('button', { name: /^Итог по сумме баллов/ }).click();
  return {
    places: [1, 2, 3].map(place => section.getByRole('combobox', { name: `${place}-е место` })),
    saved: section.getByText('Сохранено', { exact: true }),
    save: section.getByRole('button', { name: 'Сохранить', exact: true }),
  };
}

test.beforeAll(() => {
  credentials();
});

test('сохраняет прогноз в публичном приложении и восстанавливает его после перезагрузки', async ({ page, request, baseURL }) => {
  const { email, password } = credentials();

  await test.step('Дождаться пробуждения Render', async () => {
    await expect.poll(async () => {
      const response = await request.get('/', { timeout: 10_000 }).catch(() => null);
      if (!response) return false;
      try {
        return response.ok() && (await response.text()).includes('<title>Figure Skating Predictions</title>');
      } finally {
        await response.dispose();
      }
    }, {
      timeout: 120_000,
      intervals: [2_000, 5_000],
      message: 'Render не отдал HTML приложения после пробуждения.',
    }).toBe(true);
  });

  const loadCatalog = async navigate => {
    const [response] = await Promise.all([
      entriesResponse(page, baseURL, null, catalogTimeout),
      navigate(),
    ]);
    if (!response.ok()) throw new Error(`Каталог недоступен (HTTP ${response.status()}).`);
    return response.json();
  };

  const catalog = await test.step('Открыть приложение и дождаться каталога', () =>
    loadCatalog(() => page.goto('/', { waitUntil: 'domcontentloaded' })));

  await test.step('Войти под тестовым аккаунтом', async () => {
    await expect(page.getByRole('heading', { name: 'Вход в приложение' })).toBeVisible();
    try {
      await page.getByLabel('Электронная почта').fill(email);
      await page.getByLabel('Пароль').fill(password);
      await page.getByRole('button', { name: 'Войти', exact: true }).click();
      await page.getByRole('button', { name: 'Выйти', exact: true }).waitFor();
    } catch {
      // Close the form before Playwright can capture its contents on failure.
      await page.close();
      throw new Error('Вход в тестовый аккаунт не подтверждён. Проверьте учётные данные и доступность Supabase.');
    }
  });

  const { event, detail, scope } = await test.step('Найти предстоящий турнир с доступной заявкой', async () => {
    const candidates = catalog.events
      .filter(event => sourceLabels[event.source] && upcoming(event) && event.page)
      .sort((a, b) => a.start.localeCompare(b.start));
    const deadline = Date.now() + 120_000;
    let checked = 0;
    for (const event of candidates) {
      if (Date.now() >= deadline) break;
      const detail = await openCompetition(page, baseURL, event);
      checked++;
      const scope = eligibleScope(detail);
      if (scope) return { event, detail, scope };
      await page.getByRole('button', { name: '← Назад', exact: true }).click();
    }
    const sourceStates = Object.keys(sourceLabels)
      .map(source => `${source}: ${catalog.sources?.[source]?.status ?? 'нет данных'}`).join(', ');
    throw new Error(`В каталоге нет подходящей заявки среди проверенных турниров (${checked} из ${candidates.length}). ${sourceStates}.`);
  });

  const names = await test.step('Заполнить и сохранить итоговый прогноз', async () => {
    const { places, saved, save } = await openPodium(page, detail, scope);
    await expect(places[0]).toBeEnabled();
    const previous = await Promise.all(places.map(place => place.inputValue()));
    // Clear the previous choices so the form enables those athletes in all three selects.
    for (const place of places) await place.selectOption('');
    const names = await places[0].locator('option:enabled').evaluateAll(options =>
      [...new Set(options.map(option => option.value).filter(Boolean))].slice(0, 3));
    expect(names).toHaveLength(3);
    if (names.every((name, index) => name === previous[index])) {
      [names[0], names[1]] = [names[1], names[0]];
    }
    for (const [index, place] of places.entries()) await place.selectOption(names[index]);
    await expect(save).toBeEnabled();
    await save.click();
    await expect(saved).toBeVisible();
    return names;
  });

  await test.step('Восстановить тот же прогноз после перезагрузки', async () => {
    const refreshed = await loadCatalog(() => page.reload({ waitUntil: 'domcontentloaded' }));
    await expect(page.getByRole('button', { name: 'Выйти', exact: true })).toBeVisible();
    const sameEvent = refreshed.events.find(candidate => candidate.id === event.id);
    if (!sameEvent) throw new Error('Выбранный турнир исчез из каталога после перезагрузки.');
    const restoredDetail = await openCompetition(page, baseURL, sameEvent);
    if (!restoredDetail?.groups?.[scope.category]?.[scope.discipline]) {
      throw new Error('Выбранная заявка недоступна после перезагрузки.');
    }
    const { places, saved } = await openPodium(page, restoredDetail, scope);
    for (const [index, place] of places.entries()) await expect(place).toHaveValue(names[index]);
    await expect(saved).toBeVisible();
  });

  await test.step('Выйти из аккаунта', async () => {
    await page.getByRole('button', { name: 'Выйти', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Войти', exact: true })).toBeVisible();
  });
});
