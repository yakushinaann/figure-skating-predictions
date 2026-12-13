begin;

create table public.predictions (
    user_id uuid not null references auth.users (id) on delete cascade,
    event_id text not null check (event_id ~ '[^[:space:]]'),
    category_id text not null check (category_id ~ '[^[:space:]]'),
    discipline text not null check (discipline in ('men', 'women')),
    section text not null check (section in ('short', 'free', 'total')),
    names text[] not null,
    records text[] not null,

    primary key (user_id, event_id, category_id, discipline, section),

    constraint predictions_names_shape check (
        array_dims(names) is not distinct from '[1:3]'
    ),
    constraint predictions_names_nonblank check (
        coalesce(names[1], '') ~ '[^[:space:]]'
        and coalesce(names[2], '') ~ '[^[:space:]]'
        and coalesce(names[3], '') ~ '[^[:space:]]'
    ),
    constraint predictions_names_distinct check (
        btrim(regexp_replace(lower(normalize(names[1], NFC)), '[[:space:]]+', ' ', 'g'))
            <> btrim(regexp_replace(lower(normalize(names[2], NFC)), '[[:space:]]+', ' ', 'g'))
        and btrim(regexp_replace(lower(normalize(names[1], NFC)), '[[:space:]]+', ' ', 'g'))
            <> btrim(regexp_replace(lower(normalize(names[3], NFC)), '[[:space:]]+', ' ', 'g'))
        and btrim(regexp_replace(lower(normalize(names[2], NFC)), '[[:space:]]+', ' ', 'g'))
            <> btrim(regexp_replace(lower(normalize(names[3], NFC)), '[[:space:]]+', ' ', 'g'))
    ),
    constraint predictions_records_shape check (
        array_dims(records) is not distinct from '[1:3]'
    ),
    constraint predictions_records_values check (
        records[1] is not null
        and records[2] is not null
        and records[3] is not null
        and records <@ array['none', 'sb', 'pb']::text[]
    )
);

alter table public.predictions enable row level security;

revoke all privileges on table public.predictions from public, anon, authenticated;
grant select, insert, update on table public.predictions to authenticated;

create policy predictions_select_own
    on public.predictions
    for select
    to authenticated
    using (user_id = (select auth.uid()));

create policy predictions_insert_own
    on public.predictions
    for insert
    to authenticated
    with check (user_id = (select auth.uid()));

create policy predictions_update_own
    on public.predictions
    for update
    to authenticated
    using (user_id = (select auth.uid()))
    with check (user_id = (select auth.uid()));

commit;
