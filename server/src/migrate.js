import { loadConfig } from './config.js';
import { openDb } from './db.js';

const config = loadConfig();
const db = openDb(process.env.DB_PATH || config.dbPath);
console.log('Migrações aplicadas em', process.env.DB_PATH || config.dbPath);
db.close();
