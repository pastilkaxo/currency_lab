// Простое хранилище в JSON-файле.
// Для учебного проекта этого достаточно: ноль зависимостей и всё видно глазами в data/db.json.
// Когда понадобится настоящая БД, менять придётся только этот файл.

import { readFileSync, writeFileSync, mkdirSync, existsSync, renameSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';

const EMPTY = { users: [], conversions: [], favorites: [], banks: [] };

export function createDb(file = resolve(import.meta.dirname, '../data/db.json')) {
  let state = structuredClone(EMPTY);

  if (file !== ':memory:' && existsSync(file)) {
    state = { ...EMPTY, ...JSON.parse(readFileSync(file, 'utf8')) };
  }

  function save() {
    if (file === ':memory:') return;
    mkdirSync(dirname(file), { recursive: true });
    // Пишем во временный файл и переименовываем, чтобы не испортить базу при сбое посреди записи.
    const tmp = `${file}.tmp`;
    writeFileSync(tmp, JSON.stringify(state, null, 2));
    renameSync(tmp, file);
  }

  return {
    // --- пользователи ---
    findUserByEmail(email) {
      return state.users.find((u) => u.email === email.toLowerCase()) ?? null;
    },
    findUserById(id) {
      return state.users.find((u) => u.id === id) ?? null;
    },
    createUser({ email, name, passwordHash, baseCurrency = 'RUB', role = 'user' }) {
      const user = {
        id: randomUUID(),
        email: email.toLowerCase(),
        name,
        passwordHash,
        baseCurrency,
        role,
        createdAt: new Date().toISOString(),
      };
      state.users.push(user);
      save();
      return user;
    },
    updateUser(id, patch) {
      const user = this.findUserById(id);
      if (!user) return null;
      Object.assign(user, patch);
      save();
      return user;
    },

    // --- администрирование (spec 007) ---
    // Админ задаётся через ADMIN_EMAIL / ADMIN_PASSWORD: создаём или повышаем, пароль из env — источник истины.
    ensureAdmin({ email, passwordHash, name = 'Администратор' }) {
      const existing = this.findUserByEmail(email);
      if (existing) {
        existing.role = 'admin';
        existing.passwordHash = passwordHash;
        save();
        return existing;
      }
      return this.createUser({ email, name, passwordHash, role: 'admin' });
    },
    listUsers() {
      return state.users.map((u) => ({
        id: u.id,
        email: u.email,
        name: u.name,
        role: u.role ?? 'user',
        createdAt: u.createdAt,
        conversions: state.conversions.filter((c) => c.userId === u.id).length,
        favorites: state.favorites.filter((f) => f.userId === u.id).length,
      }));
    },
    // Удаляет пользователя вместе со всеми его данными. Возвращает false, если такого нет.
    deleteUser(id) {
      const before = state.users.length;
      state.users = state.users.filter((u) => u.id !== id);
      if (state.users.length === before) return false;
      state.conversions = state.conversions.filter((c) => c.userId !== id);
      state.favorites = state.favorites.filter((f) => f.userId !== id);
      save();
      return true;
    },
    stats(now = new Date()) {
      const dayStart = new Date(now);
      dayStart.setHours(0, 0, 0, 0);
      const weekAgo = new Date(now.getTime() - 7 * 86400000);
      const pairs = new Map();
      let today = 0;
      let week = 0;
      for (const c of state.conversions) {
        const at = new Date(c.createdAt);
        if (at >= dayStart) today++;
        if (at >= weekAgo) week++;
        const key = `${c.from}→${c.to}`;
        pairs.set(key, (pairs.get(key) ?? 0) + 1);
      }
      const topPairs = [...pairs.entries()]
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .slice(0, 5)
        .map(([key, count]) => {
          const [from, to] = key.split('→');
          return { from, to, count };
        });
      return {
        users: state.users.length,
        admins: state.users.filter((u) => u.role === 'admin').length,
        conversionsTotal: state.conversions.length,
        conversionsToday: today,
        conversions7d: week,
        topPairs,
      };
    },

    // --- банки и их котировки (spec 008) ---
    // { id, name, quotes: { CODE: { bid, ask, updatedAt } }, createdAt }
    listBanks() {
      return state.banks;
    },
    findBank(id) {
      return state.banks.find((b) => b.id === id) ?? null;
    },
    findBankByName(name) {
      const key = name.trim().toLowerCase();
      return state.banks.find((b) => b.name.toLowerCase() === key) ?? null;
    },
    createBank(name) {
      const bank = { id: randomUUID(), name, quotes: {}, createdAt: new Date().toISOString() };
      state.banks.push(bank);
      save();
      return bank;
    },
    renameBank(id, name) {
      const bank = this.findBank(id);
      if (!bank) return null;
      bank.name = name;
      save();
      return bank;
    },
    setQuote(id, code, { bid, ask }) {
      const bank = this.findBank(id);
      if (!bank) return null;
      bank.quotes[code] = { bid, ask, updatedAt: new Date().toISOString() };
      save();
      return bank;
    },
    removeQuote(id, code) {
      const bank = this.findBank(id);
      if (!bank || !bank.quotes[code]) return null;
      delete bank.quotes[code];
      save();
      return bank;
    },
    deleteBank(id) {
      const before = state.banks.length;
      state.banks = state.banks.filter((b) => b.id !== id);
      if (state.banks.length === before) return false;
      save();
      return true;
    },

    // --- история конвертаций ---
    addConversion(userId, data) {
      const row = { id: randomUUID(), userId, ...data, createdAt: new Date().toISOString() };
      state.conversions.push(row);
      save();
      return row;
    },
    listConversions(userId, limit = 50) {
      return state.conversions
        .filter((c) => c.userId === userId)
        .slice(-limit)
        .reverse();
    },
    clearConversions(userId) {
      state.conversions = state.conversions.filter((c) => c.userId !== userId);
      save();
    },

    // --- избранные пары ---
    listFavorites(userId) {
      return state.favorites.filter((f) => f.userId === userId);
    },
    addFavorite(userId, from, to) {
      const exists = state.favorites.find((f) => f.userId === userId && f.from === from && f.to === to);
      if (exists) return exists;
      const row = { id: randomUUID(), userId, from, to, createdAt: new Date().toISOString() };
      state.favorites.push(row);
      save();
      return row;
    },
    removeFavorite(userId, id) {
      const before = state.favorites.length;
      // Фильтр и по userId тоже: пользователь не может удалить чужую запись, даже зная её id.
      state.favorites = state.favorites.filter((f) => !(f.id === id && f.userId === userId));
      save();
      return state.favorites.length < before;
    },
  };
}
