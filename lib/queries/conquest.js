import 'server-only';
import { query, transaction } from '../db.js';
import { HttpError, bad, forbidden, noNul, parseId } from '../http.js';
import { chicagoToday } from '../time.js';
import { fmtDay } from '../challenges.js';
import {
  MAX_OFFICES, RAW_MAX, ROUNDS, assignColors, buildConquest, canEnterGame, colorOf, countryName, dayIsVisible, entryDays, fmtPts,
  inOffice, isAdmin, isColorKey, isCountry, isWeekday, isYmd, joinNames, parseRoundScore, sameGame, seasonPhase,
} from '../conquest.js';

// World Conquest (Neil, 2026-12-11; rules in lib/conquest.js): the playing offices and their colors, the daily games
// (pasted from GeoGuessr), and the board worked out from them. Company-public like every challenge, with one
// exception: today's rounds stay hidden (left out here, on the server) from a viewer until one of their offices has
// entered today's game. Which offices have entered today is public. Admins see today's rounds with ?spoilers=1.
// No import from ./challenges.js (it imports this file); the challenge row is read here directly.

const READ = { readOnly: true, isolationLevel: 'RepeatableRead' };
const NAME_SQL = (a) => `COALESCE(NULLIF(${a}.display_name, ''), ${a}.username)`;
const ROW = `SELECT c.id, c.title, c.kind, c.starts_on, c.ends_on, c.archived_at FROM culture_challenges c WHERE c.id = $1::bigint`;
const shapeRow = (r) => (r ? { id: String(r.id), title: r.title || '', kind: r.kind, starts_on: r.starts_on, ends_on: r.ends_on,
  archived: r.archived_at != null } : null);
const short = (ymd) => fmtDay(ymd, { weekday: true });

// The playing offices and live games of some conquest challenges, in one read.
async function conquestRows(ids) {
  if (!ids.length) return { offices: [], games: [] };
  const [offices, games] = (await transaction([
    query(`SELECT q.challenge_id, q.office_id, q.color, o.name
           FROM culture_conquest_offices q JOIN offices o ON o.id = q.office_id
           WHERE q.challenge_id = ANY($1::bigint[]) ORDER BY o.position ASC, o.id ASC`, [ids]),
    query(`SELECT g.challenge_id, g.play_date, g.office_id, g.c1, g.c2, g.c3, g.c4, g.c5, g.s1, g.s2, g.s3, g.s4, g.s5,
                  (SELECT ${NAME_SQL('x')} FROM users x WHERE x.id = COALESCE(g.updated_by, g.entered_by)) AS by_name
           FROM culture_conquest_games g
           WHERE g.challenge_id = ANY($1::bigint[]) AND g.deleted_at IS NULL
           ORDER BY g.play_date ASC, g.office_id ASC`, [ids]),
  ], READ)).map((r) => r.rows);
  return { offices, games };
}

const shapeGame = (g) => ({
  date: g.play_date, office_id: String(g.office_id),
  countries: [g.c1, g.c2, g.c3, g.c4, g.c5], scores: [g.s1, g.s2, g.s3, g.s4, g.s5].map(Number),
  by_name: g.by_name ?? null,
});

// The board as this viewer may see it (lib/conquest.js buildConquest over the visible games), plus the day's facts:
//   today, phase, playing (office ids), mine (the viewer's playing offices), entered_today (public), hidden_today
//   (someone entered today but the viewer can't see it yet), spoilers (an admin looking anyway), entry_days.
function boardFor(viewer, c, rows, today, { spoilers = false } = {}) {
  const cid = String(c.id);
  const offices = rows.offices.filter((o) => String(o.challenge_id) === cid)
    .map((o) => ({ id: String(o.office_id), name: o.name, color: o.color }));
  const playing = offices.map((o) => o.id);
  // Games of the playing offices inside the season's dates (an organizer may move the dates later).
  const all = rows.games.filter((g) => String(g.challenge_id) === cid).map(shapeGame)
    .filter((g) => playing.includes(g.office_id) && g.date >= c.starts_on && g.date <= c.ends_on);
  const enteredToday = playing.filter((id) => all.some((g) => g.date === today && g.office_id === id));
  const mine = playing.filter((id) => inOffice(viewer, id));
  const peek = !!spoilers && isAdmin(viewer);
  const reveal = peek || enteredToday.some((id) => mine.includes(id));
  const phase = seasonPhase(c, today);
  const board = buildConquest({ offices, games: all.filter((g) => dayIsVisible(g.date, today, reveal)), final: phase === 'final' });
  return {
    ...board, today, phase, playing, mine,
    entered_today: enteredToday,
    hidden_today: enteredToday.length > 0 && !reveal,
    spoilers: peek && enteredToday.length > 0 && !enteredToday.some((id) => mine.includes(id)),
    entry_days: entryDays(c, today),
  };
}

// What the viewer can do: the office and day pairs they can enter a game for (today and the weekday before, for their
// own offices; admins any playing office), and the admin tools (any office, any day of the season up to today).
function canFor(viewer, c, b, today) {
  const enter = [];
  for (const id of b.playing) {
    for (const d of b.entry_days) if (canEnterGame(viewer, c, id, d, today, b.playing)) enter.push({ office_id: id, day: d });
  }
  return { enter, admin: isAdmin(viewer) && !c.archived };
}

// The challenge page (lib/queries/challenges.js loadChallenge hands over once it sees the kind).
export async function loadConquest(viewer, c, now, { spoilers = false } = {}) {
  const today = chicagoToday(now);
  const board = boardFor(viewer, c, await conquestRows([c.id]), today, { spoilers });
  return { board, can: canFor(viewer, c, board, today) };
}

// The cards (list, Home, Culture): the standings, the leaders, which offices have entered today, and whether one of
// the viewer's offices still owes today's game.
//   -> Map(id -> { conquest: { phase, offices: [...], leaders, champion, claimed, hidden_today }, can_enter })
export async function conquestSummaries(viewer, challenges, today) {
  const list = challenges.filter((c) => c.kind === 'conquest');
  const out = new Map();
  if (!list.length) return out;
  const rows = await conquestRows(list.map((c) => c.id));
  for (const c of list) {
    const b = boardFor(viewer, c, rows, today);
    const names = Object.fromEntries(b.offices.map((o) => [o.id, o.name]));
    const byId = new Map(b.offices.map((o) => [o.id, o]));
    out.set(c.id, {
      conquest: {
        phase: b.phase,
        offices: b.standings.map((s) => {
          const o = byId.get(s.id);
          return { id: o.id, name: o.name, hex: o.hex, color_name: o.color_name, countries: o.countries, fivek: o.fivek,
            rank: s.rank, mine: b.mine.includes(o.id), entered_today: b.entered_today.includes(o.id) };
        }),
        leaders: b.leaders.map((id) => names[id]),
        champion: b.champion ? b.champion.office_ids.map((id) => names[id]) : null,
        claimed: b.claimed,
        hidden_today: b.hidden_today,
      },
      can_enter: b.mine.some((id) => !b.entered_today.includes(id) && canEnterGame(viewer, c, id, today, today, b.playing)),
    });
  }
  return out;
}

// ---------------------------------------------------------------- setup (challenge create / edit)

// office_ids as sent: 1..7 distinct offices that exist and aren't archived (an office already playing in this
// challenge may stay even if it was archived since). colors: optional { office id: color key }, each office its own:
// a color another playing office keeps (it isn't given a new one in the same request) is refused, never taken from it.
//   -> { ids, colors } (colors: the ones asked for, checked) or 400. Reads only: nothing is written before it passes.
export async function pickConquestOffices(rawIds, rawColors, challengeId = null) {
  if (!Array.isArray(rawIds) || !rawIds.length) throw bad('Pick the offices that play.');
  const ids = [...new Set(rawIds.map((v) => String(v ?? '')))];
  if (ids.some((v) => !/^[0-9]{1,18}$/.test(v))) throw bad('Pick the offices from the list.');
  if (ids.length > MAX_OFFICES) throw bad(`Pick ${MAX_OFFICES} offices at most.`);
  if (rawColors != null && (typeof rawColors !== 'object' || Array.isArray(rawColors))) throw bad('Pick a color for each office.');
  const colors = {};
  for (const [k, v] of Object.entries(rawColors || {})) {
    if (!ids.includes(String(k))) continue;
    if (!isColorKey(v)) throw bad('Pick each office’s color from the list.');
    colors[String(k)] = v;
  }
  if (new Set(Object.values(colors)).size !== Object.keys(colors).length) throw bad('Give each office its own color.');
  const r = await query(`SELECT o.id, o.name FROM offices o WHERE o.id = ANY($1::bigint[])
      AND (NOT o.archived OR EXISTS (SELECT 1 FROM culture_conquest_offices q WHERE q.challenge_id = $2::bigint AND q.office_id = o.id))`,
  [ids, challengeId]);
  if (r.rows.length !== ids.length) throw bad('Pick the offices from the list.');
  if (challengeId != null && Object.keys(colors).length) {
    const names = new Map(r.rows.map((o) => [String(o.id), o.name]));
    const cur = (await query(`SELECT office_id, color FROM culture_conquest_offices WHERE challenge_id = $1::bigint`, [challengeId])).rows;
    for (const x of cur) {
      const id = String(x.office_id);
      if (!ids.includes(id) || id in colors) continue;          // leaving, or getting a new color in this request
      if (Object.values(colors).includes(x.color)) {
        throw bad(`${names.get(id)} already has ${colorOf(x.color).name}. Give each office its own color.`);
      }
    }
  }
  return { ids, colors };
}

// Make the playing offices exactly ids, with the colors asked for (an office not asked keeps its color, else gets its
// default: Charlotte green, Asheville gray, Chandler black, others the first free one). An office that has played
// can't leave (409). Its games are never touched.
export async function setConquestOffices(challengeId, ids, asked = {}) {
  const cid = String(challengeId);
  const [cur, names] = (await transaction([
    query(`SELECT q.office_id, q.color, o.name,
        EXISTS (SELECT 1 FROM culture_conquest_games g WHERE g.challenge_id = q.challenge_id AND g.office_id = q.office_id AND g.deleted_at IS NULL) AS played
      FROM culture_conquest_offices q JOIN offices o ON o.id = q.office_id WHERE q.challenge_id = $1::bigint`, [cid]),
    query(`SELECT id, name FROM offices WHERE id = ANY($1::bigint[])`, [ids]),
  ], READ)).map((r) => r.rows);
  const stuck = cur.filter((r) => !ids.includes(String(r.office_id)) && r.played);
  if (stuck.length) {
    throw new HttpError(409, `${joinNames(stuck.map((r) => r.name))} already played, so ${stuck.length === 1 ? 'it stays' : 'they stay'} in the game.`);
  }
  const nameOf = new Map(names.map((o) => [String(o.id), o.name]));
  const now = Object.fromEntries(cur.map((r) => [String(r.office_id), r.color]));
  const colors = assignColors(ids.map((id) => ({ id, name: nameOf.get(id) })), asked, now);
  await transaction([
    query(`DELETE FROM culture_conquest_offices WHERE challenge_id = $1::bigint AND NOT (office_id = ANY($2::bigint[]))
           AND NOT EXISTS (SELECT 1 FROM culture_conquest_games g WHERE g.challenge_id = $1::bigint
                             AND g.office_id = culture_conquest_offices.office_id AND g.deleted_at IS NULL)`, [cid, ids]),
    query(`INSERT INTO culture_conquest_offices (challenge_id, office_id, color)
           SELECT $1::bigint, (x->>'id')::bigint, x->>'color' FROM jsonb_array_elements($2::jsonb) x
           ON CONFLICT (challenge_id, office_id) DO UPDATE SET color = EXCLUDED.color`,
    [cid, JSON.stringify(ids.map((id) => ({ id, color: colors[id] })))]),
  ]);
}

// ---------------------------------------------------------------- games

function pickRounds(b) {
  const countries = b?.countries;
  const scores = b?.scores;
  if (!Array.isArray(countries) || countries.length !== ROUNDS || !Array.isArray(scores) || scores.length !== ROUNDS) {
    throw bad(`A game has ${ROUNDS} rounds: paste the whole result.`);
  }
  const codes = countries.map((x) => String(x ?? '').toUpperCase());
  const bad1 = codes.findIndex((x) => !isCountry(x));
  if (bad1 >= 0) throw bad(`Pick the country for round ${bad1 + 1}.`);
  const pts = scores.map(parseRoundScore);
  const bad2 = pts.findIndex((x) => x == null);
  if (bad2 >= 0) throw bad(`Round ${bad2 + 1} needs a score from 0 to 5,000.`);
  return { countries: codes, scores: pts };
}

// The office and day of a write, checked: a playing office, a weekday of the season up to today, and the viewer allowed.
function pickSlot(viewer, c, b, today, playing, names, verb) {
  const officeId = String(b?.office_id ?? '');
  if (!/^[0-9]{1,18}$/.test(officeId) || !playing.includes(officeId)) throw bad('Pick an office that’s playing.');
  const day = b?.play_date == null || b.play_date === '' ? today : String(b.play_date);
  if (!isYmd(day)) throw bad('Pick the day.');
  if (!isWeekday(day)) throw bad('World Conquest is played on weekdays.');
  if (day > today) throw new HttpError(409, 'That day hasn’t come yet.');
  if (day < c.starts_on || day > c.ends_on) throw bad('Pick a day of this season.');
  if (!canEnterGame(viewer, c, officeId, day, today, playing)) {
    throw forbidden(inOffice(viewer, officeId)
      ? `You can ${verb} your office’s game for today or the weekday before. Ask an admin to fix an older one.`
      : `Only ${names[officeId]}’s people (or an admin) can ${verb} its game.`);
  }
  return { officeId, day };
}

async function challengeFor(viewer, challengeId) {
  const cid = parseId(challengeId);
  const c = shapeRow((await query(ROW, [cid])).rows[0]);
  if (!c || (c.archived && !isAdmin(viewer))) throw new HttpError(404, 'Challenge not found');
  if (c.kind !== 'conquest') throw bad('This challenge isn’t World Conquest.');
  if (c.archived) throw new HttpError(409, 'This challenge is archived.');
  return c;
}

// POST /api/culture/challenges/:id/conquest
//   { action: 'game' (default), office_id, play_date?, countries: [5 codes], scores: [5], raw?, spoilers? }
//     -> { ok, saved, mismatch, board, can }: an office's game for a day, set or replaced.
//   { action: 'remove', office_id, play_date, spoilers? } -> { ok, removed, board, can }: soft delete.
// The office's people for today and the weekday before; admins any playing office, any day of the season up to today.
export async function conquestAction(viewer, challengeId, b, now) {
  const c = await challengeFor(viewer, challengeId);
  const today = chicagoToday(now);
  const action = b?.action == null || b.action === '' ? 'game' : b.action;
  if (action !== 'game' && action !== 'remove') throw bad('Invalid request.');
  const spoilers = b?.spoilers === true;
  const rows = await conquestRows([c.id]);
  const playing = rows.offices.map((o) => String(o.office_id));
  const names = Object.fromEntries(rows.offices.map((o) => [String(o.office_id), o.name]));
  const me = String(viewer.id);
  const at = new Date(now).toISOString();

  if (action === 'remove') {
    const { officeId, day } = pickSlot(viewer, c, b, today, playing, names, 'remove');
    const r = await query(`UPDATE culture_conquest_games SET deleted_at = $4::timestamptz, deleted_by = $5::bigint
      WHERE challenge_id = $1::bigint AND play_date = $2::text AND office_id = $3::bigint AND deleted_at IS NULL RETURNING office_id`,
    [c.id, day, officeId, at, me]);
    if (!r.rows[0]) throw new HttpError(409, `${names[officeId]} has no game for ${short(day)}.`);
    const fresh = await loadConquest(viewer, c, now, { spoilers });
    return { removed: { office_id: officeId, play_date: day }, ...fresh };
  }

  const { officeId, day } = pickSlot(viewer, c, b, today, playing, names, 'enter');
  const { countries, scores } = pickRounds(b);
  noNul(b?.raw);
  const raw = typeof b?.raw === 'string' && b.raw.trim() ? b.raw.trim().slice(0, RAW_MAX) : null;
  const games = rows.games.map(shapeGame);
  const twin = games.find((g) => g.office_id === officeId && g.date !== day && sameGame(g, { countries, scores }));
  if (twin) {
    throw new HttpError(409, `That’s the same game ${names[officeId]} entered for ${short(twin.date)}. Did you copy the right day’s result?`);
  }
  const r = await query(`INSERT INTO culture_conquest_games (challenge_id, play_date, office_id, c1, c2, c3, c4, c5,
      s1, s2, s3, s4, s5, raw, entered_by, created_at)
    VALUES ($1::bigint, $2::text, $3::bigint, $4, $5, $6, $7, $8, $9::int, $10::int, $11::int, $12::int, $13::int, $14,
      $15::bigint, $16::timestamptz)
    ON CONFLICT (challenge_id, play_date, office_id) DO UPDATE
      SET c1 = EXCLUDED.c1, c2 = EXCLUDED.c2, c3 = EXCLUDED.c3, c4 = EXCLUDED.c4, c5 = EXCLUDED.c5,
          s1 = EXCLUDED.s1, s2 = EXCLUDED.s2, s3 = EXCLUDED.s3, s4 = EXCLUDED.s4, s5 = EXCLUDED.s5, raw = EXCLUDED.raw,
          updated_at = EXCLUDED.created_at, updated_by = EXCLUDED.entered_by, deleted_at = NULL, deleted_by = NULL
    RETURNING (xmax = 0) AS inserted`,
  [c.id, day, officeId, ...countries, ...scores, raw, me, at]);
  // Other offices' games that day with different countries (a wrong day pasted, or a different daily).
  const mismatch = games.filter((g) => g.date === day && g.office_id !== officeId && g.countries.some((x, i) => x !== countries[i]))
    .map((g) => names[g.office_id]);
  const fresh = await loadConquest(viewer, c, now, { spoilers });
  const total = scores.reduce((a, s) => a + s, 0);
  return {
    saved: { office_id: officeId, play_date: day, countries, scores, total, replaced: !r.rows[0]?.inserted,
      text: `${names[officeId]}, ${short(day)}: ${fmtPts(total)} (${countries.map(countryName).join(', ')})` },
    mismatch,
    ...fresh,
  };
}
