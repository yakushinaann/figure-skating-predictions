import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { disciplines } from './events';
import { supabase } from './supabase';
import { isAuthRetryableFetchError } from '@supabase/supabase-js';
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
function Login({ sessionNotice }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState({});

  const [submitting, setSubmitting] = useState(false);

  async function submit(event) {
    event.preventDefault();
    if (submitting) return;
    const address = email.trim();
    const nextErrors = {};
    if (!address) nextErrors.email = 'Введите электронную почту.';
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) nextErrors.email = 'Проверьте формат электронной почты.';
    if (!password) nextErrors.password = 'Введите пароль.';
    if (Object.keys(nextErrors).length) {
      setErrors(nextErrors);
      return;
    }
    setSubmitting(true);
    setErrors({});
    try {
      const { error } = await supabase.auth.signInWithPassword({ email: address, password });
      if (error) throw error;
    } catch (error) {
      if (error.code === 'invalid_credentials') {
        setPassword('');
        setErrors({ form: 'Неверная электронная почта или пароль.' });
      } else if (isAuthRetryableFetchError(error)) {
        setErrors({ form: 'Не удалось связаться с Supabase. Проверьте подключение и повторите вход.' });
      } else {
        setErrors({ form: 'Не удалось войти. Попробуйте ещё раз.' });
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="login-page">
      <h1>Вход в приложение</h1>
      <Card component="form" className="login-form" withBorder onSubmit={submit} noValidate>
        {sessionNotice && !errors.form && <Alert className="notice" data-tone="error" role="alert">{sessionNotice}</Alert>}
        <TextInput label="Электронная почта" name="email" type="email" autoComplete="username" required disabled={submitting} value={email}
          error={errors.email} onChange={event => {
            setEmail(event.currentTarget.value);
            setErrors(previous => ({ ...previous, email: undefined, form: undefined }));
          }} />
        <TextInput label="Пароль" name="password" type="password" autoComplete="current-password" required disabled={submitting} value={password}
          error={errors.password} onChange={event => {
            setPassword(event.currentTarget.value);
            setErrors(previous => ({ ...previous, password: undefined, form: undefined }));
          }} />
        {errors.form && <Alert className="notice" data-tone="error" role="alert">{errors.form}</Alert>}
        <Button type="submit" fullWidth className="save-button" disabled={submitting}>{submitting ? 'Входим…' : 'Войти'}</Button>
      </Card>
    </main>
  );
}

function sameValues(first, second) {
  return Array.isArray(first) && first.length === second.length &&
    second.every((value, index) => first[index] === value);
}

function samePrediction(first, second) {
  return sameValues(first.names, second.names) && sameValues(first.records, second.records);
}

const participantKey = name => name.normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim();

function Prediction({ predictionKey, row, initial, title, athletes, closed, isClosed, recordsEnabled, verified, onDirtyChange }) {
  const [saved, setSaved] = useState(initial ?? { names: empty, records: defaultRecords });
  const [draft, setDraft] = useState(saved);
  const [error, setError] = useState(false);
  const [saving, setSaving] = useState(false);
  const pendingSave = useRef(null);
  useLayoutEffect(() => () => pendingSave.current?.abort(), []);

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
    onDirtyChange(predictionKey, !samePrediction(next, saved));
    setError(false);
  }

  async function save(event) {
    event.preventDefault();
    if (isClosed() || !canSave || unchanged || pendingSave.current) return;
    const controller = new AbortController();
    pendingSave.current = controller;
    setSaving(true);
    setError(false);
    try {
      const records = recordsEnabled ? draft.records : defaultRecords;
      const { data, error } = await supabase.from('predictions')
        .upsert({ ...row, names: draft.names, records }, {
          onConflict: 'user_id,event_id,category_id,discipline,section',
        })
        .select('names,records')
        .single()
        .abortSignal(controller.signal);
      if (controller.signal.aborted) return;
      if (error || !data) throw error ?? new Error('Prediction was not confirmed');
      setSaved(data);
      setDraft(data);
      onDirtyChange(predictionKey, false);
    } catch {
      if (!controller.signal.aborted) setError(true);
    } finally {
      if (!controller.signal.aborted) {
        pendingSave.current = null;
        setSaving(false);
      }
    }
  }

  if (!editable && !hasSavedNames && unchanged) return null;
  const badge = !unchanged ? 'Не сохранено' : removed.length ? 'Нужна замена' : hasSavedNames ? 'Сохранено' : '';

  return (
    <Accordion.Item value={predictionKey} className="prediction">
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
          <fieldset disabled={!editable || saving}>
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
                  disabled={!editable || saving || !name || !isCurrent(name)}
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
            {!closed && <Button type="submit" fullWidth className="save-button" disabled={!canSave || unchanged || saving}>{saving ? 'Сохраняем…' : error ? 'Повторить сохранение' : 'Сохранить'}</Button>}
          </fieldset>
          {error && <Alert className="notice" data-tone="error" role="alert">Не удалось подтвердить сохранение прогноза. Черновик сохранён в форме. Попробуйте ещё раз.</Alert>}
        </form>
      </Accordion.Panel>
    </Accordion.Item>
  );
}

function Predictions({ scope, ...formProps }) {
  const [rows, setRows] = useState(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useLayoutEffect(() => {
    const controller = new AbortController();

    async function load() {
      try {
        const { data, error } = await supabase.from('predictions')
          .select('section,names,records')
          .match(scope)
          .abortSignal(controller.signal);
        if (error) throw error;
        if (!controller.signal.aborted) setRows(data);
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      }
    }

    // Defer the query until after the current commit, including auth transitions.
    queueMicrotask(() => {
      if (!controller.signal.aborted) load();
    });
    return () => controller.abort();
  }, [scope.user_id, scope.event_id, scope.category_id, scope.discipline, attempt]);

  if (failed) return <>
    <Alert className="notice" data-tone="error" role="alert">Не удалось загрузить прогнозы. Проверьте подключение и повторите запрос.</Alert>
    <Button variant="default" className="retry" onClick={() => {
      setFailed(false);
      setAttempt(previous => previous + 1);
    }}>Повторить загрузку прогнозов</Button>
  </>;
  if (!rows) return <Alert className="notice" data-tone="loading" role="status">Загружаем прогнозы…</Alert>;

  return (
    <Accordion multiple keepMounted variant="separated">
      {sections.map(([id, title]) => (
        <Prediction key={id} predictionKey={id} title={title} row={{ ...scope, section: id }}
          initial={rows.find(row => row.section === id)} {...formProps} />
      ))}
    </Accordion>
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
  const [auth, setAuth] = useState({ session: undefined, generation: 0 });
  const [sessionNotice, setSessionNotice] = useState('');
  const [catalog, setCatalog] = useState(null);
  const [catalogFailed, setCatalogFailed] = useState(false);
  const { session, generation } = auth;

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

  useEffect(() => { loadCatalog(); }, []);
  useEffect(() => {
    if (!supabase) return;
    let active = true;
    let receivedAuthChange = false;
    function updateSession(session) {
      setAuth(previous => ({
        session,
        generation: previous.session?.user.id === session?.user.id
          ? previous.generation : previous.generation + 1,
      }));
    }
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (!active || event === 'INITIAL_SESSION') return;
      receivedAuthChange = true;
      updateSession(nextSession);
      setSessionNotice('');
    });

    async function restoreSession() {
      try {
        const { data, error } = await supabase.auth.getSession();
        if (error) throw error;
        if (active && !receivedAuthChange) updateSession(data.session);
      } catch {
        if (!active || receivedAuthChange) return;
        setSessionNotice('Не удалось восстановить сессию. Проверьте подключение и войдите снова.');
        updateSession(null);
      }
    }

    restoreSession();
    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);
  if (!supabase || session === undefined) {
    return (
      <main className="login-page">
        <h1>Вход в приложение</h1>
        {supabase
          ? <Alert className="notice" data-tone="loading" role="status">Восстанавливаем сессию…</Alert>
          : <Alert className="notice" data-tone="error" role="alert">Проверьте настройки Supabase и перезапустите приложение.</Alert>}
      </main>
    );
  }
  if (!session) return <Login sessionNotice={sessionNotice} />;

  return <AccountWorkspace key={generation} userId={session.user.id}
    catalog={catalog} catalogFailed={catalogFailed} loadCatalog={loadCatalog} />;
}

function AccountWorkspace({ userId, catalog, catalogFailed, loadCatalog }) {
  const [logoutError, setLogoutError] = useState('');
  const [signingOut, setSigningOut] = useState(false);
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

  async function logout() {
    if (signingOut || !canLeavePrediction()) return;
    setSigningOut(true);
    setLogoutError('');
    try {
      const { error } = await supabase.auth.signOut({ scope: 'local' });
      if (error) throw error;
    } catch {
      setLogoutError('Не удалось завершить выход через Supabase. Проверьте подключение.');
    } finally {
      setSigningOut(false);
    }
  }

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
        <Button variant="subtle" className="logout" onClick={logout} disabled={signingOut}>{signingOut ? 'Выходим…' : 'Выйти'}</Button>
      </div>
      <h1>{competition?.title ?? 'Соревнования по фигурному катанию'}</h1>
      {logoutError && <Alert className="notice" data-tone="error" role="alert">{logoutError}</Alert>}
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
              if (value !== activeGroup) navigate(() => setGroup(value));
            }}
          />
        )}
        <SegmentedControl className="switch" fullWidth aria-label="Дисциплина" value={discipline}
          data={Object.entries(disciplines).map(([value, label]) => ({ value, label }))}
          onChange={value => { if (value !== discipline) navigate(() => setDiscipline(value)); }} />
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
        {activeGroup && <Predictions key={JSON.stringify([selectedId, activeGroup, discipline])}
          scope={{ user_id: userId, event_id: selectedId, category_id: activeGroup, discipline }}
          athletes={roster?.athletes} closed={closed}
          isClosed={() => competition.cancelled || (competition.startAt
            ? Date.parse(competition.startAt) <= Date.now() : competition.start <= todayInMoscow(Date.now()))}
          recordsEnabled={competition.source === 'isu'} verified={['current', 'preliminary'].includes(roster?.status)}
          onDirtyChange={(id, dirty) => setDirtyKeys(previous => ({ ...previous, [id]: dirty }))} />}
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
