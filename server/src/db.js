// Простое хранилище в JSON-файле.
// Для учебного проекта этого достаточно: ноль зависимостей и всё видно глазами в data/db.json.
// Когда понадобится настоящая БД, менять придётся только этот файл.

import { readFileSync, writeFileSync, mkdirSync, existsSync, renameSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';

const EMPTY = { users: [], conversions: [], favorites: [] };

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
    createUser({ email, name, passwordHash, baseCurrency = 'RUB' }) {
      const user = {
        id: randomUUID(),
        email: email.toLowerCase(),
        name,
        passwordHash,
        baseCurrency,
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
