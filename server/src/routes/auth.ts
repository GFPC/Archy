import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { authenticate, signToken } from '../auth.js';
import { config } from '../config.js';
import { insert, query, queryOne } from '../db.js';
import { ApiError, asyncHandler, parseBody } from '../http.js';
import type { CurrentUser, Role } from '../types.js';

export const authRouter = Router();

const emailSchema = z
  .string()
  .trim()
  .min(3, 'Укажите email')
  .max(255)
  .email('Укажите корректный email');

const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, 'Введите пароль'),
});

const registerSchema = z.object({
  fullName: z.string().trim().min(3, 'Укажите ФИО').max(255),
  email: emailSchema,
  password: z.string().min(8, 'Пароль должен содержать не менее 8 символов').max(128),
});

interface UserRow {
  id: number;
  full_name: string;
  email: string;
  password_hash: string;
  role: Role;
  is_active: number;
}

function toCurrentUser(row: UserRow): CurrentUser {
  return { id: Number(row.id), fullName: row.full_name, email: row.email, role: row.role };
}

function setCookie(res: import('express').Response, token: string) {
  res.cookie('archy_token', token, {
    httpOnly: true,
    sameSite: 'lax',
    maxAge: config.jwt.ttlHours * 3600 * 1000,
  });
}

authRouter.post(
  '/register',
  asyncHandler(async (req, res) => {
    const body = parseBody(registerSchema, req.body);
    const email = body.email.toLowerCase();

    const exists = await queryOne<{ id: number }>('SELECT id FROM users WHERE email = ?', [email]);
    if (exists) throw new ApiError(409, 'Учётная запись с данным email уже существует', 'EMAIL_TAKEN');

    const hash = await bcrypt.hash(body.password, 12);
    // Регистрация создаёт учётную запись с ролью «Пользователь» (п. 1.1)
    const id = await insert('INSERT INTO users (full_name, email, password_hash, role, is_active) VALUES (?, ?, ?, ?, TRUE)', [
      body.fullName,
      email,
      hash,
      'USER',
    ]);

    const row = await queryOne<UserRow>('SELECT * FROM users WHERE id = ?', [id]);
    if (!row) throw new ApiError(500, 'Не удалось создать учётную запись');

    const user = toCurrentUser(row);
    const token = signToken(user);
    setCookie(res, token);
    res.status(201).json({ token, user });
  }),
);

authRouter.post(
  '/login',
  asyncHandler(async (req, res) => {
    const body = parseBody(loginSchema, req.body);
    const row = await queryOne<UserRow>('SELECT * FROM users WHERE email = ?', [body.email.toLowerCase()]);
    if (!row) throw new ApiError(401, 'Неверный email или пароль', 'INVALID_CREDENTIALS');

    const ok = await bcrypt.compare(body.password, row.password_hash);
    if (!ok) throw new ApiError(401, 'Неверный email или пароль', 'INVALID_CREDENTIALS');
    if (!row.is_active) throw new ApiError(403, 'Учётная запись отключена администратором', 'USER_DISABLED');

    const user = toCurrentUser(row);
    const token = signToken(user);
    setCookie(res, token);
    res.json({ token, user });
  }),
);

authRouter.post(
  '/logout',
  asyncHandler(async (_req, res) => {
    res.clearCookie('archy_token');
    res.json({ ok: true });
  }),
);

authRouter.get(
  '/me',
  authenticate,
  asyncHandler(async (req, res) => {
    res.json({ user: req.user });
  }),
);

authRouter.post(
  '/password',
  authenticate,
  asyncHandler(async (req, res) => {
    const body = parseBody(
      z.object({
        currentPassword: z.string().min(1, 'Введите текущий пароль'),
        newPassword: z.string().min(8, 'Пароль должен содержать не менее 8 символов'),
      }),
      req.body,
    );
    const row = await queryOne<UserRow>('SELECT * FROM users WHERE id = ?', [req.user!.id]);
    if (!row) throw ApiError.notFound('Пользователь не найден');
    if (!(await bcrypt.compare(body.currentPassword, row.password_hash))) {
      throw ApiError.badRequest('Текущий пароль указан неверно');
    }
    await query('UPDATE users SET password_hash = ? WHERE id = ?', [
      await bcrypt.hash(body.newPassword, 12),
      req.user!.id,
    ]);
    res.json({ ok: true });
  }),
);
