import express from 'express';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import fs from 'node:fs';
import path from 'node:path';
import { config, projectRoot } from './config.js';
import { ApiError } from './http.js';
import { authRouter } from './routes/auth.js';
import { projectsRouter } from './routes/projects.js';
import { useCasesRouter } from './routes/useCases.js';
import { windowsRouter } from './routes/windows.js';
import { transitionsRouter } from './routes/transitions.js';
import { entitiesRouter } from './routes/entities.js';
import { llmRouter } from './routes/llm.js';
import { scaffoldRouter } from './routes/scaffold.js';
import { exportsRouter } from './routes/exports.js';
import { verificationRouter } from './routes/verification.js';
import { reverseRouter } from './routes/reverse.js';
import { pool } from './db.js';

const app = express();

app.use(
  cors({
    origin: [config.appOrigin, 'http://127.0.0.1:5173'],
    credentials: true,
  }),
);
app.use(express.json({ limit: '4mb' }));
app.use(cookieParser());

app.get('/api/health', async (_req, res) => {
  try {
    const [rows] = await pool.query('SELECT 1 AS ok');
    res.json({ ok: true, db: (rows as { ok: number }[])[0]?.ok === 1 });
  } catch {
    res.status(503).json({ ok: false, db: false });
  }
});

app.use('/api/auth', authRouter);
app.use('/api/projects', projectsRouter);
app.use('/api', useCasesRouter);
app.use('/api', windowsRouter);
app.use('/api', transitionsRouter);
app.use('/api', entitiesRouter);
app.use('/api/llm', llmRouter);
app.use('/api', scaffoldRouter);
app.use('/api', exportsRouter);
app.use('/api', verificationRouter);
app.use('/api', reverseRouter);

// макеты окон
app.use('/api/files/windows', express.static(path.join(config.storageDir, 'windows'), { maxAge: '1h' }));

// статика собранного фронтенда (production)
const webDist = path.resolve(projectRoot, 'web', 'dist');
if (fs.existsSync(webDist)) {
  app.use(express.static(webDist));
  app.get(/^\/(?!api\/).*/, (_req, res) => res.sendFile(path.join(webDist, 'index.html')));
}

// 404 для API
app.use('/api', (_req, _res, next) => next(ApiError.notFound('Метод API не найден')));

// обработчик ошибок
app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  if (err instanceof ApiError) {
    res.status(err.status).json({ error: err.code ?? 'ERROR', message: err.message, details: err.details });
    return;
  }
  if (err instanceof Error && /File too large/i.test(err.message)) {
    res.status(413).json({ error: 'FILE_TOO_LARGE', message: 'Файл слишком большой' });
    return;
  }
  // гонка двух запросов с одним уникальным значением: ограничение БД срабатывает позже проверки в коде
  if ((err as { code?: string } | null)?.code === 'ER_DUP_ENTRY') {
    res.status(409).json({ error: 'CONFLICT', message: 'Такая запись уже существует' });
    return;
  }
  // ошибки express/body-parser (битый JSON, слишком большое тело, неверный charset)
  // несут собственный status — отдаём 4xx клиенту, а не 500
  const status = (err as { status?: number; statusCode?: number } | null)?.status ??
    (err as { statusCode?: number } | null)?.statusCode;
  if (typeof status === 'number' && status >= 400 && status < 500) {
    const type = (err as { type?: string }).type;
    res.status(status).json({
      error: type === 'entity.parse.failed' ? 'INVALID_JSON' : 'BAD_REQUEST',
      message: type === 'entity.parse.failed' ? 'Некорректный JSON в теле запроса' : 'Некорректный запрос',
    });
    return;
  }
  // eslint-disable-next-line no-console
  console.error('[archy] Необработанная ошибка:', err);
  res.status(500).json({ error: 'INTERNAL_ERROR', message: 'Внутренняя ошибка сервера' });
});

app.listen(config.port, () => {
  // eslint-disable-next-line no-console
  console.log(`[archy] API запущен: http://localhost:${config.port}/api (${config.env})`);
});
