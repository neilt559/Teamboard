// GeoGuessr 1v1 (Neil, 2026-11-30): an individual GeoGuessr challenge, weekdays only.
//   Round robin: everyone plays everyone exactly once, one matchup a day (Neil: "start it on a weekday that allows
//     everyone to play everyone once"): n-1 days for an even count, n for an odd one (each player sits out one day).
//     The draw is random (the circle method on shuffled players, rounds in a random order). A matchup = both
//     players' scores on that day's GeoGuessr daily; the higher one wins, the same score is a tie (half a win each).
//     A player with no score that day has 0 once the day is over.
//   Standings: win % (wins + half the ties, over matchups played), then points accumulated (every daily score in the
//     round robin, the sit-out day included), then wins, then name.
//   Tournament: the 3 weekdays after the round robin, seeded from the final standings, 8 slots (seeds past the player
//     count are byes): quarterfinals 1v8, 4v5, 2v7, 3v6; semifinals + the 5th-8th semifinals; then the final, 3rd
//     place, 5th place and 7th place. A tie (or two missing scores) goes to the better seed. With exactly three real
//     quarterfinals (7 players) there are no consolation byes (Neil, 2026-11-30): on day 2 the three quarterfinal
//     losers all play and the lowest score takes 7th (a tie for lowest: the worse seed); on day 3 the other two play
//     for 5th and 6th. With 9 players (Neil, 2026-12-06: still 3 days) the top 8 make the championship bracket and the
//     9th seed starts in the loser bracket: on day 2 the four quarterfinal losers and the 9th seed all play, the top
//     two scores play for 5th on day 3, and the other three play one 3-way game for 7th, 8th and 9th.
//   Two winners: the tournament champion, and the highest average daily score over every playing day (a day with
//     no score counts 0 once it's over).
// Players enter their own score for today or yesterday; admins for anyone, any day (lib/queries/duel.js).
// Isomorphic and import-free: the API, the loaders, the page and the unit tests share it. Dates are 'YYYY-MM-DD'
// (Central).

export const SCORE_MAX = 25000;
export const MIN_PLAYERS = 4;
export const MAX_PLAYERS = 9;
const TOURNEY_DAYS = 3;
// Round robin days for n players (one matchup a day each, everyone plays everyone once).
export const rrRounds = (n) => (n % 2 ? n : Math.max(n - 1, 0));

export const DEFAULT_RULES = [
  '%h How it works',
  '- Everyone plays the GeoGuessr daily each day and enters their own score here.',
  '- Round robin first: you play everyone once, one matchup a day (weekdays), drawn at random. The higher score that day wins the matchup.',
  '- Standings go by win percentage, then total points from the round robin.',
  '- Then a three-day seeded tournament from the standings, with games for every place. A tie goes to the better seed.',
  '- With 9 players, the top 8 make the championship bracket and 9th place starts in the loser bracket.',
  '%h Two winners',
  '- The tournament champion.',
  '- The highest average daily score across every playing day (a day you don’t play counts as 0).',
].join('\n');

const utc = (ymd) => { const [y, m, d] = String(ymd).split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };
const ymdOf = (t) => t.toISOString().slice(0, 10);
export const plusDays = (ymd, n) => { const t = utc(ymd); t.setUTCDate(t.getUTCDate() + n); return ymdOf(t); };
export const isYmd = (v) => typeof v === 'string' && /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(v) && ymdOf(utc(v)) === v;
export const isWeekday = (v) => isYmd(v) && ![0, 6].includes(utc(v).getUTCDay());
const dowOf = (v) => utc(v).getUTCDay();
// The weekday k weekdays after a weekday (k may be negative).
export function addWeekdays(ymd, k) {
  let d = ymd;
  const step = k < 0 ? -1 : 1;
  for (let i = 0; i < Math.abs(k); i++) { do d = plusDays(d, step); while ([0, 6].includes(dowOf(d))); }
  return d;
}

// The playing days of a 1v1 with n players that starts on weekday startsOn: the round robin, then the tournament.
export function duelDays(startsOn, n) {
  const rr = [...Array(rrRounds(n))].map((_, i) => addWeekdays(startsOn, i));
  const after = rr.length ? rr[rr.length - 1] : addWeekdays(startsOn, -1);
  const tourney = [...Array(TOURNEY_DAYS)].map((_, i) => addWeekdays(after, i + 1));
  return { rr, tourney, all: [...rr, ...tourney], ends_on: tourney[tourney.length - 1] };
}

// The start that makes the round robin end on a Friday (so the tournament is Monday to Wednesday): the first one
// after `today`.
export function fridayFinishStart(n, today) {
  const rounds = Math.max(rrRounds(n), 1);
  let fri = plusDays(today, (5 - dowOf(today) + 7) % 7 || 7);
  for (;;) {
    const start = addWeekdays(fri, -(rounds - 1));
    if (start > today) return start;
    fri = plusDays(fri, 7);
  }
}

// A score as typed ("21,345" works): a whole number 0..25,000, else null.
export function parseScore(raw) {
  const s = typeof raw === 'number' ? String(raw) : String(raw ?? '').replace(/[,\s]/g, '');
  if (!/^[0-9]{1,6}$/.test(s)) return null;
  const n = Number(s);
  return n <= SCORE_MAX ? n : null;
}

export const fmtScore = (n) => (n == null ? '–' : Number(n).toLocaleString('en-US'));
export const fmtPct = (x) => (x == null ? '–' : `${Math.round(x * 1000) / 10}%`);
export const fmtAvg = (x) => (x == null ? '–' : Math.round(x).toLocaleString('en-US'));

// ---------------------------------------------------------------- the round robin schedule

function shuffled(list, rand) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

// A random full round robin: [{ day, a, b }], every pair exactly once, one matchup per player per day (day 0..
// rrRounds(n)-1; with an odd count one player sits out each day, each player once). The circle method on the
// players in a random order, the days in a random order, home/away at random.
export function makeRoundRobin(playerIds, rand = Math.random) {
  const ids = shuffled(playerIds.map(String), rand);
  if (ids.length % 2) ids.push(null);                      // the sit-out slot
  const n = ids.length;
  const rounds = [];
  let ring = ids.slice(1);
  for (let r = 0; r < n - 1; r++) {
    const line = [ids[0], ...ring];
    const pairs = [];
    for (let i = 0; i < n / 2; i++) {
      const x = line[i];
      const y = line[n - 1 - i];
      if (x != null && y != null) pairs.push(rand() < 0.5 ? [x, y] : [y, x]);
    }
    rounds.push(pairs);
    ring = [ring[ring.length - 1], ...ring.slice(0, -1)];
  }
  return shuffled(rounds, rand).flatMap((pairs, day) => pairs.map(([a, b]) => ({ day, a, b })));
}

// ---------------------------------------------------------------- results

// One matchup on one day. scores: Map 'userId|ymd' -> number. dayOver: today > that day.
//   -> { a_score, b_score, decided, winner: 'a' | 'b' | 'tie' | null }
function result(scores, a, b, ymd, today) {
  const sa = scores.get(`${a}|${ymd}`);
  const sb = scores.get(`${b}|${ymd}`);
  const decided = (sa != null && sb != null) || today > ymd;
  if (!decided) return { a_score: sa ?? null, b_score: sb ?? null, decided: false, winner: null };
  const x = sa ?? 0;
  const y = sb ?? 0;
  return { a_score: sa ?? null, b_score: sb ?? null, decided: true, winner: x > y ? 'a' : y > x ? 'b' : 'tie' };
}

// Rank standings rows (the round robin rule): win %, points, wins, name.
function rankStandings(rows) {
  const sorted = [...rows].sort((p, q) => (q.pct - p.pct) || (q.points - p.points) || (q.wins - p.wins)
    || String(p.name).localeCompare(String(q.name)) || (String(p.user_id) < String(q.user_id) ? -1 : 1));
  let rank = 0;
  return sorted.map((r, i) => {
    const prev = sorted[i - 1];
    if (!prev || prev.pct !== r.pct || prev.points !== r.points || prev.wins !== r.wins) rank = i + 1;
    return { ...r, rank, seed: i + 1 };
  });
}

// The 8-slot bracket: [key, day, label, a source, b source]. A source is a seed number or 'W:<key>' / 'L:<key>'.
const BRACKET = [
  ['qf1', 0, 'Quarterfinal', 1, 8], ['qf2', 0, 'Quarterfinal', 4, 5], ['qf3', 0, 'Quarterfinal', 2, 7], ['qf4', 0, 'Quarterfinal', 3, 6],
  ['sf1', 1, 'Semifinal', 'W:qf1', 'W:qf2'], ['sf2', 1, 'Semifinal', 'W:qf3', 'W:qf4'],
  ['cs1', 1, '5th–8th semifinal', 'L:qf1', 'L:qf2'], ['cs2', 1, '5th–8th semifinal', 'L:qf3', 'L:qf4'],
  ['final', 2, 'Final', 'W:sf1', 'W:sf2'], ['third', 2, '3rd place', 'L:sf1', 'L:sf2'],
  ['fifth', 2, '5th place', 'W:cs1', 'W:cs2'], ['seventh', 2, '7th place', 'L:cs1', 'L:cs2'],
];
const PLACES = { final: [1, 2], third: [3, 4], fifth: [5, 6], seventh: [7, 8] };

// Everything the page shows, from the players, the schedule and the scores.
//   players: [{ user_id, name, ... }]; schedule: [{ day, a, b }]; scores: [{ user_id, play_date, score }]
export function buildDuel({ players, schedule, scores, startsOn, today }) {
  const days = duelDays(startsOn, players.length);
  const RR_DAYS = days.rr.length;
  const byId = new Map(players.map((p) => [String(p.user_id), p]));
  const S = new Map(scores.map((s) => [`${s.user_id}|${s.play_date}`, Number(s.score)]));
  const phase = today < days.rr[0] ? 'upcoming' : today <= days.rr[RR_DAYS - 1] ? 'round_robin'
    : today < days.tourney[0] ? 'between' : today <= days.ends_on ? 'tournament' : 'done';

  // Week 1.
  const rr = schedule.filter((m) => byId.has(String(m.a)) && byId.has(String(m.b)) && m.day >= 0 && m.day < RR_DAYS)
    .sort((x, y) => x.day - y.day)
    .map((m) => {
      const play_date = days.rr[m.day];
      return { day: m.day, play_date, a: String(m.a), b: String(m.b), ...result(S, m.a, m.b, play_date, today) };
    });
  const byes = days.rr.map((d, i) => {
    const busy = new Set(rr.filter((m) => m.day === i).flatMap((m) => [m.a, m.b]));
    return { play_date: d, user_ids: players.map((p) => String(p.user_id)).filter((id) => !busy.has(id)) };
  });
  const standings = rankStandings(players.map((p) => {
    const id = String(p.user_id);
    const mine = rr.filter((m) => m.decided && (m.a === id || m.b === id));
    const wins = mine.filter((m) => (m.a === id ? m.winner === 'a' : m.winner === 'b')).length;
    const ties = mine.filter((m) => m.winner === 'tie').length;
    const losses = mine.length - wins - ties;
    const points = days.rr.reduce((t, d) => t + (S.get(`${id}|${d}`) || 0), 0);
    return { user_id: id, name: p.name, played: mine.length, wins, losses, ties,
      pct: mine.length ? (wins + ties / 2) / mine.length : 0, points };
  }));
  const rrFinal = rr.length > 0 && rr.every((m) => m.decided) && today > days.rr[RR_DAYS - 1];

  // Week 2: seeds from the standings (a projection until the round robin is final).
  const seedOf = new Map(standings.map((r) => [r.user_id, r.seed]));
  const bySeed = new Map(standings.map((r) => [r.seed, r.user_id]));
  const done = new Map();
  const matches = [];
  const resolve = (src) => {
    if (typeof src === 'number') return bySeed.get(src) || null;
    const [kind, key] = src.split(':');
    const m = done.get(key);
    if (!m) return undefined;                      // not known yet
    return kind === 'W' ? m.winner_id : m.loser_id;
  };
  // Exactly three real quarterfinals (7 players): the three losers play one 3-way day instead of byes (Neil,
  // 2026-11-30): on day 2 the lowest score takes 7th; on day 3 the other two play for 5th and 6th.
  // 9 players (Neil, 2026-12-06): the 9th seed joins the four quarterfinal losers on day 2; the top two scores play
  // for 5th on day 3 and the other three play for 7th, 8th and 9th.
  const n = players.length;
  const trio = n === 7;
  const nine = n === 9;
  const group = trio || nine;
  // A group game: entrants best seed first; everyone's score that day ranks them (missing = 0, a tie: the better
  // seed). Decided once every score is in or the day is over.
  const groupGame = (key, day, label, ids) => {
    const play_date = days.tourney[day];
    const m = { key, day, play_date, label, group: true, decided: false, pending: !ids, entrants: [], order: [] };
    if (ids) {
      m.entrants = ids.map((id) => ({ id, seed: seedOf.get(id), score: S.get(`${id}|${play_date}`) ?? null })).sort((x, y) => x.seed - y.seed);
      if (rrFinal && (today > play_date || m.entrants.every((e) => e.score != null))) {
        m.decided = true;
        m.order = [...m.entrants].sort((x, y) => ((y.score ?? 0) - (x.score ?? 0)) || (x.seed - y.seed)).map((e) => e.id);
        const at = (i) => m.entrants.find((e) => e.id === m.order[i])?.score ?? 0;
        m.tied = (i) => at(i) === at(i + 1);
      }
    }
    return m;
  };
  for (const [key, day, label, sa0, sb0] of BRACKET) {
    if (group && (key === 'cs2' || (trio && key === 'seventh'))) continue;
    const play_date = days.tourney[day];
    if (group && key === 'cs1') {
      // The loser bracket's first day: the real quarterfinals' losers (and the 9th seed), once all are decided.
      const qfs = ['qf1', 'qf2', 'qf3', 'qf4'].map((k) => done.get(k)).filter((x) => x && !x.bye);
      const ready = qfs.length === (trio ? 3 : 4);
      const m = groupGame('cons', day, trio ? '5th–7th: lowest score takes 7th' : 'Loser bracket: top 2 play for 5th',
        ready ? [...qfs.map((x) => x.loser_id), ...(nine ? [bySeed.get(9)] : [])] : null);
      m.waiting = trio ? 'The three quarterfinal losers' : 'The four quarterfinal losers and the 9 seed';
      m.note = trio ? 'Lowest score takes 7th; the other two play for 5th' : 'Top two scores play for 5th; the other three play for 7th';
      m.survivors = [];
      if (m.decided) {
        // The top two go on (better seed first). A tie at the cut goes to the better seed.
        m.survivors = m.entrants.filter((e) => m.order.slice(0, 2).includes(e.id)).map((e) => e.id);
        m.tie_break = m.tied(1);
        m.tie_note = trio ? 'Tied for lowest: the worse seed takes 7th' : 'Tied at the cut: the better seed goes on';
        m.won = m.survivors;
        m.tags = trio ? { [m.order[2]]: '7th' } : {};
        if (trio) m.out_id = m.order[2];
        done.set('cons', m);
      }
      delete m.tied;
      matches.push(m);
      continue;
    }
    if (nine && key === 'seventh') {
      const cons = done.get('cons');
      const m = groupGame('low', day, '7th–9th place', cons ? cons.order.slice(2) : null);
      m.waiting = 'The other three from the loser bracket';
      m.note = 'One game, ranked by score: 7th, 8th and 9th';
      if (m.decided) {
        m.won = [m.order[0]];
        m.tie_break = m.tied(0) || m.tied(1);
        m.tie_note = 'Tied: the better seed places higher';
        m.tags = { [m.order[0]]: '7th', [m.order[1]]: '8th', [m.order[2]]: '9th' };
        done.set('low', m);
      }
      delete m.tied;
      matches.push(m);
      continue;
    }
    // After a group day, the 5th place game is its two survivors (better seed first).
    const cons = group && key === 'fifth' ? done.get('cons') : null;
    const a = group && key === 'fifth' ? (cons ? cons.survivors[0] : undefined) : resolve(sa0);
    const b = group && key === 'fifth' ? (cons ? cons.survivors[1] : undefined) : resolve(sb0);
    const m = { key, day, play_date, label, a: a ?? null, b: b ?? null,
      a_seed: a ? seedOf.get(a) : null, b_seed: b ? seedOf.get(b) : null,
      a_score: null, b_score: null, decided: false, bye: false, winner_id: null, loser_id: null, pending: a === undefined || b === undefined };
    if (!m.pending) {
      if (a && b) {
        if (rrFinal) {
          const r = result(S, a, b, play_date, today);
          m.a_score = r.a_score; m.b_score = r.b_score;
          if (r.decided) {
            const aWins = r.winner === 'a' || (r.winner === 'tie' && m.a_seed < m.b_seed);
            m.decided = true; m.winner_id = aWins ? a : b; m.loser_id = aWins ? b : a;
            m.tie_break = r.winner === 'tie';
          }
        }
      } else if (a || b) {
        m.bye = true; m.decided = true; m.winner_id = a || b; m.loser_id = null;
      } else {
        m.bye = true; m.decided = true; m.empty = true;
      }
    }
    if (m.decided) done.set(key, m);
    matches.push(m);
  }
  const places = {};
  for (const [key, [w, l]] of Object.entries(PLACES)) {
    const m = done.get(key);
    if (!m || m.empty) continue;
    if (m.winner_id) places[w] = m.winner_id;
    if (m.loser_id) places[l] = m.loser_id;
  }
  if (done.get('cons')?.out_id) places[7] = done.get('cons').out_id;
  if (done.get('low')) done.get('low').order.forEach((id, i) => { places[7 + i] = id; });

  // The average: every day so far (a past day with no score counts 0; today counts once entered).
  const averages = players.map((p) => {
    const id = String(p.user_id);
    let total = 0;
    let n = 0;
    let played = 0;
    for (const d of days.all) {
      const s = S.get(`${id}|${d}`);
      if (s != null) { total += s; n++; played++; } else if (today > d) n++;
    }
    return { user_id: id, name: p.name, days: n, played, total, average: n ? total / n : null };
  }).sort((p, q) => ((q.average ?? -1) - (p.average ?? -1)) || String(p.name).localeCompare(String(q.name)));
  let rank = 0;
  averages.forEach((r, i) => { if (i === 0 || r.average !== averages[i - 1].average) rank = i + 1; r.rank = r.average == null ? null : rank; });
  const topAvg = averages[0]?.average;
  const over = today > days.ends_on;

  return {
    days, phase, players: players.map((p) => ({ ...p, user_id: String(p.user_id) })),
    rr, byes, standings, rr_final: rrFinal,
    tournament: { projected: !rrFinal, matches: matches.filter((m) => !m.empty), places,
      loser_start_id: nine ? bySeed.get(9) : null },      // 9 players: the 9th seed, no game on tournament day 1
    averages,
    champion_id: places[1] || null,
    top_average_ids: over && topAvg != null ? averages.filter((r) => r.average === topAvg).map((r) => r.user_id) : [],
    leader_average_ids: topAvg != null ? averages.filter((r) => r.average === topAvg).map((r) => r.user_id) : [],
    names: Object.fromEntries(players.map((p) => [String(p.user_id), p.name])),
  };
}

// The matchup a player has on a day (round robin or tournament), or null.
// A group game (the loser bracket with 7 or 9 players) counts as a matchup for everyone in it.
export function matchupFor(board, userId, ymd) {
  const id = String(userId);
  return board.rr.find((m) => m.play_date === ymd && (m.a === id || m.b === id))
    || board.tournament.matches.find((m) => m.play_date === ymd && (m.a === id || m.b === id || (m.group && m.entrants.some((e) => e.id === id))))
    || null;
}

// Who a player faces in a matchup: one name, or everyone else in a group game.
export function opponentsOf(m, userId, names) {
  const id = String(userId);
  if (!m) return null;
  if (m.group) {
    const list = m.entrants.filter((e) => e.id !== id).map((e) => names[e.id] || 'Someone');
    return list.length < 3 ? list.join(' and ') : `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`;
  }
  const other = m.a === id ? m.b : m.a;
  return other ? names[other] || 'Someone' : null;
}

// Who may enter a score: the player themself for today or yesterday (a challenge day, not before it starts); admins
// for any player, any challenge day up to today.
export function canEnterScore(viewer, c, board, userId, ymd, today) {
  if (!viewer || !c || c.archived || !board) return false;
  if (!board.days.all.includes(ymd) || ymd > today) return false;
  if (!board.players.some((p) => p.user_id === String(userId))) return false;
  if (viewer.is_admin) return true;
  return String(viewer.id) === String(userId) && ymd >= plusDays(today, -1);
}
