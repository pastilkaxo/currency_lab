// Регистрация, вход и проверка токена.

import { Router } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { z } from 'zod';

const RegisterSchema = z.object({
  email: z.string().trim().email('Некорректный email'),
  name: z.string().trim().min(1, 'Укажите имя').max(60),
  password: z.string().min(8, 'Пароль — минимум 8 символов').max(200),
});

const LoginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1),
});

export function publicUser(u) {
  return { id: u.id, email: u.email, name: u.name, baseCurrency: u.baseCurrency, role: u.role ?? 'user', createdAt: u.createdAt };
}

export function authRouter({ db, jwtSecret }) {
  const r = Router();
  const sign = (user) => jwt.sign({ sub: user.id }, jwtSecret, { expiresIn: '7d' });

  r.post('/register', async (req, res) => {
    const body = RegisterSchema.parse(req.body);
    if (db.findUserByEmail(body.email)) {
      return res.status(409).json({ error: 'Пользователь с таким email уже есть' });
    }
    const passwordHash = await bcrypt.hash(body.password, 10);
    const user = db.createUser({ email: body.email, name: body.name, passwordHash });
    res.status(201).json({ token: sign(user), user: publicUser(user) });
  });

  r.post('/login', async (req, res) => {
    const body = LoginSchema.parse(req.body);
    const user = db.findUserByEmail(body.email);
    // Одинаковый ответ для «нет пользователя» и «неверный пароль»: не подсказываем, какие email зарегистрированы.
    const ok = user && (await bcrypt.compare(body.password, user.passwordHash));
    if (!ok) return res.status(401).json({ error: 'Неверный email или пароль' });
    res.json({ token: sign(user), user: publicUser(user) });
  });

  return r;
}

// optional: без заголовка Authorization запрос проходит как гостевой (req.user не задан).
// Присланный, но неверный токен — всегда 401: клиент не должен молча работать с протухшей сессией.
function authenticate({ db, jwtSecret, optional }) {
  return (req, res, next) => {
    const header = req.get('authorization') ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : null;
    if (!token) {
      if (optional && !header) return next();
      return res.status(401).json({ error: 'Нужно войти' });
    }
    try {
      const { sub } = jwt.verify(token, jwtSecret);
      const user = db.findUserById(sub);
      if (!user) return res.status(401).json({ error: 'Пользователь не найден' });
      req.user = user;
      next();
    } catch {
      res.status(401).json({ error: 'Сессия истекла, войдите снова' });
    }
  };
}

export const requireAuth = ({ db, jwtSecret }) => authenticate({ db, jwtSecret, optional: false });

// Гостевой доступ (spec 006): маршруты, которые работают и без входа.
export const optionalAuth = ({ db, jwtSecret }) => authenticate({ db, jwtSecret, optional: true });

// Только для администратора (spec 007). Ставится после requireAuth.
export function requireAdmin(req, res, next) {
  if (req.user?.role !== 'admin') return res.status(403).json({ error: 'Нужны права администратора' });
  next();
}
