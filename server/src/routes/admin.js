// Маршруты админ-панели (spec 007). Доступ проверяют requireAuth + requireAdmin в app.js.

import { Router } from 'express';
import { BankCode, BankNameSchema, QuoteSchema } from '../banks.js';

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

  // --- банки и котировки (spec 008) ---
  const bankOr404 = (req, res) => {
    const bank = db.findBank(req.params.id);
    if (!bank) res.status(404).json({ error: 'Банк не найден' });
    return bank;
  };
  const nameTaken = (name, exceptId) => {
    const other = db.findBankByName(name);
    return other && other.id !== exceptId;
  };

  r.get('/banks', (req, res) => res.json({ items: db.listBanks() }));

  r.post('/banks', (req, res) => {
    const { name } = BankNameSchema.parse(req.body);
    if (nameTaken(name)) return res.status(400).json({ error: 'Банк с таким названием уже есть' });
    res.status(201).json(db.createBank(name));
  });

  r.patch('/banks/:id', (req, res) => {
    const bank = bankOr404(req, res);
    if (!bank) return;
    const { name } = BankNameSchema.parse(req.body);
    if (nameTaken(name, bank.id)) return res.status(400).json({ error: 'Банк с таким названием уже есть' });
    res.json(db.renameBank(bank.id, name));
  });

  r.put('/banks/:id/quotes/:code', (req, res) => {
    const bank = bankOr404(req, res);
    if (!bank) return;
    const code = BankCode.parse(req.params.code);
    res.json(db.setQuote(bank.id, code, QuoteSchema.parse(req.body)));
  });

  r.delete('/banks/:id/quotes/:code', (req, res) => {
    const bank = bankOr404(req, res);
    if (!bank) return;
    const code = BankCode.parse(req.params.code);
    const updated = db.removeQuote(bank.id, code);
    if (!updated) return res.status(404).json({ error: 'Котировки по этой валюте нет' });
    res.json(updated);
  });

  r.delete('/banks/:id', (req, res) => {
    if (!db.deleteBank(req.params.id)) return res.status(404).json({ error: 'Банк не найден' });
    res.status(204).end();
  });

  return r;
}
