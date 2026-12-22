import { MongoClient, ObjectId } from 'mongodb';

const DEFAULT_URI = 'mongodb://127.0.0.1:27017';
const DEFAULT_DB = 'tournament_calc';
const COLLECTION = 'tournaments';

function extractDbNameFromUri(uri) {
  if (!uri || typeof uri !== 'string') return '';
  try {
    const parsed = new URL(uri);
    const pathname = (parsed.pathname || '').replace(/^\/+/, '').trim();
    return pathname || '';
  } catch {
    return '';
  }
}

function escapeRegex(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function serializeDoc(doc) {
  if (!doc) return null;
  const { _id, ...rest } = doc;
  return { id: String(_id), ...rest };
}

export function createMongoStore({ uri, dbName } = {}) {
  const resolvedUri = uri || process.env.MONGODB_URI || DEFAULT_URI;
  const resolvedDbName =
    dbName || process.env.MONGODB_DB || extractDbNameFromUri(resolvedUri) || DEFAULT_DB;

  let client = null;
  let db = null;
  let connected = false;

  async function connectMongo(opts = {}) {
    const targetUri = opts.uri || resolvedUri;
    const targetDb =
      opts.dbName ||
      (opts.uri ? extractDbNameFromUri(opts.uri) : '') ||
      resolvedDbName;

    try {
      client = new MongoClient(targetUri, { serverSelectionTimeoutMS: 1500 });
      await client.connect();
      db = client.db(targetDb);
      const col = db.collection(COLLECTION);
      await col.createIndexes([
        { key: { playedAt: -1, createdAt: -1 } },
        { key: { format: 1, playedAt: -1 } },
      ]);
      connected = true;
      return { connected: true, dbName: targetDb };
    } catch (error) {
      connected = false;
      db = null;
      if (client) {
        await client.close().catch(() => {});
        client = null;
      }
      console.warn(`[mongo] No se pudo conectar a ${targetUri} (${targetDb}): ${error.message}`);
      return { connected: false, dbName: targetDb, error: error.message };
    }
  }

  function isConnected() {
    return connected && Boolean(db);
  }

  function getDbName() {
    return db ? db.databaseName : resolvedDbName;
  }

  function getCollection() {
    if (!isConnected()) {
      throw new Error('MongoDB no disponible');
    }
    return db.collection(COLLECTION);
  }

  async function listTournaments({ format, eventType, currency, from, to, q, limit = 200 } = {}) {
    const col = getCollection();
    const filter = {};

    if (format) filter.format = String(format);
    if (eventType) filter.eventType = String(eventType);
    if (currency) filter.currency = String(currency);

    if (from || to) {
      filter.playedAt = {};
      if (from) filter.playedAt.$gte = String(from);
      if (to) filter.playedAt.$lte = String(to);
    }

    if (q && String(q).trim()) {
      const rx = { $regex: escapeRegex(String(q).trim()), $options: 'i' };
      filter.$or = [{ name: rx }, { notes: rx }, { tags: rx }];
    }

    const parsedLimit = Number(limit);
    const safeLimit = Number.isFinite(parsedLimit)
      ? Math.min(500, Math.max(1, Math.trunc(parsedLimit)))
      : 200;

    const docs = await col
      .find(filter)
      .sort({ playedAt: -1, createdAt: -1 })
      .limit(safeLimit)
      .toArray();

    return docs.map(serializeDoc);
  }

  async function insertTournament(doc) {
    const col = getCollection();
    const payload = {
      ...doc,
      createdAt: new Date().toISOString(),
    };
    delete payload._id;
    delete payload.id;

    const res = await col.insertOne(payload);
    return serializeDoc({ _id: res.insertedId, ...payload });
  }

  async function deleteTournament(id) {
    if (!id || !ObjectId.isValid(id)) return false;
    const col = getCollection();
    const res = await col.deleteOne({ _id: new ObjectId(id) });
    return res.deletedCount > 0;
  }

  async function aggregateMongoSummary({ currency = 'eur', format, from, to } = {}) {
    const col = getCollection();
    const match = {};

    if (currency) match.currency = String(currency);
    if (format) match.format = String(format);
    if (from || to) {
      match.playedAt = {};
      if (from) match.playedAt.$gte = String(from);
      if (to) match.playedAt.$lte = String(to);
    }

    const groupMetrics = {
      tournaments: { $sum: 1 },
      totalPlayers: { $sum: { $ifNull: ['$players', 0] } },
      totalRevenue: { $sum: { $ifNull: ['$totalRevenue', 0] } },
      totalCost: { $sum: { $ifNull: ['$totalCost', 0] } },
      totalNetProfit: { $sum: { $ifNull: ['$netProfit', 0] } },
      totalSavings: { $sum: { $ifNull: ['$savings', 0] } },
      totalDeadStockCost: { $sum: { $ifNull: ['$deadStockCost', 0] } },
    };

    const [result] = await col
      .aggregate([
        { $match: match },
        {
          $facet: {
            byFormat: [
              { $group: { _id: '$format', ...groupMetrics } },
              { $sort: { totalNetProfit: -1 } },
            ],
            byMonth: [
              {
                $group: {
                  _id: { $substrBytes: [{ $ifNull: ['$playedAt', ''] }, 0, 7] },
                  ...groupMetrics,
                },
              },
              { $sort: { _id: 1 } },
            ],
            totals: [{ $group: { _id: null, ...groupMetrics } }],
          },
        },
      ])
      .toArray();

    const emptyTotals = {
      tournaments: 0,
      totalPlayers: 0,
      totalRevenue: 0,
      totalCost: 0,
      totalNetProfit: 0,
      totalSavings: 0,
      totalDeadStockCost: 0,
    };

    return {
      byFormat: result?.byFormat || [],
      byMonth: result?.byMonth || [],
      totals: result?.totals?.[0] ? { ...result.totals[0], _id: undefined } : emptyTotals,
    };
  }

  async function dropCollection() {
    if (!isConnected()) return false;
    try {
      await db.collection(COLLECTION).drop();
      return true;
    } catch (err) {
      if (err?.codeName === 'NamespaceNotFound' || err?.code === 26) return false;
      throw err;
    }
  }

  async function closeMongo() {
    connected = false;
    db = null;
    if (client) {
      const c = client;
      client = null;
      await c.close().catch(() => {});
    }
  }

  return {
    connectMongo,
    isConnected,
    getDbName,
    listTournaments,
    insertTournament,
    deleteTournament,
    aggregateMongoSummary,
    dropCollection,
    closeMongo,
  };
}

const defaultStore = createMongoStore();

export const connectMongo = (...args) => defaultStore.connectMongo(...args);
export const isConnected = () => defaultStore.isConnected();
export const getDbName = () => defaultStore.getDbName();
export const listTournaments = (...args) => defaultStore.listTournaments(...args);
export const insertTournament = (...args) => defaultStore.insertTournament(...args);
export const deleteTournament = (...args) => defaultStore.deleteTournament(...args);
export const aggregateMongoSummary = (...args) => defaultStore.aggregateMongoSummary(...args);
export const dropCollection = () => defaultStore.dropCollection();
export const closeMongo = () => defaultStore.closeMongo();
