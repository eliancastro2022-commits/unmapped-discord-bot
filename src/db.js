import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS self_roles (role_id TEXT PRIMARY KEY, label TEXT NOT NULL, emoji TEXT, position INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS warnings (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL, by_id TEXT NOT NULL, reason TEXT NOT NULL, at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS warnings_by_user ON warnings (user_id, at);
CREATE TABLE IF NOT EXISTS tickets (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL, channel_id TEXT UNIQUE, subject TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open', claimed_by TEXT, opened_at INTEGER NOT NULL, closed_at INTEGER);
`;

/** Everything the bot must remember after it is turned off. */
export class Store {
  constructor(file) {
    if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
    // Everything in one file: whoever copies bot.db, by hand or in the host's backups, copies all of it.
    this.db.exec('PRAGMA journal_mode = DELETE;');
    this.db.exec(SCHEMA);
  }

  close() { this.db.close(); }

  // ---- Settings: ids of channels and roles, chosen with /configurar
  get(key) { return this.db.prepare('SELECT value FROM settings WHERE key = ?').get(key)?.value ?? null; }
  set(key, value) { this.db.prepare('INSERT INTO settings VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(key, value); }

  // ---- Roles that people choose
  selfRoles() { return this.db.prepare('SELECT role_id AS roleId, label, emoji FROM self_roles ORDER BY position').all(); }
  addSelfRole(roleId, label, emoji) {
    this.db.prepare(`INSERT INTO self_roles VALUES (?, ?, ?, (SELECT COALESCE(MAX(position), 0) + 1 FROM self_roles))
      ON CONFLICT (role_id) DO UPDATE SET label = excluded.label, emoji = excluded.emoji`).run(roleId, label, emoji);
  }
  removeSelfRole(roleId) { return this.db.prepare('DELETE FROM self_roles WHERE role_id = ?').run(roleId).changes > 0; }

  // ---- Warnings
  addWarning(userId, byId, reason, at = Date.now()) {
    return Number(this.db.prepare('INSERT INTO warnings (user_id, by_id, reason, at) VALUES (?, ?, ?, ?)').run(userId, byId, reason, at).lastInsertRowid);
  }
  warnings(userId, since = 0) { return this.db.prepare('SELECT id, by_id AS byId, reason, at FROM warnings WHERE user_id = ? AND at >= ? ORDER BY at').all(userId, since); }
  removeWarning(id) { return this.db.prepare('DELETE FROM warnings WHERE id = ?').run(id).changes > 0; }

  // ---- Tickets
  addTicket(userId, subject) {
    return Number(this.db.prepare('INSERT INTO tickets (user_id, subject, opened_at) VALUES (?, ?, ?)').run(userId, subject, Date.now()).lastInsertRowid);
  }
  setTicketChannel(id, channelId) { this.db.prepare('UPDATE tickets SET channel_id = ? WHERE id = ?').run(channelId, id); }
  dropTicket(id) { this.db.prepare('DELETE FROM tickets WHERE id = ?').run(id); }
  ticketIn(channelId) {
    return this.db.prepare('SELECT id, user_id AS userId, channel_id AS channelId, subject, status, claimed_by AS claimedBy FROM tickets WHERE channel_id = ?').get(channelId) ?? null;
  }
  openTickets(userId) { return this.db.prepare(`SELECT id, channel_id AS channelId FROM tickets WHERE user_id = ? AND status = 'open'`).all(userId); }
  /** Each returns false if somebody was faster. */
  claimTicket(id, staffId) { return this.db.prepare(`UPDATE tickets SET claimed_by = ? WHERE id = ? AND claimed_by IS NULL AND status = 'open'`).run(staffId, id).changes > 0; }
  closeTicket(id) { return this.db.prepare(`UPDATE tickets SET status = 'closed', closed_at = ? WHERE id = ? AND status = 'open'`).run(Date.now(), id).changes > 0; }
  reopenTicket(id) { return this.db.prepare(`UPDATE tickets SET status = 'open', closed_at = NULL WHERE id = ? AND status = 'closed'`).run(id).changes > 0; }
}
