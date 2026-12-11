import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { ZodError, type ZodTypeAny, type z } from 'zod';

export class ApiError extends Error {
  status: number;
  code?: string;
  details?: unknown;

  constructor(status: number, message: string, code?: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }

  static badRequest(message: string, details?: unknown) {
    return new ApiError(400, message, 'BAD_REQUEST', details);
  }
  static unauthorized(message = 'Требуется авторизация') {
    return new ApiError(401, message, 'UNAUTHORIZED');
  }
  static forbidden(message = 'Недостаточно прав для выполнения действия') {
    return new ApiError(403, message, 'FORBIDDEN');
  }
  static notFound(message = 'Объект не найден') {
    return new ApiError(404, message, 'NOT_FOUND');
  }
  static conflict(message: string, details?: unknown) {
    return new ApiError(409, message, 'CONFLICT', details);
  }
}

export function asyncHandler(fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>): RequestHandler {
  return (req, res, next) => {
    fn(req, res, next).catch(next);
  };
}

export function parseBody<T extends ZodTypeAny>(schema: T, value: unknown): z.infer<T> {
  try {
    return schema.parse(value);
  } catch (e) {
    if (e instanceof ZodError) {
      const first = e.errors[0];
      throw ApiError.badRequest(first?.message ?? 'Некорректные данные', e.errors);
    }
    throw e;
  }
}

export function idParam(req: Request, name = 'id'): number {
  const raw = req.params[name];
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) throw ApiError.badRequest('Некорректный идентификатор');
  return n;
}
