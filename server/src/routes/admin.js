// Маршруты админ-панели (spec 007). Доступ проверяют requireAuth + requireAdmin в app.js.

import { Router } from 'express';

export function adminRouter({ db }) {
  const r = Router();

  r.get('/stats', (req, res) => res.json(db.stats()));

  r.get('/users', (req, res) => res.json({ items: db.listUsers() }));

  r.delete('/users/:id', (req, res) => {
    const target = db.findUserById(req.params.id);
    if (!target) return res.status(404).json({ error: 'Пользователь не найден' });
    if (target.id === req.user.id) return res.status(400).json({ error: 'Нельзя удалить самого себя' });
    if (target.role === 'admin') return res.status(400).json({ error: 'Нельзя удалить администратора' });
    db.deleteUser(target.id);
    res.status(204).end();
  });

  return r;
}
