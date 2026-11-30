import { handle } from '@/lib/http';
import { enterDuelScore } from '@/lib/queries/duel';

export const dynamic = 'force-dynamic';
export const fetchCache = 'force-no-store';
export const revalidate = 0;
export const runtime = 'nodejs';
export const maxDuration = 60;

// POST /api/culture/challenges/:id/duel-scores { score, user_id?, play_date? } -> { ok, saved, board }: a GeoGuessr
// 1v1 daily score (lib/duel.js). The player for today or yesterday (Central); admins for any player, any playing day
// up to today. Setting it again changes it.
export const POST = handle(async ({ viewer, params, body, now }) => {
  const r = await enterDuelScore(viewer, params.id, await body(), now);
  return { ok: true, ...r };
});
