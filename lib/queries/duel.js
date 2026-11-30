import 'server-only';
import { query, transaction } from '../db.js';
import { HttpError, bad, forbidden, parseId } from '../http.js';
import { chicagoToday } from '../time.js';
import {
  MAX_PLAYERS, MIN_PLAYERS, buildDuel, canEnterScore, fmtScore, isYmd, makeRoundRobin, matchupFor, parseScore, plusDays,
} from '../duel.js';

// GeoGuessr 1v1 (Neil, 2026-11-30; rules in lib/duel.js): the players, the round robin draw, the daily scores.
// Company-public like every challenge: everyone sees every score, matchup and standing. Results are worked out from
// the scores each time (lib/duel.js buildDuel), so nothing has to run at midnight.
// No import from ./challenges.js (it imports this file).

const READ = { readOnly: true, isolationLevel: 'RepeatableRead' };
const NAME_SQL = (a) => `COALESCE(NULLIF(${a}.display_name, ''), ${a}.username)`;
const ROW = `SELECT c.id, c.title, c.kind, c.starts_on, c.ends_on, c.archived_at FROM culture_challenges c WHERE c.id = $1::bigint`;
const shapeRow = (r) => (r ? { id: String(r.id), title: r.title || '', kind: r.kind, starts_on: r.starts_on, ends_on: r.ends_on,
  archived: r.archived_at != null } : null);

// Players, draw and scores of some 1v1 challenges, in three reads.
async function duelRows(ids) {
  if (!ids.length) return { players: [], matches: [], scores: [] };
  const [players, matches, scores] = (await transaction([
    query(`SELECT p.challenge_id, p.user_id, ${NAME_SQL('u')} AS name, u.username, u.avatar_v, o.name AS office_name
           FROM culture_duel_players p JOIN users u ON u.id = p.user_id LEFT JOIN offices o ON o.id = u.office_id
           WHERE p.challenge_id = ANY($1::bigint[]) ORDER BY lower(${NAME_SQL('u')}), u.id`, [ids]),
    query(`SELECT challenge_id, day, a_user_id, b_user_id FROM culture_duel_matches
           WHERE challenge_id = ANY($1::bigint[]) ORDER BY day, id`, [ids]),
    query(`SELECT s.challenge_id, s.user_id, s.play_date, s.score, s.updated_at, s.created_at,
                  (SELECT ${NAME_SQL('x')} FROM users x WHERE x.id = COALESCE(s.updated_by, s.entered_by)) AS by_name,
                  COALESCE(s.updated_by, s.entered_by) AS by_id
           FROM culture_duel_scores s WHERE s.challenge_id = ANY($1::bigint[])`, [ids]),
  ], READ)).map((r) => r.rows);
  return { players, matches, scores };
}

function boardFor(c, rows, today) {
  const cid = String(c.id);
  const players = rows.players.filter((p) => String(p.challenge_id) === cid).map((p) => ({
    user_id: String(p.user_id), name: p.name, username: p.username, avatar_v: p.avatar_v ?? null, office_name: p.office_name ?? null,
  }));
  const schedule = rows.matches.filter((m) => String(m.challenge_id) === cid)
    .map((m) => ({ day: Number(m.day), a: String(m.a_user_id), b: String(m.b_user_id) }));
  const scores = rows.scores.filter((s) => String(s.challenge_id) === cid).map((s) => ({
    user_id: String(s.user_id), play_date: s.play_date, score: Number(s.score),
    by_name: s.by_name ?? null, by_other: s.by_id != null && String(s.by_id) !== String(s.user_id),
  }));
  const board = buildDuel({ players, schedule, scores, startsOn: c.starts_on, today });
  return { ...board, scores, today };
}

// The challenge page (lib/queries/challenges.js loadChallenge hands over once it sees the kind).
export async function loadDuel(viewer, c, now) {
  const today = chicagoToday(now);
  const board = boardFor(c, await duelRows([c.id]), today);
  const uid = String(viewer.id);
  const isPlayer = board.players.some((p) => p.user_id === uid);
  return {
    board,
    me: isPlayer ? uid : null,
    can: {
      score_today: canEnterScore(viewer, c, board, uid, today, today),
      score_yesterday: canEnterScore(viewer, c, board, uid, plusDays(today, -1), today),
      admin: !!viewer.is_admin && !c.archived,
    },
  };
}

// The cards (list, Home, Culture): where the 1v1 stands, the leaders, and whether the viewer still owes today's score.
//   -> Map(id -> { duel: { phase, players, leader, top_average, champion, my_matchup }, can_score })
export async function duelSummaries(viewer, challenges, today) {
  const list = challenges.filter((c) => c.kind === 'duel');
  const out = new Map();
  if (!list.length) return out;
  const rows = await duelRows(list.map((c) => c.id));
  const uid = String(viewer.id);
  for (const c of list) {
    const b = boardFor(c, rows, today);
    const lead = b.standings[0];
    const avg = b.averages[0];
    const mine = matchupFor(b, uid, today);
    const opp = mine ? (mine.a === uid ? mine.b : mine.a) : null;
    const scored = b.scores.some((s) => s.user_id === uid && s.play_date === today);
    out.set(c.id, {
      duel: {
        phase: b.phase,
        players: b.players.length,
        leader: lead && lead.played ? { name: lead.name, wins: lead.wins, losses: lead.losses, ties: lead.ties } : null,
        top_average: avg && avg.average != null ? { name: avg.name, average: avg.average } : null,
        champion: b.champion_id ? b.names[b.champion_id] : null,
        top_average_names: b.top_average_ids.map((id) => b.names[id]),
        my_matchup: mine ? { opponent: opp ? b.names[opp] : null, label: mine.label || 'Round robin' } : null,
        scored_today: scored,
      },
      can_score: !scored && canEnterScore(viewer, c, b, uid, today, today),
    });
  }
  return out;
}

// ---------------------------------------------------------------- setup (create / edit)

// player ids as sent: 4..8 distinct active accounts. Returns the ids, or 400.
export async function pickDuelPlayers(raw) {
  if (!Array.isArray(raw)) throw bad(`Pick the players (${MIN_PLAYERS} to ${MAX_PLAYERS}).`);
  const ids = [...new Set(raw.map((x) => String(x ?? '')))];
  if (ids.some((id) => !/^[0-9]{1,18}$/.test(id))) throw bad('Pick the players from the list.');
  if (ids.length < MIN_PLAYERS || ids.length > MAX_PLAYERS) throw bad(`Pick ${MIN_PLAYERS} to ${MAX_PLAYERS} players.`);
  const r = await query(`SELECT id FROM users WHERE id = ANY($1::bigint[]) AND disabled_at IS NULL`, [ids]);
  if (r.rows.length !== ids.length) throw bad('Pick the players from the list.');
  return ids;
}

// Make the players exactly ids and draw a fresh round robin. Setup only: the caller refuses once the challenge has
// started (a redraw would rewrite results). The players' scores are never touched.
export async function setDuelPlayers(challengeId, ids, rand = Math.random) {
  const cid = String(challengeId);
  const draw = makeRoundRobin(ids, rand);
  await transaction([
    query(`DELETE FROM culture_duel_matches WHERE challenge_id = $1::bigint`, [cid]),
    query(`DELETE FROM culture_duel_players WHERE challenge_id = $1::bigint AND NOT (user_id = ANY($2::bigint[]))
             AND NOT EXISTS (SELECT 1 FROM culture_duel_scores s WHERE s.challenge_id = $1::bigint AND s.user_id = culture_duel_players.user_id)`, [cid, ids]),
    query(`INSERT INTO culture_duel_players (challenge_id, user_id) SELECT $1::bigint, u FROM unnest($2::bigint[]) u
           ON CONFLICT DO NOTHING`, [cid, ids]),
    query(`INSERT INTO culture_duel_matches (challenge_id, day, a_user_id, b_user_id)
           SELECT $1::bigint, (x->>'day')::smallint, (x->>'a')::bigint, (x->>'b')::bigint FROM jsonb_array_elements($2::jsonb) x`,
    [cid, JSON.stringify(draw)]),
  ]);
}

// The edit form: the current player ids, and whether the draw can still change (before the start).
export async function duelSetup(challengeId) {
  const r = await query(`SELECT user_id FROM culture_duel_players WHERE challenge_id = $1::bigint ORDER BY user_id`, [String(challengeId)]);
  return r.rows.map((x) => String(x.user_id));
}

// ---------------------------------------------------------------- scores

// POST /api/culture/challenges/:id/duel-scores { score, user_id?, play_date? } -> { ok, board }: a player's daily
// score (set or changed). The player for today or yesterday; admins for any player, any challenge day up to today.
export async function enterDuelScore(viewer, challengeId, b, now) {
  const cid = parseId(challengeId);
  const today = chicagoToday(now);
  const c = shapeRow((await query(ROW, [cid])).rows[0]);
  if (!c || (c.archived && !viewer.is_admin)) throw new HttpError(404, 'Challenge not found');
  if (c.kind !== 'duel') throw bad('This challenge isn’t a GeoGuessr 1v1.');
  if (c.archived) throw new HttpError(409, 'This challenge is archived.');
  const uid = b?.user_id == null || b.user_id === '' ? String(viewer.id) : String(b.user_id);
  if (!/^[0-9]{1,18}$/.test(uid)) throw bad('Pick the player.');
  const day = b?.play_date == null || b.play_date === '' ? today : String(b.play_date);
  if (!isYmd(day)) throw bad('Pick the day.');
  const score = parseScore(b?.score);
  if (score == null) throw bad('Enter a score from 0 to 25,000.');
  const board = boardFor(c, await duelRows([c.id]), today);
  if (!board.players.some((p) => p.user_id === uid)) throw bad('That person isn’t playing in this 1v1.');
  if (!board.days.all.includes(day)) throw bad('That day isn’t one of this 1v1’s playing days.');
  if (day > today) throw new HttpError(409, 'That day hasn’t come yet.');
  if (!canEnterScore(viewer, c, board, uid, day, today)) {
    throw forbidden(uid !== String(viewer.id)
      ? 'Only the player (or an admin) can enter their score.'
      : 'You can enter your score for today or yesterday. Ask an admin to fix an older one.');
  }
  const me = String(viewer.id);
  const at = new Date(now).toISOString();
  await query(`INSERT INTO culture_duel_scores (challenge_id, user_id, play_date, score, entered_by, created_at)
    VALUES ($1::bigint, $2::bigint, $3::text, $4::int, $5::bigint, $6::timestamptz)
    ON CONFLICT (challenge_id, user_id, play_date) DO UPDATE
      SET score = EXCLUDED.score, updated_at = EXCLUDED.created_at, updated_by = EXCLUDED.entered_by`,
  [cid, uid, day, score, me, at]);
  const fresh = boardFor(c, await duelRows([c.id]), today);
  return { saved: { user_id: uid, play_date: day, score, text: fmtScore(score) }, board: fresh };
}
