import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { disciplines } from './events';
import { Accordion, Alert, Badge, Button, Card, MantineProvider, NativeSelect, SegmentedControl, TextInput, createTheme } from '@mantine/core';
import '@mantine/core/styles.css';
import './style.css';

const theme = createTheme({
  fontFamily: 'Inter, system-ui, sans-serif',
  defaultRadius: 'md',
  radius: { md: '12px', lg: '16px', xl: '24px' },
});

const sections = [
  ['short', 'Короткая программа'],
  ['free', 'Произвольная программа'],
  ['total', 'Итог по сумме баллов'],
];
const empty = ['', '', ''];
const defaultRecords = ['none', 'none', 'none'];
const recordOptions = [
  { value: 'none', label: 'Без рекорда' },
  { value: 'sb', label: 'SB' },
  { value: 'pb', label: 'PB' },
];
const mockSessionKey = 'isu-mock-session';
const demoEmail = 'fan@example.test';
const demoPassword = 'SkateDemo2026';

function readMockSession() {
  try {
    return localStorage.getItem(mockSessionKey) === '1';
  } catch {
    return false;
  }
}

function Login({ onLogin }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState({});

  function submit(event) {
    event.preventDefault();
    const address = email.trim();
    const nextErrors = {};
    if (!address) nextErrors.email = 'Введите электронную почту.';
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) nextErrors.email = 'Проверьте формат электронной почты.';
    if (!password) nextErrors.password = 'Введите пароль.';
    if (Object.keys(nextErrors).length) {
      setErrors(nextErrors);
      return;
    }
    if (address.toLowerCase() !== demoEmail || password !== demoPassword) {
      setErrors({ form: 'Email или пароль не совпадают с учебными данными.' });
      setPassword('');
      return;
    }
    try {
      localStorage.setItem(mockSessionKey, '1');
    } catch {
      setErrors({ form: 'Не удалось сохранить отметку демовхода в браузере.' });
      return;
    }
    onLogin();
  }

  return (
    <main className="login-page">
      <h1>Вход в приложение</h1>
      <Card component="form" className="login-form" withBorder onSubmit={submit} noValidate>
        <p className="meta">Учебные данные для демовхода<br />{demoEmail} / {demoPassword}</p>
        <TextInput label="Электронная почта" name="email" type="email" required value={email}
          error={errors.email} onChange={event => {
            setEmail(event.currentTarget.value);
            setErrors(previous => ({ ...previous, email: undefined, form: undefined }));
          }} />
        <TextInput label="Пароль" name="password" type="password" required value={password}
          error={errors.password} onChange={event => {
            setPassword(event.currentTarget.value);
            setErrors(previous => ({ ...previous, password: undefined, form: undefined }));
          }} />
        {errors.form && <Alert className="notice" data-tone="error" role="alert">{errors.form}</Alert>}
        <Button type="submit" fullWidth className="save-button">Войти</Button>
      </Card>
    </main>
  );
}

function sameValues(first, second) {
  return Array.isArray(first) && first.length === second.length &&
    second.every((value, index) => first[index] === value);
}

function readPrediction(storageKey, recordsKey) {
  let names = empty;
  try {
    const value = JSON.parse(localStorage.getItem(storageKey));
    if (Array.isArray(value) && value.length === 3 && value.every(name => typeof name === 'string')) {
      names = value;
    }
  } catch {
    return { names, records: defaultRecords };
  }

  try {
    const versions = JSON.parse(localStorage.getItem(recordsKey));
    const match = Array.isArray(versions) && versions.find(version => sameValues(version?.names, names));
    const records = match?.records;
    if (Array.isArray(records) && records.length === 3 &&
      records.every(code => recordOptions.some(option => option.value === code))) {
      return { names, records };
    }
  } catch {
    // A corrupt record entry must not hide the saved names.
  }
  return { names, records: defaultRecords };
}

function samePrediction(first, second) {
  return sameValues(first.names, second.names) && sameValues(first.records, second.records);
}

const participantKey = name => name.normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim();

function Prediction({ storageKey, title, athletes, closed, isClosed, recordsEnabled, verified, onDirtyChange }) {
  const recordsKey = storageKey.replace('isu-predictions:', 'isu-prediction-records:');
  const [saved, setSaved] = useState(() => readPrediction(storageKey, recordsKey));
  const [draft, setDraft] = useState(saved);
  const [error, setError] = useState(false);
  const options = athletes?.map(athlete => {
    const spelling = saved.names.find(name => name && participantKey(name) === participantKey(athlete.name));
    return { ...athlete, name: spelling ?? athlete.name };
  });
  const isCurrent = name => options?.some(athlete => athlete.name === name);
  const editable = !closed && options?.length >= 3;
  const canSave = editable && draft.names.every(isCurrent) && new Set(draft.names.map(participantKey)).size === 3;
  const unchanged = samePrediction(draft, saved);
  const hasSavedNames = saved.names.some(Boolean);
  const removed = !closed && verified && athletes ? saved.names.filter(name => name && !isCurrent(name)) : [];

  function changeDraft(next) {
    setDraft(next);
    onDirtyChange(storageKey, !samePrediction(next, saved));
    setError(false);
  }

  function save(event) {
    event.preventDefault();
    if (isClosed() || !canSave || unchanged) return;
    try {
      const current = readPrediction(storageKey, recordsKey);
      const namesChanged = !sameValues(current.names, draft.names);
      // The name array determines which record version is active.
      const versions = namesChanged && current.names.some(Boolean) ? [current, draft] : [draft];
      localStorage.setItem(recordsKey, JSON.stringify(versions));
      if (namesChanged) localStorage.setItem(storageKey, JSON.stringify(draft.names));
      setSaved(draft);
      onDirtyChange(storageKey, false);
      setError(false);
    } catch {
      setError(true);
    }
  }

  if (!editable && !hasSavedNames && unchanged) return null;
  const badge = !unchanged ? 'Не сохранено' : removed.length ? 'Нужна замена' : hasSavedNames ? 'Сохранено' : '';

  return (
    <Accordion.Item value={storageKey} className="prediction">
      <Accordion.Control>
        {title}
        {badge && (
          <Badge className="prediction-badge" variant="light" data-status={badge === 'Сохранено' ? 'saved' : 'attention'}>
            {badge}
          </Badge>
        )}
      </Accordion.Control>
      <Accordion.Panel>
        <form onSubmit={save}>
          {removed.length > 0 && <Alert className="notice" data-tone="warning" role="note">Выберите замену. В актуальной заявке отсутствуют: {removed.join(', ')}.</Alert>}
          <fieldset disabled={!editable}>
            {draft.names.map((name, index) => (
              <div className="podium-place" key={index}>
                <NativeSelect
                  label={`${index + 1}-е место`}
                  className="place"
                  value={name}
                  onChange={event => {
                    const nextName = event.currentTarget.value;
                    changeDraft({
                      names: draft.names.map((value, position) => position === index ? nextName : value),
                      records: draft.records.map((value, position) => position === index ? 'none' : value),
                    });
                  }}
                >
                  <option value="">Выберите фигуриста</option>
                  {name && !isCurrent(name) && <option value={name} disabled>{name}{removed.includes(name) ? ' — вне заявки' : ''}</option>}
                  {options?.map(athlete => (
                    <option key={athlete.name} value={athlete.name} disabled={draft.names.some((value, position) => position !== index && value === athlete.name)}>
                      {athlete.name}{athlete.country ? ` (${athlete.country})` : ''}
                    </option>
                  ))}
                </NativeSelect>
                {recordsEnabled && <SegmentedControl
                  className="record-options"
                  aria-label={`Рекорд, ${index + 1}-е место`}
                  data={recordOptions}
                  value={draft.records[index]}
                  disabled={!editable || !name || !isCurrent(name)}
                  withItemsBorders={false}
                  onChange={record => {
                    changeDraft({
                      ...draft,
                      records: draft.records.map((value, position) => position === index ? record : value),
                    });
                  }}
                />}
              </div>
            ))}
            {editable && draft.names.includes('') && <p className="meta">Выберите трёх разных фигуристов.</p>}
            {!closed && <Button type="submit" fullWidth className="save-button" disabled={!canSave || unchanged}>Сохранить</Button>}
          </fieldset>
          {error && <Alert className="notice" data-tone="error" role="alert">Не удалось сохранить прогноз в браузере.</Alert>}
        </form>
      </Accordion.Panel>
    </Accordion.Item>
  );
}

const groupLabels = { senior: 'Взрослые', junior: 'Юниоры', ms: 'МС', kms: 'КМС', rank1: '1-й разряд' };
const groupLabel = value => {
  const [key, qualifier] = value.split('~');
  return qualifier ? `${groupLabels[key] ?? key} · ${qualifier}` : groupLabels[key] ?? key;
};
const formatDate = date => date.split('-').reverse().join('.');
const eventDates = event => event.start === event.end ? formatDate(event.start)
  : formatDate(event.start) + ' – ' + formatDate(event.end);
const todayInMoscow = clock => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Moscow' }).format(clock);

function App() {
  const [signedIn, setSignedIn] = useState(readMockSession);
  const [logoutError, setLogoutError] = useState(false);
  const [catalog, setCatalog] = useState(null);
  const [catalogFailed, setCatalogFailed] = useState(false);
  const [source, setSource] = useState('isu');
  const [selected, setSelected] = useState(null);
  const [detail, setDetail] = useState(null);
  const [group, setGroup] = useState(null);
  const [discipline, setDiscipline] = useState('men');
  const [dirtyKeys, setDirtyKeys] = useState({});
  const [clock, setClock] = useState(Date.now);
  const today = todayInMoscow(clock);
  const selectedId = selected?.id;
  const activeDetailRequest = useRef(null);
  const hasChanges = Object.values(dirtyKeys).some(Boolean);

  async function loadCatalog(force = false) {
    try {
      const response = await fetch('/api/entries' + (force ? '?refresh=1' : ''));
      if (!response.ok) throw new Error('Catalog unavailable');
      setCatalog(await response.json());
      setCatalogFailed(false);
    } catch {
      setCatalogFailed(true);
    }
  }

  async function loadDetail(id, force = false) {
    activeDetailRequest.current?.abort();
    const controller = new AbortController();
    activeDetailRequest.current = controller;
    try {
      const query = new URLSearchParams({ event: id, refresh: force ? '1' : '0' });
      const response = await fetch('/api/entries?' + query, { signal: controller.signal });
      if (!response.ok) throw new Error('Entries unavailable');
      const result = await response.json();
      if (!controller.signal.aborted) setDetail(result);
    } catch {
      if (!controller.signal.aborted) {
        setDetail(previous => ({ event: previous?.event, status: 'unavailable', groups: {} }));
      }
    }
  }

  useEffect(() => { loadCatalog(); }, []);
  useEffect(() => {
    const timer = window.setInterval(() => setClock(Date.now()), 15000);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => {
    if (!selectedId) return;
    loadDetail(selectedId);
    return () => activeDetailRequest.current?.abort();
  }, [selectedId]);
  useEffect(() => {
    if (!hasChanges) return;
    function warn(event) {
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [hasChanges]);

  function canLeavePrediction() {
    return !hasChanges || window.confirm('В прогнозах есть несохранённые изменения. Выйти без сохранения?');
  }

  function navigate(action) {
    if (!canLeavePrediction()) return;
    setDirtyKeys({});
    action();
  }

  function logout() {
    if (!canLeavePrediction()) return;
    try {
      localStorage.removeItem(mockSessionKey);
    } catch {
      setLogoutError(true);
      return;
    }
    setLogoutError(false);
    setDirtyKeys({});
    setSelected(null);
    setSignedIn(false);
  }

  if (!signedIn) return <Login onLogin={() => setSignedIn(true)} />;

  const competition = selected ? detail?.event ?? selected : null;
  const activeGroup = group ?? (detail?.groups?.[competition?.defaultGroup] ? competition.defaultGroup
    : Object.keys(detail?.groups ?? {})[0] ?? competition?.defaultGroup);
  const availableGroups = Object.keys(detail?.groups ?? {});
  if (activeGroup && !availableGroups.includes(activeGroup)) availableGroups.unshift(activeGroup);
  const roster = detail?.groups?.[activeGroup]?.[discipline];
  const started = event => event.startAt ? Date.parse(event.startAt) <= clock : event.start <= today;
  const ended = event => event.endAt ? Date.parse(event.endAt) < clock : event.end < today;
  const closed = competition && (competition.cancelled || started(competition));
  const sourceState = catalog?.sources?.[source];
  const catalogStatus = catalogFailed ? 'Не удалось загрузить каталог.' :
    !catalog ? 'Загружаем официальный календарь…' :
      sourceState?.status === 'stale' ? 'Не удалось полностью обновить календарь. Показаны доступные проверенные данные.' :
        sourceState?.status === 'unavailable' ? 'Официальный календарь недоступен.' : '';
  const listStatus = !detail ? 'Загружаем официальные заявки…' :
    roster?.status === 'stale' ? 'Не удалось подтвердить обновление. Показана последняя проверенная заявка.' :
      roster?.status === 'preliminary' ? 'Предварительный список участников.' :
        roster?.status === 'unavailable' || detail.status === 'unavailable' ? 'Не удалось загрузить или прочитать список участников.' :
          !roster?.athletes ? 'Список участников ещё не опубликован.' : '';
  const events = (catalog?.events ?? []).filter(event => event.source === source);
  const active = events.filter(event => !event.cancelled && !ended(event)).sort((a, b) => a.start.localeCompare(b.start));
  const archive = events.filter(event => event.cancelled || ended(event)).sort((a, b) => b.end.localeCompare(a.end));

  function open(event) {
    setDetail(null);
    setGroup(null);
    setDiscipline('men');
    setSelected(event);
  }

  function cards(values) {
    return <div className="cards">{values.map(event => (
      <Card component="button" type="button" withBorder key={event.id} className="card" onClick={() => open(event)}>
        <strong>{event.title}</strong>
        <span>{[event.city, eventDates(event), event.cancelled ? 'Отменено' :
          started(event) && !ended(event) ? 'Идёт' : null].filter(Boolean).join(' · ')}</span>
      </Card>
    ))}</div>;
  }

  return (
    <main className={selected ? 'forecast-page' : 'events-page'}>
      <div className="page-actions">
        {selected && <Button variant="subtle" className="back" onClick={() => navigate(() => setSelected(null))}>← Назад</Button>}
        <Button variant="subtle" className="logout" onClick={logout}>Выйти</Button>
      </div>
      <h1>{competition?.title ?? 'Соревнования по фигурному катанию'}</h1>
      {logoutError && <Alert className="notice" data-tone="error" role="alert">Не удалось удалить отметку демовхода. Попробуйте выйти ещё раз.</Alert>}
      {competition ? <>
        <p className="meta">{[competition.city, eventDates(competition)].filter(Boolean).join(' · ')}</p>
        {availableGroups.length > 1 && (
          <NativeSelect
            className="place category-select"
            label="Категория"
            value={activeGroup}
            data={availableGroups.map(value => ({ value, label: groupLabel(value) }))}
            onChange={event => {
              const value = event.currentTarget.value;
              navigate(() => setGroup(value));
            }}
          />
        )}
        <SegmentedControl className="switch" fullWidth aria-label="Дисциплина" value={discipline}
          data={Object.entries(disciplines).map(([value, label]) => ({ value, label }))}
          onChange={value => navigate(() => setDiscipline(value))} />
        {closed && <p className="meta">{competition.cancelled ? 'Соревнование отменено.' : 'Прогнозы доступны для просмотра.'}</p>}
        {listStatus && <Alert className="notice" data-tone={detail ? 'warning' : 'loading'} role="status">{listStatus}</Alert>}
        {detail && (detail.status !== 'current' || roster?.status === 'stale') && (
          <Button variant="default" className="retry" onClick={() => loadDetail(selectedId, true)}>Повторить</Button>
        )}
        {(roster?.source || competition.page) && (
          <p className="meta">
            <a href={roster?.source ?? competition.page} target="_blank" rel="noreferrer">Официальный источник</a>
            {roster?.version ? ` · версия ${roster.version}` :
              roster?.checkedAt && ` · проверено ${new Date(roster.checkedAt).toLocaleDateString('ru-RU')}`}
          </p>
        )}
        {roster?.athletes && roster.athletes.length < 3 && <Alert className="notice" data-tone="warning" role="status">В заявке меньше трёх участников.</Alert>}
        <Accordion multiple keepMounted key={activeGroup + discipline} variant="separated">
          {sections.map(([id, title]) => {
            const eventKey = activeGroup === 'senior' && ['finlandia', 'nhk'].includes(selectedId)
              ? selectedId : selectedId + '~' + activeGroup;
            const key = ['isu-predictions', eventKey, discipline, id].join(':');
            return <Prediction key={key} storageKey={key} title={title} athletes={roster?.athletes} closed={closed}
              isClosed={() => competition.cancelled || (competition.startAt
                ? Date.parse(competition.startAt) <= Date.now() : competition.start <= todayInMoscow(Date.now()))}
              recordsEnabled={competition.source === 'isu'} verified={['current', 'preliminary'].includes(roster?.status)}
              onDirtyChange={(id, dirty) => setDirtyKeys(previous => ({ ...previous, [id]: dirty }))} />;
          })}
        </Accordion>
      </> : <>
        <SegmentedControl className="switch" fullWidth aria-label="Раздел соревнований" value={source}
          data={[{ value: 'isu', label: 'Международные' }, { value: 'ru', label: 'Российские' }]}
          onChange={setSource} />
        {catalog && (
          <Accordion key={source} variant="separated" order={2}>
            <Accordion.Item value="archive" className="archive">
              <Accordion.Control>Завершенные соревнования ({archive.length})</Accordion.Control>
              <Accordion.Panel>
                {archive.length > 0 ? cards(archive) : <p className="meta">Архивных соревнований нет.</p>}
              </Accordion.Panel>
            </Accordion.Item>
          </Accordion>
        )}
        {catalogStatus && <Alert className="notice" data-tone={catalog || catalogFailed ? 'warning' : 'loading'} role="status">{catalogStatus}</Alert>}
        {catalogStatus && (catalog || catalogFailed) && (
          <Button variant="default" className="retry" onClick={() => loadCatalog(true)}>Повторить</Button>
        )}
        <h2 className="catalog-heading">Предстоящие и текущие</h2>
        {active.length > 0 ? cards(active) : catalog && !catalogStatus && <p className="meta">Нет предстоящих соревнований.</p>}
      </>}
    </main>
  );
}

createRoot(document.getElementById('root')).render(
  <MantineProvider theme={theme} forceColorScheme="light">
    <App />
  </MantineProvider>
);
