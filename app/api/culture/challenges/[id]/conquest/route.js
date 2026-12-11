import { handle } from '@/lib/http';
import { conquestAction } from '@/lib/queries/conquest';

export const dynamic = 'force-dynamic';
export const fetchCache = 'force-no-store';
export const revalidate = 0;
export const runtime = 'nodejs';
export const maxDuration = 60;

// POST /api/culture/challenges/:id/conquest -> { ok, board, can, ... }: World Conquest games (lib/conquest.js).
//   { action: 'game', office_id, play_date?, countries: [5], scores: [5], raw? } enters (or replaces) an office's game;
//   { action: 'remove', office_id, play_date } removes one (kept, marked deleted).
// The office's people for today and the weekday before (Central); admins any playing office, any day of the season.
// The answer's board hides today's rounds unless one of the viewer's offices has entered today (admins: spoilers: true).
export const POST = handle(async ({ viewer, params, body, now }) => {
  const r = await conquestAction(viewer, params.id, await body(), now);
  return { ok: true, ...r };
});
