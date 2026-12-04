import { PGlite } from '@electric-sql/pglite';

// The gateway's own state (PLAN.md §5): push subscriptions, alerts, shared
// ignores and settings. PGlite (Postgres in WASM) in a directory on the
// /data volume, like the rest of the family. Pass no path for an in-memory
// database (unit tests).
//
// Every SQL statement lives here; nothing else touches the database.

// Append-only: a deployed database has already run the earlier entries.
const MIGRATIONS = [
  `create table settings (
     key text primary key,
     value jsonb not null
   );
   create table push_subscriptions (
     endpoint text primary key,
     p256dh text not null,
     auth text not null,
     user_email text,
     created_at timestamptz not null default now(),
     last_ok_at timestamptz
   );
   create table alerts (
     id text primary key,
     subject_id text not null,
     label text,
     opened_at timestamptz not null,
     resolved_at timestamptz,
     resolve_reason text
   );
   create index alerts_open on alerts (subject_id) where resolved_at is null;
   create table ignores (
     subject_id text primary key,
     ignored_at timestamptz not null,
     ignored_by text
   );`,
];

const iso = (v) => (v == null ? null : new Date(v).toISOString());

const alertOut = (r) => ({
  id: r.id,
  subjectId: r.subject_id,
  label: r.label,
  openedAt: iso(r.opened_at),
  resolvedAt: iso(r.resolved_at),
  resolveReason: r.resolve_reason,
});

async function migrate(db) {
  await db.exec('create table if not exists schema_version (version integer not null)');
  const { rows } = await db.query('select version from schema_version');
  const current = rows[0]?.version ?? 0;
  for (let v = current; v < MIGRATIONS.length; v++) {
    await db.transaction(async (tx) => {
      await tx.exec(MIGRATIONS[v]);
      await tx.query('delete from schema_version');
      await tx.query('insert into schema_version (version) values ($1)', [v + 1]);
    });
  }
}

export async function openStore(dbPath) {
  const db = dbPath ? new PGlite(dbPath) : new PGlite();
  await migrate(db);

  return {
    async getSetting(key) {
      const { rows } = await db.query('select value from settings where key = $1', [key]);
      return rows[0]?.value;
    },
    async setSetting(key, value) {
      await db.query(
        'insert into settings (key, value) values ($1, $2) on conflict (key) do update set value = excluded.value',
        [key, JSON.stringify(value)],
      );
    },

    async saveSubscription({ endpoint, keys, userEmail = null }) {
      await db.query(
        `insert into push_subscriptions (endpoint, p256dh, auth, user_email) values ($1, $2, $3, $4)
         on conflict (endpoint) do update set p256dh = excluded.p256dh, auth = excluded.auth, user_email = excluded.user_email`,
        [endpoint, keys.p256dh, keys.auth, userEmail],
      );
    },
    async deleteSubscription(endpoint) {
      await db.query('delete from push_subscriptions where endpoint = $1', [endpoint]);
    },
    async getSubscription(endpoint) {
      const { rows } = await db.query('select * from push_subscriptions where endpoint = $1', [endpoint]);
      return rows[0] ? subscriptionOut(rows[0]) : null;
    },
    async listSubscriptions() {
      const { rows } = await db.query('select * from push_subscriptions order by created_at');
      return rows.map(subscriptionOut);
    },
    async markSubscriptionOk(endpoint, at = new Date()) {
      await db.query('update push_subscriptions set last_ok_at = $2 where endpoint = $1', [endpoint, at]);
    },

    async listOpenAlerts() {
      const { rows } = await db.query('select * from alerts where resolved_at is null order by opened_at');
      return rows.map(alertOut);
    },
    async listRecentAlerts(limit = 50) {
      const { rows } = await db.query('select * from alerts order by opened_at desc limit $1', [limit]);
      return rows.map(alertOut);
    },
    async openAlert({ id, subjectId, label, openedAt }) {
      await db.query(
        'insert into alerts (id, subject_id, label, opened_at) values ($1, $2, $3, $4) on conflict (id) do nothing',
        [id, subjectId, label, openedAt],
      );
    },
    async resolveAlert(id, resolvedAt, reason) {
      await db.query(
        'update alerts set resolved_at = $2, resolve_reason = $3 where id = $1 and resolved_at is null',
        [id, resolvedAt, reason],
      );
    },

    async listIgnores() {
      const { rows } = await db.query('select * from ignores order by ignored_at');
      return rows.map((r) => ({ subjectId: r.subject_id, ignoredAt: iso(r.ignored_at), ignoredBy: r.ignored_by }));
    },
    async addIgnore(subjectId, ignoredAt, ignoredBy = null) {
      await db.query(
        `insert into ignores (subject_id, ignored_at, ignored_by) values ($1, $2, $3)
         on conflict (subject_id) do update set ignored_at = excluded.ignored_at, ignored_by = excluded.ignored_by`,
        [subjectId, ignoredAt, ignoredBy],
      );
    },
    async removeIgnore(subjectId) {
      await db.query('delete from ignores where subject_id = $1', [subjectId]);
    },

    close: () => db.close(),
  };
}

function subscriptionOut(r) {
  return {
    endpoint: r.endpoint,
    keys: { p256dh: r.p256dh, auth: r.auth },
    userEmail: r.user_email,
    createdAt: iso(r.created_at),
    lastOkAt: iso(r.last_ok_at),
  };
}
