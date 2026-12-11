import type { NextFunction, Request, RequestHandler, Response } from 'express';
import jwt from 'jsonwebtoken';
import { config } from './config.js';
import { queryOne } from './db.js';
import { ApiError } from './http.js';
import type { CurrentUser, Role } from './types.js';

interface TokenPayload {
  sub: number;
  role: Role;
  email: string;
}

export function signToken(user: CurrentUser): string {
  const payload: TokenPayload = { sub: user.id, role: user.role, email: user.email };
  return jwt.sign(payload, config.jwt.secret, { expiresIn: `${config.jwt.ttlHours}h` });
}

function readToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (header?.startsWith('Bearer ')) return header.slice(7).trim();
  const cookie = (req as Request & { cookies?: Record<string, string> }).cookies?.archy_token;
  return cookie ?? null;
}

export const authenticate: RequestHandler = (req, _res, next) => {
  const token = readToken(req);
  if (!token) return next(ApiError.unauthorized());
  try {
    const payload = jwt.verify(token, config.jwt.secret) as unknown as TokenPayload;
    queryOne<{ id: number; full_name: string; email: string; role: Role; is_active: number }>(
      'SELECT id, full_name, email, role, is_active FROM users WHERE id = ?',
      [payload.sub],
    )
      .then((row) => {
        if (!row || !row.is_active) return next(ApiError.unauthorized('Учётная запись неактивна'));
        req.user = { id: Number(row.id), fullName: row.full_name, email: row.email, role: row.role };
        next();
      })
      .catch(next);
  } catch {
    next(ApiError.unauthorized('Сессия истекла, войдите повторно'));
  }
};

export function requireRole(...roles: Role[]): RequestHandler {
  return (req, _res, next) => {
    if (!req.user) return next(ApiError.unauthorized());
    if (!roles.includes(req.user.role)) return next(ApiError.forbidden());
    next();
  };
}

/** Доступ к проекту: владелец либо ADMIN. */
export async function assertProjectAccess(req: Request, projectId: number): Promise<{ id: number; user_id: number; name: string }> {
  if (!req.user) throw ApiError.unauthorized();
  const project = await queryOne<{ id: number; user_id: number; name: string }>(
    'SELECT id, user_id, name FROM projects WHERE id = ?',
    [projectId],
  );
  if (!project) throw ApiError.notFound('Проект не найден');
  if (req.user.role !== 'ADMIN' && Number(project.user_id) !== req.user.id) {
    throw ApiError.forbidden('Проект принадлежит другому пользователю');
  }
  return project;
}

export function noop(_req: Request, _res: Response, next: NextFunction) {
  next();
}
