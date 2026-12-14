import React from 'react';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { PredictionApp } from '../../src/main.jsx';
import {
  alternate, createFixtures, deferred, installDomStubs, international, marks,
  names, noRecords, now, podium, russian, scope,
} from './fixtures.js';

const client = vi.hoisted(() => ({ current: null }));
vi.mock('../../src/supabase.js', () => ({
  get supabase() { return client.current; },
}));

const short = 'Короткая программа';
const free = 'Произвольная программа';
const total = 'Итог по сумме баллов';
const conflictKey = 'user_id,event_id,category_id,discipline,section';
let fixtures;
let user;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
  vi.setSystemTime(new Date(now));
  installDomStubs();
  user = userEvent.setup();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  expect(fixtures?.unexpectedRequests ?? []).toEqual([]);
  fixtures = undefined;
  client.current = null;
});

function start(options) {
  fixtures = createFixtures(options);
  client.current = fixtures.supabase;
  vi.stubGlobal('fetch', fixtures.fetch);
  return render(<PredictionApp />);
}

async function openEvent(event = international) {
  if (event.source === 'ru') {
    await user.click(await screen.findByLabelText('Российские'));
  }
  await user.click(await screen.findByRole('button', { name: new RegExp(event.title) }));
}

function sectionButton(title) {
  return screen.findByRole('button', { name: new RegExp('^' + title) });
}

async function openSection(title = short) {
  const button = await sectionButton(title);
  if (button.getAttribute('aria-expanded') === 'false') await user.click(button);
  return within(await screen.findByRole('region', { name: new RegExp('^' + title) }));
}

function place(panel, index) {
  return panel.getByRole('combobox', { name: `${index + 1}-е место` });
}

function record(panel, index, label) {
  const group = panel.getByRole('radiogroup', { name: `Рекорд, ${index + 1}-е место` });
  return within(group).getByRole('radio', { name: label });
}

async function choosePodium(panel, selections) {
  for (const [index, name] of selections.entries()) {
    await user.selectOptions(place(panel, index), name);
  }
}

function expectPodium(panel, selections) {
  selections.forEach((name, index) => expect(place(panel, index)).toHaveValue(name));
}

async function save(panel, title = short) {
  await user.click(panel.getByRole('button', { name: 'Сохранить' }));
  expect(await screen.findByRole('button', { name: title + ' Сохранено' })).toBeInTheDocument();
}

function expectWrite(call, row) {
  expect(fixtures.write).toHaveBeenNthCalledWith(
    call, row, { onConflict: conflictKey }, expect.any(AbortSignal),
  );
}

test('сохраняет прогноз выбранной категории и дисциплины и восстанавливает его после перезапуска', async () => {
  const app = start();
  const selection = { ...scope, category_id: 'junior', discipline: 'women' };
  const response = deferred();
  fixtures.write.mockImplementationOnce(async row => {
    await response.promise;
    return fixtures.commit(row);
  });

  await openEvent();
  expect(fixtures.fetch).toHaveBeenNthCalledWith(1, '/api/entries');
  expect(fixtures.fetch).toHaveBeenCalledWith(
    '/api/entries?event=isu-test&refresh=0', { signal: expect.any(AbortSignal) },
  );
  async function chooseCategoryAndDiscipline() {
    await user.selectOptions(await screen.findByRole('combobox', { name: 'Категория' }), 'junior');
    await user.click(screen.getByRole('radio', { name: 'Женщины' }));
  }
  await chooseCategoryAndDiscipline();
  const panel = await openSection();
  await choosePodium(panel, podium);
  await user.click(panel.getByRole('button', { name: 'Сохранить' }));

  expectWrite(1, { ...selection, section: 'short', names: podium, records: noRecords });
  expect(fixtures.write).toHaveBeenCalledTimes(1);
  expect(panel.getByRole('button', { name: 'Сохраняем…' })).toBeDisabled();
  expect(await sectionButton(short)).toHaveAccessibleName(short + ' Не сохранено');
  await act(async () => { response.resolve(); });
  expect(await sectionButton(short)).toHaveAccessibleName(short + ' Сохранено');

  app.unmount();
  fixtures.read.mockClear();
  render(<PredictionApp />);
  await openEvent();
  await chooseCategoryAndDiscipline();
  expectPodium(await openSection(), podium);
  expect(fixtures.read).toHaveBeenCalledWith(selection, expect.any(AbortSignal));
  expect(await sectionButton(short)).toHaveAccessibleName(short + ' Сохранено');
});

test('блокирует повторный выбор фигуриста и освобождает его после замены', async () => {
  start();
  await openEvent();
  const panel = await openSection();
  expect(panel.getByRole('button', { name: 'Сохранить' })).toBeDisabled();
  await user.selectOptions(place(panel, 0), names[0]);

  for (const index of [1, 2]) {
    const duplicate = within(place(panel, index)).getByRole('option', { name: names[0] });
    expect(duplicate).toBeDisabled();
    await user.selectOptions(place(panel, index), duplicate);
    expect(place(panel, index)).toHaveValue('');
  }
  await user.click(panel.getByRole('button', { name: 'Сохранить' }));
  expect(fixtures.write).not.toHaveBeenCalled();

  await user.selectOptions(place(panel, 0), names[3]);
  expect(within(place(panel, 1)).getByRole('option', { name: names[0] })).toBeEnabled();
  expect(within(place(panel, 2)).getByRole('option', { name: names[0] })).toBeEnabled();
  await user.selectOptions(place(panel, 1), names[0]);
  await user.selectOptions(place(panel, 2), names[1]);
  expect(panel.getByRole('button', { name: 'Сохранить' })).toBeEnabled();
});

test('хранит и восстанавливает независимые прогнозы SP, FS и Total', async () => {
  const sections = [
    [short, 'short', podium],
    [free, 'free', alternate],
    [total, 'total', [names[1], names[3], names[2]]],
  ];
  start();
  await openEvent();
  for (const [index, [title, section, selections]] of sections.entries()) {
    const panel = await openSection(title);
    expectPodium(panel, ['', '', '']);
    await choosePodium(panel, selections);
    await save(panel, title);
    expectWrite(index + 1, { ...scope, section, names: selections, records: noRecords });
  }

  await user.click(screen.getByRole('button', { name: /Назад/ }));
  await openEvent();
  for (const [title, , selections] of sections) {
    expectPodium(await openSection(title), selections);
  }

  const updated = [names[3], names[1], names[2]];
  const shortPanel = await openSection();
  await user.selectOptions(place(shortPanel, 0), updated[0]);
  await save(shortPanel);
  expectWrite(4, { ...scope, section: 'short', names: updated, records: noRecords });
  expect(fixtures.write).toHaveBeenCalledTimes(4);

  await user.click(screen.getByRole('button', { name: /Назад/ }));
  await openEvent();
  expectPodium(await openSection(), updated);
  expectPodium(await openSection(free), sections[1][2]);
  expectPodium(await openSection(total), sections[2][2]);
});

test('сохраняет черновик после ошибки и повторяет ту же запись', async () => {
  start({ rows: [{ ...scope, section: 'short', names: alternate, records: noRecords }] });
  const response = deferred();
  fixtures.write.mockImplementationOnce(() => response.promise);
  await openEvent();
  const panel = await openSection();
  await choosePodium(panel, [names[1], names[2], names[3]]);
  await user.click(record(panel, 0, 'SB'));
  await user.click(record(panel, 1, 'PB'));
  await user.click(panel.getByRole('button', { name: 'Сохранить' }));
  expect(await sectionButton(short)).toHaveAccessibleName(short + ' Не сохранено');

  await act(async () => {
    response.resolve({ data: null, error: new Error('test write failed') });
  });
  expect(panel.getByRole('alert')).toHaveTextContent('Не удалось подтвердить сохранение');
  expectPodium(panel, [names[1], names[2], names[3]]);
  expect(record(panel, 0, 'SB')).toBeChecked();
  expect(record(panel, 1, 'PB')).toBeChecked();
  expect(await sectionButton(short)).toHaveAccessibleName(short + ' Не сохранено');

  const retry = panel.getByRole('button', { name: 'Повторить сохранение' });
  expect(retry).toBeEnabled();
  await user.click(retry);
  const row = { ...scope, section: 'short', names: [names[1], names[2], names[3]], records: marks };
  expectWrite(1, row);
  expectWrite(2, row);
  expect(fixtures.write).toHaveBeenCalledTimes(2);
  expect(await screen.findByRole('button', { name: short + ' Сохранено' })).toBeInTheDocument();
  expect(panel.queryByRole('alert')).not.toBeInTheDocument();
});

test('смена аккаунта очищает черновик и игнорирует запоздалый ответ предыдущего аккаунта', async () => {
  const other = { ...scope, user_id: 'account-b' };
  start({ rows: [
    { ...scope, section: 'short', names: podium, records: marks },
    { ...other, section: 'short', names: alternate, records: noRecords },
  ] });
  const response = deferred();
  fixtures.write.mockImplementationOnce(() => response.promise);

  await openEvent();
  const first = await openSection();
  expectPodium(first, podium);
  await user.selectOptions(place(first, 0), names[3]);
  await user.click(first.getByRole('button', { name: 'Сохранить' }));
  const [pendingRow, , signal] = fixtures.write.mock.calls[0];
  expectWrite(1, { ...scope, section: 'short', names: [names[3], names[1], names[2]], records: ['none', 'pb', 'none'] });
  const draft = await openSection(free);
  await user.selectOptions(place(draft, 0), names[1]);
  expect(await sectionButton(free)).toHaveAccessibleName(free + ' Не сохранено');

  act(() => fixtures.changeAccount(other.user_id));
  expect(signal.aborted).toBe(true);
  await openEvent();
  const second = await openSection();
  const secondDraft = await openSection(free);
  expectPodium(second, alternate);
  expectPodium(secondDraft, ['', '', '']);
  expect(fixtures.read).toHaveBeenLastCalledWith(other, expect.any(AbortSignal));
  expect(await sectionButton(free)).toHaveAccessibleName(free);
  expect(record(second, 1, 'Без рекорда')).toBeChecked();

  await user.selectOptions(place(second, 0), names[1]);
  await act(async () => { response.resolve(fixtures.commit(pendingRow)); });
  expectPodium(second, [names[1], names[0], names[3]]);
  expect(await sectionButton(short)).toHaveAccessibleName(short + ' Не сохранено');
  await save(second);
  expectWrite(2, { ...other, section: 'short', names: [names[1], names[0], names[3]], records: noRecords });
});

test.each([
  ['точный startAt', { ...international, startAt: '2026-12-11T14:00:00Z' }, '2026-12-11T14:00:00Z'],
  ['начало календарного дня по Москве', international, '2026-12-10T21:00:00Z'],
])('закрывает редактирование на границе старта: %s', async (_label, event, boundary) => {
  vi.setSystemTime(new Date(Date.parse(boundary) - 15000));
  start({ event, rows: [{ ...scope, section: 'short', names: podium, records: marks }] });
  await openEvent(event);
  const panel = await openSection();
  expect(place(panel, 0)).toBeEnabled();
  expect(record(panel, 0, 'SB')).toBeEnabled();
  expectPodium(panel, podium);
  expect(panel.getByRole('button', { name: 'Сохранить' })).toBeInTheDocument();

  await act(async () => { await vi.advanceTimersByTimeAsync(15000); });
  expect(screen.getByText('Прогнозы доступны для просмотра.')).toBeInTheDocument();
  expectPodium(panel, podium);
  for (const index of [0, 1, 2]) expect(place(panel, index)).toBeDisabled();
  expect(record(panel, 0, 'SB')).toBeDisabled();
  expect(record(panel, 0, 'SB')).toBeChecked();
  expect(panel.queryByRole('button', { name: 'Сохранить' })).not.toBeInTheDocument();
  expect(fixtures.write).not.toHaveBeenCalled();
});

test('сохраняет SB/PB по местам на международном турнире и скрывает их на российском', async () => {
  const app = start();
  await openEvent();
  const panel = await openSection();
  expect(record(panel, 0, 'SB')).toBeDisabled();
  await choosePodium(panel, podium);
  await user.click(record(panel, 0, 'SB'));
  await user.click(record(panel, 1, 'PB'));
  await user.click(record(panel, 2, 'SB'));
  await user.selectOptions(place(panel, 2), names[3]);
  expect(record(panel, 0, 'SB')).toBeChecked();
  expect(record(panel, 1, 'PB')).toBeChecked();
  expect(record(panel, 2, 'Без рекорда')).toBeChecked();

  await save(panel);
  expectWrite(1, { ...scope, section: 'short', names: [names[0], names[1], names[3]], records: marks });
  expect(fixtures.write).toHaveBeenCalledTimes(1);
  await user.click(screen.getByRole('button', { name: /Назад/ }));
  await openEvent();
  const restored = await openSection();
  expect(record(restored, 0, 'SB')).toBeChecked();
  expect(record(restored, 1, 'PB')).toBeChecked();
  expect(record(restored, 2, 'Без рекорда')).toBeChecked();

  app.unmount();
  expect(fixtures.unexpectedRequests).toEqual([]);
  start({ event: russian });
  await openEvent(russian);
  const russianPanel = await openSection();
  await choosePodium(russianPanel, podium);
  expect(russianPanel.queryByRole('radiogroup')).not.toBeInTheDocument();
  await save(russianPanel);
  expectWrite(1, {
    ...scope, event_id: russian.id, category_id: 'ms', section: 'short', names: podium, records: noRecords,
  });
  expect(fixtures.write).toHaveBeenCalledTimes(1);
});
