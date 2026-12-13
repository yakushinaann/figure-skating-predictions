import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { disciplines, events } from './events';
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

function Prediction({ storageKey, title, athletes, onDirtyChange }) {
  const recordsKey = storageKey.replace('isu-predictions:', 'isu-prediction-records:');
  const [saved, setSaved] = useState(() => readPrediction(storageKey, recordsKey));
  const [draft, setDraft] = useState(saved);
  const [error, setError] = useState(false);
  const isCurrent = name => athletes?.some(athlete => athlete.name === name);
  const editable = athletes?.length >= 3;
  const canSave = editable && draft.names.every(isCurrent) && new Set(draft.names).size === 3;
  const unchanged = samePrediction(draft, saved);
  const hasSavedNames = saved.names.some(Boolean);
  const removed = athletes ? saved.names.filter(name => name && !isCurrent(name)) : [];

  function changeDraft(next) {
    setDraft(next);
    onDirtyChange(storageKey, !samePrediction(next, saved));
    setError(false);
  }

  function save(event) {
    event.preventDefault();
    if (!canSave || unchanged) return;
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
                  {name && !isCurrent(name) && <option value={name} disabled>{name}{athletes ? ' — вне заявки' : ''}</option>}
                  {athletes?.map(athlete => (
                    <option key={athlete.name} value={athlete.name} disabled={draft.names.some((value, position) => position !== index && value === athlete.name)}>
                      {athlete.name} ({athlete.country})
                    </option>
                  ))}
                </NativeSelect>
                <SegmentedControl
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
                />
              </div>
            ))}
            {editable && draft.names.includes('') && <p className="meta">Выберите трёх разных фигуристов.</p>}
            <Button type="submit" fullWidth className="save-button" disabled={!canSave || unchanged}>Сохранить</Button>
          </fieldset>
          {error && <Alert className="notice" data-tone="error" role="alert">Не удалось сохранить прогноз в браузере.</Alert>}
        </form>
      </Accordion.Panel>
    </Accordion.Item>
  );
}

function App() {
  const [signedIn, setSignedIn] = useState(readMockSession);
  const [logoutError, setLogoutError] = useState(false);
  const [entries, setEntries] = useState({ status: 'loading' });
  const [selected, setSelected] = useState(null);
  const [discipline, setDiscipline] = useState('men');
  const [dirtyKeys, setDirtyKeys] = useState({});
  const hasChanges = Object.values(dirtyKeys).some(Boolean);

  function loadEntries() {
    setEntries({ status: 'loading' });
    fetch('/api/entries').then(response => response.json()).then(setEntries)
      .catch(() => setEntries({ status: 'unavailable' }));
  }

  useEffect(loadEntries, []);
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

  const competition = entries.events?.[selected?.id];
  const roster = competition?.entries[discipline];
  const status = {
    loading: 'Загружаем официальные заявки ISU…',
    unpublished: 'Официальные заявки ISU ещё не опубликованы.',
    unavailable: 'Составы недоступны. Не удалось загрузить официальные заявки ISU.',
    stale: 'Не удалось обновить заявки ISU. Показана последняя проверенная версия.',
  }[entries.status];
  const retryable = entries.status === 'unavailable' || entries.status === 'stale';

  return (
    <main className={selected ? "forecast-page" : "events-page"}>
      <div className="page-actions">
        {selected && <Button variant="subtle" className="back" onClick={() => navigate(() => setSelected(null))}>← Назад</Button>}
        <Button variant="subtle" className="logout" onClick={logout}>Выйти</Button>
      </div>
      <h1>{selected ? competition?.title || selected.label : 'Прогнозы на Гран-при ISU'}</h1>
      {logoutError && <Alert className="notice" data-tone="error" role="alert">Не удалось удалить отметку демовхода. Попробуйте выйти ещё раз.</Alert>}
      {competition && <p className="meta">{competition.city} · {competition.dates}</p>}
      {selected ? <>
        <SegmentedControl
          className="switch"
          fullWidth
          aria-label="Дисциплина"
          value={discipline}
          data={Object.entries(disciplines).map(([value, label]) => ({ value, label }))}
          onChange={value => navigate(() => setDiscipline(value))}
        />
        {status && <Alert className="notice" data-tone={entries.status === 'unavailable' ? 'error' : entries.status === 'loading' ? 'loading' : 'warning'} role="status">{status}</Alert>}
        {retryable && <Button variant="default" className="retry" onClick={loadEntries}>Повторить</Button>}
        {roster?.version && <p className="meta">Версия ISU · {roster.version}</p>}
        {roster && roster.athletes.length < 3 && <Alert className="notice" data-tone="warning" role="status">В заявке меньше трёх участников.</Alert>}
        <Accordion multiple keepMounted key={discipline} variant="separated">
          {sections.map(([id, title]) => {
            const key = ['isu-predictions', selected.id, discipline, id].join(':');
            return <Prediction key={key} storageKey={key} title={title} athletes={roster?.athletes}
              onDirtyChange={(id, dirty) => setDirtyKeys(previous => ({ ...previous, [id]: dirty }))} />;
          })}
        </Accordion>
      </> : <>
        {status && <Alert className="notice" data-tone={entries.status === 'unavailable' ? 'error' : entries.status === 'loading' ? 'loading' : 'warning'} role="status">{status}</Alert>}
        {retryable && <Button variant="default" className="retry" onClick={loadEntries}>Повторить</Button>}
        <div className="cards">
          {events.map(event => {
            const imported = entries.events?.[event.id];
            return <Card component="button" type="button" withBorder key={event.id} className="card" onClick={() => { setDiscipline('men'); setSelected(event); }}>
              <strong>{imported?.title || event.label}</strong>
              {imported && <span>{imported.city} · {imported.dates}</span>}
            </Card>;
          })}
        </div>
      </>}
    </main>
  );
}

createRoot(document.getElementById('root')).render(
  <MantineProvider theme={theme} forceColorScheme="light">
    <App />
  </MantineProvider>
);
