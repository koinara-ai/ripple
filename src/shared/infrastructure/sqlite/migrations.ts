// The one ordered list of forward-only migrations for ripple.db (ADR 0012). Never edit or reorder
// an entry that has shipped: append a new one. Each table belongs to one repository adapter.
export const migrations = [
  `create table agents (
    name text primary key,
    token_hash text not null unique,
    status text not null check (status in ('active', 'removed'))
  ) strict`,
];
