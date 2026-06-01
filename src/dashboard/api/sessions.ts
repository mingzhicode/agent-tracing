import type { FastifyInstance } from 'fastify';
import { getDb } from '../../storage/db.js';
import { getRecentSessions } from '../../storage/queries.js';
import type { Product } from '../../collectors/types.js';

export function registerSessionsRoutes(app: FastifyInstance): void {
  app.get('/api/sessions', async (request) => {
    getDb();
    const { limit = '50', product } = request.query as { limit?: string; product?: Product };
    const sessions = getRecentSessions(parseInt(limit, 10), product);
    return sessions;
  });

  app.get('/api/sessions/:id', async (request) => {
    const db = getDb();
    const { id } = request.params as { id: string };

    const session = db.prepare('SELECT * FROM sessions WHERE id = ?').get(id);
    if (!session) return { error: 'Session not found' };

    const tokenEvents = db.prepare(
      'SELECT * FROM token_events WHERE session_id = ? ORDER BY timestamp ASC'
    ).all(id);

    const toolEvents = db.prepare(
      'SELECT * FROM tool_events WHERE session_id = ? ORDER BY timestamp ASC'
    ).all(id);

    const promptEvents = db.prepare(
      'SELECT * FROM prompt_events WHERE session_id = ? ORDER BY timestamp ASC'
    ).all(id);

    return { session, tokenEvents, toolEvents, promptEvents };
  });
}
