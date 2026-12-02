export const tables = Object.freeze([
  'assets', 'versions', 'collections', 'sources', 'source_snapshots', 'files', 'jobs',
  'proposals', 'embeddings', 'compositions', 'runs', 'usage', 'audit', 'settings', 'saved_links',
  'assistant_records', 'capture_rules',
]);

const columns = {
  assets: { version_id: 'versionId', status: 'status' },
  versions: { asset_id: 'assetId', n: 'n' },
  sources: { canonical_url: 'canonicalUrl' },
  source_snapshots: { source_id: 'sourceId', hash: 'contentHash' },
  files: { source_id: 'sourceId' },
  jobs: { source_id: 'sourceId', state: 'state' },
  proposals: { source_id: 'sourceId', status: 'status' },
  embeddings: { version_id: 'versionId', model: 'model' },
  runs: { asset_id: 'assetId' },
};

export const id = () => crypto.randomUUID();
export const now = () => new Date().toISOString();
export class Problem extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function tableName(table) {
  if (!tables.includes(table) && !['mcp_grants','model_budget'].includes(table)) throw new TypeError('Unknown PromptSpace table');
  return table;
}

export function createStore(db, owner) {
  function put(table, value, insertOnly = false) {
    const fields = Object.entries(columns[table] ?? {});
    const names = ['owner', 'id', ...fields.map(([key]) => key), 'data'];
    const update = names.slice(2).map(key => key + '=excluded.' + key).join(',');
    return [
      'INSERT INTO ' + tableName(table) + ' (' + names.join(',') + ') VALUES (' +
      names.map(() => '?').join(',') + ')' + (insertOnly ? '' : ' ON CONFLICT(owner,id) DO UPDATE SET ' + update),
      [owner, value.id, ...fields.map(([, key]) => value[key] ?? null), JSON.stringify(value)],
    ];
  }

  function remove(table, key, {exceptId} = {}) {
    const filter = key ? ' AND id=?' : exceptId ? ' AND id<>?' : '';
    return ['DELETE FROM ' + tableName(table) + ' WHERE owner=?' + filter, filter ? [owner, key || exceptId] : [owner]];
  }

  async function all(table, filter = {}) {
    const entries = Object.entries(filter);
    for (const [key] of entries) {
      if (key !== 'id' && !Object.hasOwn(columns[table] ?? {}, key)) throw new TypeError('Unknown filter');
    }
    const condition = entries.map(([key]) => ' AND ' + key + '=?').join('');
    const rows = await db.all('SELECT data FROM ' + tableName(table) + ' WHERE owner=?' + condition,
      [owner, ...entries.map(([, val]) => val)]);
    return rows.map(row => JSON.parse(row.data));
  }

  async function get(table, key) {
    const row = await db.first('SELECT data FROM ' + tableName(table) + ' WHERE owner=? AND id=?', [owner, key]);
    return row ? JSON.parse(row.data) : null;
  }

  async function snapshot() {
    const relations = await db.readBatch(tables.map(table => ['SELECT data FROM ' + table + ' WHERE owner=?',[owner]]));
    return Object.fromEntries(tables.map((table,index) => [table,relations[index].map(row=>JSON.parse(row.data))]));
  }

  async function revision() {
    const row = await db.first('SELECT rev FROM workspace WHERE owner=?',[owner]);
    return row?.rev ?? 0;
  }

  async function indexedCount(model) {
    const row = await db.first(
      "SELECT count(*) AS count FROM embeddings e JOIN assets a ON e.owner=a.owner AND e.id=a.id AND e.version_id=a.version_id WHERE e.owner=? AND e.model=? AND a.status='active'",
      [owner,model],
    );
    return row.count;
  }

  async function mutate(build) {
    await db.run('INSERT OR IGNORE INTO workspace(owner) VALUES (?)', [owner]);
    for (let attempt = 0; attempt < 6; attempt++) {
      const { rev } = await db.first('SELECT rev FROM workspace WHERE owner=?', [owner]);
      const { ops = [], value } = await build();
      if (!ops.length) return value;
      const guard = id();
      try {
        await db.batch([
          ['INSERT INTO mutation_guard(id,valid) VALUES (?, EXISTS(SELECT 1 FROM workspace WHERE owner=? AND rev=?))',
            [guard, owner, rev]],
          ...ops,
          ['UPDATE workspace SET rev=rev+1 WHERE owner=?', [owner]],
          ['DELETE FROM mutation_guard WHERE id=?', [guard]],
        ]);
        return value;
      } catch (error) {
        if (!/mutation_guard|CHECK constraint failed: valid = 1/i.test(error.message)) throw error;
      }
    }
    throw new Problem(409, '工作区正在更新，请重试。');
  }

  return { owner, all, get, put, remove, mutate, snapshot, indexedCount, revision };
}

export function sqliteAdapter(db) {
  return {
    async all(sql, args) { return db.prepare(sql).all(...args); },
    async first(sql, args) { return db.prepare(sql).get(...args); },
    async run(sql, args) { return db.prepare(sql).run(...args); },
    async readBatch(operations) {
      db.exec('BEGIN');
      try {
        const rows = operations.map(([sql,args])=>db.prepare(sql).all(...args));
        db.exec('COMMIT');
        return rows;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    async batch(operations) {
      db.exec('BEGIN IMMEDIATE');
      try {
        for (const [sql, args] of operations) db.prepare(sql).run(...args);
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
  };
}

export function d1Adapter(db) {
  return {
    async all(sql, args) { return (await db.prepare(sql).bind(...args).all()).results; },
    async first(sql, args) { return db.prepare(sql).bind(...args).first(); },
    async run(sql, args) { return db.prepare(sql).bind(...args).run(); },
    async readBatch(operations) {
      const results = await db.batch(operations.map(([sql,args])=>db.prepare(sql).bind(...args)));
      return results.map(result=>result.results);
    },
    async batch(operations) {
      return db.batch(operations.map(([sql, args]) => db.prepare(sql).bind(...args)));
    },
  };
}

export async function hash(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}
