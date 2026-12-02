import * as SQLite from 'expo-sqlite';
import { CREATE_TABLES } from './schema';

let db: SQLite.SQLiteDatabase | null = null;

export const getLocalDb = async () => {
  if (db) return db;
  try {
    db = await SQLite.openDatabaseAsync('offline.db', { enableChangeListener: true });
    await initDb(db);
    return db;
  } catch (error) {
    console.error('Error opening database:', error);
    throw error;
  }
};

const migrateHarvestQueue = async (database: SQLite.SQLiteDatabase) => {
  const columns = (await database.getAllAsync(
    'PRAGMA table_info(harvest_records_queue)'
  )) as Array<{ name?: string }>;
  const columnNames = new Set(columns.map((column) => column.name));
  if (!columnNames.has('foto_mime_type')) {
    await database.execAsync('ALTER TABLE harvest_records_queue ADD COLUMN foto_mime_type TEXT');
    console.log('Migrated harvest_records_queue: added foto_mime_type');
  }
};

const initDb = async (database: SQLite.SQLiteDatabase) => {
  try {
    await database.execAsync("PRAGMA journal_mode = WAL");
    await database.execAsync("PRAGMA busy_timeout = 5000");
    await database.execAsync("PRAGMA foreign_keys = ON");
    for (const statement of CREATE_TABLES) {
      await database.execAsync(statement);
    }
    await migrateHarvestQueue(database);
    console.log('Local database initialized');
  } catch (error) {
    console.error('Error initializing local database:', error);
    throw error;
  }
};

export const runQuery = async (query: string, params: any[] = []) => {
    const database = await getLocalDb();
    const safeParams = params.map(p => (p === undefined ? null : p));
    return await database.getAllAsync(query, safeParams);
};

export const runCommand = async (query: string, params: any[] = []) => {
    const database = await getLocalDb();
    const safeParams = params.map(p => (p === undefined ? null : p));
    return await database.runAsync(query, safeParams);
};
