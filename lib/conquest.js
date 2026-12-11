// World Conquest (Neil, 2026-12-11): offices claim the world one GeoGuessr round at a time over a season (the first
// three months of 2027). The rules, as Neil set them:
//   Every weekday each playing office plays the GeoGuessr Daily Challenge together, hits Copy on the results screen
//     and pastes it here: the 5 rounds, each a country and a score (parseShare reads it; nothing is typed).
//   A country belongs to the office with the best record there this season, kept over the whole season (Neil: "the
//     game remembers the scores for each country... it doesn't turn into just who wins more each day"):
//       1. the most 5Ks (perfect 5,000 rounds) there; with none, or the same number,
//       2. the best single round score there; still tied,
//       3. whoever got there first keeps it: to take a country you have to beat the record, not tie it. Offices that
//          got there on the same day share it (it counts for each of them) until someone beats it.
//   The office with the most countries at the end of the season wins; equal countries -> more 5Ks in all; still equal
//   -> co-champions.
//   No spoilers: today's rounds stay hidden from anyone whose office hasn't entered today's game, until the day is over
//   (Central). Everything is worked out from the stored games each time, so nothing runs at midnight.
// Each game keeps its own 5 countries: the rules work per country, so an office whose daily differs (a different day's
// challenge) still counts round by round.
// Isomorphic: the API, the loaders, the page, the globe and the unit tests share it. Its only import is the country
// list. Dates are 'YYYY-MM-DD' (Central).
import { COUNTRY_ROWS } from './conquest-countries.js';

export const ROUNDS = 5;
export const ROUND_MAX = 5000;
export const FIVE_K = 5000;
export const RAW_MAX = 4000;   // the pasted result kept with a game (characters)

export const DEFAULT_RULES = [
  '%h Playing',
  '- Every weekday, your office plays the GeoGuessr Daily Challenge together.',
  '- When you finish, hit Copy on GeoGuessr’s results screen and paste it here. TeamBoard reads the 5 countries and your 5 scores.',
  '- No spoilers: today’s countries and scores stay hidden until your office has entered its game (or the day is over).',
  '- Forgot to paste? You can still enter it the next weekday. Older days: ask an admin.',
  '%h Who owns a country',
  '- Each country belongs to the office with the best score there this season. The game remembers every score, all season.',
  '- 5Ks beat everything: once an office gets a 5K (a perfect 5,000) in a country, the office with the most 5Ks there owns it.',
  '- To take a country, beat the record. A tie doesn’t take it: the office that got there first keeps it. Offices that set the same record on the same day share the country, and it counts for each of them.',
  '%h Winning',
  '- The office that owns the most countries at the end of the season wins. Tied? The office with more 5Ks wins. Still tied? They share the title.',
].join('\n');

// ---------------------------------------------------------------- office colors

// Neil, 2026-12-11: Charlotte's countries are CAGE Green, Asheville's CAGE Gray, Arizona's (Chandler) black. Brand hexes
// from the CAGE brand standards (Nov 2026; CAGE Gray = the brand's Light Grey). The three are far apart for colorblind
// viewers too (dataviz validator, worst pair ΔE 39.6). The rest are for an office that joins later.
export const COLORS = [
  { key: 'green', name: 'CAGE Green', hex: '#C2D02E' },
  { key: 'gray', name: 'CAGE Gray', hex: '#58595B' },
  { key: 'black', name: 'Black', hex: '#000000' },
  { key: 'blue', name: 'Blue', hex: '#257DE0' },
  { key: 'orange', name: 'Orange', hex: '#F47230' },
  { key: 'violet', name: 'Violet', hex: '#6A4CE2' },
  { key: 'red', name: 'Red', hex: '#EC4647' },
];
export const MAX_OFFICES = COLORS.length;
const COLOR_BY_KEY = new Map(COLORS.map((c) => [c.key, c]));
export const isColorKey = (k) => typeof k === 'string' && COLOR_BY_KEY.has(k);
export const colorOf = (key) => COLOR_BY_KEY.get(key) || { key: '', name: 'Gray', hex: '#9C9C9C' };

// The color an office gets unless someone picks another: Neil's three by office name.
export function defaultColorKey(name) {
  const n = String(name || '').toLowerCase();
  if (/charlotte|\bclt\b/.test(n)) return 'green';
  if (/asheville|\bavl\b/.test(n)) return 'gray';
  if (/chandler|arizona|phoenix|\baz\b/.test(n)) return 'black';
  return null;
}

// Colors for a set of offices, each its own: from each preference map in turn (the colors asked for, then the ones
// they have now) when it's a color and still free, then the office's default, then the first free one.
//   offices [{ id, name }], ...prefs { id: key } -> { id: key }
export function assignColors(offices, ...prefs) {
  const out = {};
  const used = new Set();
  const take = (id, key) => {
    if (!isColorKey(key) || used.has(key)) return false;
    out[id] = key;
    used.add(key);
    return true;
  };
  for (const p of prefs) for (const o of offices) if (!out[String(o.id)]) take(String(o.id), p?.[String(o.id)]);
  for (const o of offices) if (!out[String(o.id)]) take(String(o.id), defaultColorKey(o.name));
  for (const o of offices) if (!out[String(o.id)]) take(String(o.id), COLORS.find((c) => !used.has(c.key))?.key);
  return out;
}

// ---------------------------------------------------------------- countries

export const COUNTRIES = COUNTRY_ROWS.map(([code, name, continent, lon, lat, dot, aliases]) => ({
  code, name, continent, lon, lat, dot: dot === 1, aliases: aliases ? aliases.split('|') : [],
}));
const BY_CODE = new Map(COUNTRIES.map((c) => [c.code, c]));
export const countryOf = (code) => BY_CODE.get(String(code ?? '').toUpperCase()) || null;
export const isCountry = (code) => typeof code === 'string' && BY_CODE.has(code);
export const countryName = (code) => countryOf(code)?.name || 'Unknown place';

// Search text: no accents, no punctuation, lower case ("Côte d'Ivoire" -> "cote d ivoire").
export const fold = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/[^a-z0-9]+/g, ' ').trim();
// The same, also without "the", "and" and "of", with "st" for "saint" ("St. Kitts & Nevis" = "Saint Kitts and Nevis").
const loose = (f) => ` ${f} `.replace(/ (the|and|of) /g, ' ').replace(/ (the|and|of) /g, ' ').replace(/ saint /g, ' st ')
  .replace(/\s+/g, ' ').trim();
const INDEX = COUNTRIES.map((c) => ({ c, name: fold(c.name), aliases: c.aliases.map(fold), code: c.code.toLowerCase() }));
const EXACT = new Map();
for (const s of INDEX) for (const k of [s.name, ...s.aliases]) if (k && !EXACT.has(k)) EXACT.set(k, s.c.code);
const LOOSE = new Map();
for (const s of INDEX) for (const k of [s.name, ...s.aliases]) if (k && !LOOSE.has(loose(k))) LOOSE.set(loose(k), s.c.code);

// A country's code from a name as GeoGuessr (or a person) writes it, or null when it isn't certain. Only whole names
// match: "Niger" never turns into Nigeria.
export function matchCountry(name) {
  const f = fold(name);
  if (!f) return null;
  return EXACT.get(f) || LOOSE.get(loose(f)) || null;
}

// The countries matching what's typed, best first: an exact name or alias, then names starting with it, aliases
// starting with it, a word of the name starting with it, the two-letter code, then anywhere in the name or an alias.
export function searchCountries(q, limit = 8) {
  const f = fold(q);
  if (!f) return [];
  const hits = [];
  for (const s of INDEX) {
    let score = 0;
    if (s.name === f || s.aliases.includes(f)) score = 100;
    else if (s.name.startsWith(f)) score = 80;
    else if (s.aliases.some((a) => a.startsWith(f))) score = 70;
    else if (s.name.split(' ').some((w) => w.startsWith(f))) score = 60;
    else if (s.code === f) score = 55;
    else if (f.length >= 3 && (s.name.includes(f) || s.aliases.some((a) => a.includes(f)))) score = 40;
    if (score) hits.push({ score, c: s.c });
  }
  return hits.sort((a, b) => b.score - a.score || a.c.name.localeCompare(b.c.name)).slice(0, limit).map((x) => x.c);
}

// ---------------------------------------------------------------- the pasted result

// GeoGuessr's Copy (Neil, 2026-12-11):
//   1. France: 4,407 pts, 117 miles, 3 min, 38 steps
//   ...
//   5. Iceland: 4,376 pts, 124 miles, 3 min, 21 steps
//   Total: 23,691 pts, 258 miles, 15 min, 88 steps
// -> { rounds: [{ n, name, code (null: not a known country), score (null: unreadable) } x5], found (round lines read),
//      total (the Total line's points or null), total_ok (null when it can't be checked), complete }
// Lines it doesn't know (a title, a link) are skipped; the distance, time and steps aren't kept.
const NUM = '([0-9][0-9.,\\s\\u00a0\\u202f\\u2009]*)';
const ROUND_RE = new RegExp(`^\\s*(?:round\\s*)?([1-9])\\s*[.):-]?\\s+(.+?)\\s*[:–-]\\s*${NUM}\\s*(?:pts?|points?)\\b`, 'i');
const TOTAL_RE = new RegExp(`^\\s*total\\s*:?\\s*${NUM}\\s*(?:pts?|points?)\\b`, 'i');
const digitsOf = (s) => { const d = String(s ?? '').replace(/[^0-9]/g, ''); return d && d.length <= 6 ? Number(d) : null; };

export function parseShare(text) {
  const rounds = Array.from({ length: ROUNDS }, (_, i) => ({ n: i + 1, name: '', code: null, score: null }));
  let total = null;
  let found = 0;
  for (const line of String(text ?? '').slice(0, RAW_MAX).split(/\r?\n/)) {
    const t = TOTAL_RE.exec(line);
    if (t) { if (total == null) total = digitsOf(t[1]); continue; }
    const m = ROUND_RE.exec(line);
    if (!m) continue;
    const n = Number(m[1]);
    if (n > ROUNDS || rounds[n - 1].name) continue;
    const score = digitsOf(m[3]);
    rounds[n - 1] = { n, name: m[2].trim().slice(0, 80), code: matchCountry(m[2]),
      score: score != null && score <= ROUND_MAX ? score : null };
    found += 1;
  }
  const sum = rounds.every((r) => r.score != null) ? rounds.reduce((a, r) => a + r.score, 0) : null;
  return {
    rounds, found, total,
    total_ok: total == null || sum == null ? null : total === sum,
    complete: rounds.every((r) => r.code && r.score != null),
  };
}

// ---------------------------------------------------------------- dates (weekdays only)

const utc = (ymd) => { const [y, m, d] = String(ymd).split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };
const ymdOf = (t) => t.toISOString().slice(0, 10);
export const isYmd = (v) => typeof v === 'string' && /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(v) && ymdOf(utc(v)) === v;
export const plusDays = (ymd, n) => { const t = utc(ymd); t.setUTCDate(t.getUTCDate() + n); return ymdOf(t); };
export const isWeekday = (v) => isYmd(v) && ![0, 6].includes(utc(v).getUTCDay());
// The weekday before / after (a Monday's before is the Friday).
export function prevWeekday(ymd) {
  let d = plusDays(ymd, -1);
  while (!isWeekday(d)) d = plusDays(d, -1);
  return d;
}
export function nextWeekday(ymd) {
  let d = plusDays(ymd, 1);
  while (!isWeekday(d)) d = plusDays(d, 1);
  return d;
}
// The calendar quarter around a day, and the next one: { starts_on, ends_on }.
export function quarterOf(ymd) {
  const [y, m] = String(ymd).split('-').map(Number);
  const q0 = Math.floor((m - 1) / 3) * 3;
  return { starts_on: `${y}-${String(q0 + 1).padStart(2, '0')}-01`, ends_on: ymdOf(new Date(Date.UTC(y, q0 + 3, 0))) };
}
export const nextQuarter = (ymd) => quarterOf(plusDays(quarterOf(ymd).ends_on, 1));

// The season's last playing day, and the day after which nothing more can come in from the offices themselves (the
// weekday after it: a game can be entered the next weekday).
export const lastPlayDay = (c) => (isWeekday(c.ends_on) ? c.ends_on : prevWeekday(c.ends_on));
export const closesOn = (c) => nextWeekday(lastPlayDay(c));
// 'upcoming' | 'running' | 'closing' (over, the last game can still come in today) | 'final'
export function seasonPhase(c, today) {
  if (today < c.starts_on) return 'upcoming';
  if (today <= c.ends_on) return 'running';
  return today <= closesOn(c) ? 'closing' : 'final';
}
// The season's playing days so far (weekdays from the start to today or the end, whichever is first), oldest first.
export function playDays(c, today) {
  const out = [];
  if (!isYmd(c?.starts_on) || !isYmd(c?.ends_on) || !isYmd(today)) return out;
  const last = c.ends_on < today ? c.ends_on : today;
  for (let d = c.starts_on; d <= last; d = plusDays(d, 1)) if (isWeekday(d)) out.push(d);
  return out;
}

// ---------------------------------------------------------------- scores

// A round score as typed ("4,950" works): a whole number 0..5,000, else null.
export function parseRoundScore(raw) {
  const s = typeof raw === 'number' ? String(raw) : String(raw ?? '').replace(/[,\s]/g, '');
  if (!/^[0-9]{1,5}$/.test(s)) return null;
  const n = Number(s);
  return n >= 0 && n <= ROUND_MAX ? n : null;
}
export const fmtPts = (n) => (n == null || !Number.isFinite(Number(n)) ? '–' : Number(n).toLocaleString('en-US'));
// A record as words: "3 5Ks", "5K", "4,950".
export const recordText = (r) => (!r ? '–' : r.fivek > 1 ? `${r.fivek} 5Ks` : r.fivek === 1 ? '5K' : fmtPts(r.best));
// Two games are the same game: the same 5 countries with the same 5 scores (a result pasted twice).
export const sameGame = (a, b) => !!a && !!b && a.countries.every((c, i) => c === b.countries[i])
  && a.scores.every((s, i) => Number(s) === Number(b.scores[i]));

// ---------------------------------------------------------------- who may enter a game

export const isAdmin = (v) => !!v?.is_admin;
export const inOffice = (v, officeId) => (v?.office_ids || []).map(String).includes(String(officeId));

// The days an office's people may enter or change their game: today and the weekday before (so a Monday can still
// enter Friday's), inside the season and never ahead of today.
export function entryDays(c, today) {
  if (!c || !isYmd(today)) return [];
  return [today, prevWeekday(today)].filter((d) => isWeekday(d) && d >= c.starts_on && d <= c.ends_on && d <= today);
}

// Entering (or changing, or removing) an office's game for a day: a weekday of the season up to today, for a playing
// office; that office's people (home or extra office) for today and the weekday before, admins any day.
export function canEnterGame(v, c, officeId, day, today, playingIds) {
  if (!v || !c || c.kind !== 'conquest' || c.archived) return false;
  if (!(playingIds || []).map(String).includes(String(officeId))) return false;
  if (!isWeekday(day) || day < c.starts_on || day > c.ends_on || day > today) return false;
  if (isAdmin(v)) return true;
  return inOffice(v, officeId) && entryDays(c, today).includes(day);
}

// No spoilers: a day's rounds are shown once the day is over, and today's once one of the viewer's playing offices
// has entered its game (or an admin asks to see them).
export const dayIsVisible = (day, today, revealToday) => day < today || (day === today && !!revealToday);

// ---------------------------------------------------------------- the board

// One office's standing in one country: { fivek, best, since (the day it got here), rounds }. a beats b -> negative.
export const compareRecords = (a, b) => (b.fivek - a.fivek) || (b.best - a.best)
  || (a.since < b.since ? -1 : a.since > b.since ? 1 : 0);

// The owners of a country from its records (Map office id -> record): every office level with the best record,
// in the offices' order. [] = nobody has played it.
export function ownersOf(records, order = []) {
  if (!records || !records.size) return [];
  let top = null;
  let out = [];
  for (const [id, r] of records) {
    const c = top ? compareRecords(r, top) : -1;
    if (c < 0) { top = r; out = [id]; } else if (c === 0) out.push(id);
  }
  const pos = (id) => { const i = order.indexOf(id); return i < 0 ? 999 : i; };
  return out.sort((a, b) => pos(a) - pos(b));
}

// What happened to a country on a day, from its owners before and after: 'claim' (nobody had it), 'take' (someone
// lost it), 'share' (someone tied it on the same footing), 'keep' (same owners).
export function changeKind(before, after) {
  if (!after.length) return 'none';
  if (!before.length) return 'claim';
  if (before.some((id) => !after.includes(id))) return 'take';
  if (after.some((id) => !before.includes(id))) return 'share';
  return 'keep';
}

const goodGame = (g) => isYmd(g.date) && Array.isArray(g.countries) && g.countries.length === ROUNDS
  && Array.isArray(g.scores) && g.scores.length === ROUNDS
  && g.scores.every((s) => Number.isInteger(Number(s)) && Number(s) >= 0 && Number(s) <= ROUND_MAX);

// The whole season from the games that are visible: per office its countries, 5Ks and games; per country its owners
// and every office's record; per day the games and what changed hands. Days run oldest first.
//   offices: [{ id, name, color }]   games: [{ date, office_id, countries: [5 codes], scores: [5], ...extra }]
//   final: the season is over (the leaders become the champions)
export function buildConquest({ offices = [], games = [], final = false } = {}) {
  const order = offices.map((o) => String(o.id));
  const known = new Set(order);
  const byDate = new Map();
  for (const g of games) {
    const oid = String(g.office_id);
    if (!known.has(oid) || !goodGame(g)) continue;
    if (!byDate.has(g.date)) byDate.set(g.date, []);
    byDate.get(g.date).push({ ...g, office_id: oid, countries: g.countries.map(String), scores: g.scores.map(Number) });
  }
  const dates = [...byDate.keys()].sort();
  const records = new Map();         // code -> Map(office id -> record)
  const owners = new Map();          // code -> owner ids after the latest day
  const seen = new Map();            // code -> { rounds, last }
  const tally = new Map(order.map((id) => [id, { fivek: 0, rounds: 0, games: 0, total: 0, best_game: null }]));
  const timeline = [];
  for (const date of dates) {
    const dayGames = byDate.get(date).sort((a, b) => order.indexOf(a.office_id) - order.indexOf(b.office_id));
    const touched = [];
    for (const g of dayGames) for (const code of g.countries) if (!touched.includes(code)) touched.push(code);
    const before = new Map(touched.map((code) => [code, owners.get(code) || []]));
    const beforeTop = new Map(touched.map((code) => {
      const ids = owners.get(code) || [];
      const r = ids.length ? records.get(code)?.get(ids[0]) : null;
      return [code, r ? { fivek: r.fivek, best: r.best } : null];
    }));
    for (const code of touched) {
      // A country twice in one daily counts twice; the same round played by several offices counts once.
      const times = Math.max(...dayGames.map((g) => g.countries.filter((x) => x === code).length));
      seen.set(code, { rounds: (seen.get(code)?.rounds || 0) + times, last: date });
    }
    for (const g of dayGames) {
      const t = tally.get(g.office_id);
      const total = g.scores.reduce((a, b) => a + b, 0);
      t.games += 1;
      t.total += total;
      t.best_game = t.best_game == null ? total : Math.max(t.best_game, total);
      g.scores.forEach((s, i) => {
        const code = g.countries[i];
        t.rounds += 1;
        if (s === FIVE_K) t.fivek += 1;
        if (!records.has(code)) records.set(code, new Map());
        const m = records.get(code);
        if (!m.has(g.office_id)) m.set(g.office_id, { fivek: 0, best: -1, since: null, rounds: 0 });
        const r = m.get(g.office_id);
        r.rounds += 1;
        if (s === FIVE_K) { r.fivek += 1; r.best = FIVE_K; r.since = date; } else if (s > r.best) { r.best = s; r.since = date; }
      });
    }
    for (const code of touched) owners.set(code, ownersOf(records.get(code), order));
    const first = dayGames[0].countries;
    timeline.push({
      date,
      same: dayGames.every((g) => g.countries.every((c, i) => c === first[i])),
      games: dayGames.map((g) => {
        const { date: _date, ...rest } = g;   // eslint-disable-line no-unused-vars
        return { ...rest, total: g.scores.reduce((a, b) => a + b, 0), fivek: g.scores.filter((s) => s === FIVE_K).length };
      }),
      events: touched.map((code) => {
        const b = before.get(code);
        const a = owners.get(code) || [];
        const top = a.length ? records.get(code).get(a[0]) : null;
        return { code, kind: changeKind(b, a), before: b, after: a,
          record: top ? { fivek: top.fivek, best: top.best } : null, was: beforeTop.get(code) };
      }),
    });
  }

  const countryList = [...records.keys()].map((code) => {
    const m = records.get(code);
    const own = owners.get(code) || [];
    const top = own.length ? m.get(own[0]) : null;
    return {
      code, name: countryName(code), continent: countryOf(code)?.continent || '',
      owners: own, shared: own.length > 1, record: top ? { fivek: top.fivek, best: top.best, since: top.since } : null,
      rounds: seen.get(code)?.rounds || 0, last: seen.get(code)?.last || null,
      offices: Object.fromEntries([...m].map(([id, r]) => [id, { ...r }])),
    };
  }).sort((a, b) => a.name.localeCompare(b.name));

  const officeRows = offices.map((o) => {
    const id = String(o.id);
    const t = tally.get(id);
    const owned = countryList.filter((c) => c.owners.includes(id));
    const col = colorOf(o.color);
    return {
      id, name: o.name, color: col.key, hex: col.hex, color_name: col.name,
      countries: owned.length, shared: owned.filter((c) => c.shared).length,
      fivek: t.fivek, rounds: t.rounds, games: t.games, total: t.total, best_game: t.best_game,
      average: t.games ? Math.round(t.total / t.games) : null,
    };
  });
  const ranked = [...officeRows].sort((a, b) => b.countries - a.countries || b.fivek - a.fivek || order.indexOf(a.id) - order.indexOf(b.id));
  let rank = 0;
  let prev = null;
  const standings = ranked.map((o) => {
    if (!prev || o.countries !== prev.countries || o.fivek !== prev.fivek) rank += 1;
    prev = o;
    return { id: o.id, rank, countries: o.countries, fivek: o.fivek };
  });
  const anyPlay = officeRows.some((o) => o.games > 0);
  const leaders = anyPlay ? standings.filter((s) => s.rank === 1).map((s) => s.id) : [];
  return {
    offices: officeRows,
    standings,
    leaders,
    champion: final && leaders.length ? { office_ids: leaders, tie: leaders.length > 1 } : null,
    countries: countryList,
    days: timeline.reverse(),
    claimed: countryList.filter((c) => c.owners.length).length,
  };
}

// 'A', 'A and B', 'A, B and C'
export const joinNames = (names) => (names.length < 3 ? names.join(' and ') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);

// A day's change as a sentence: "Asheville takes Brazil from Charlotte", "Charlotte claims Peru", "Asheville ties
// Charlotte: Japan is shared", "Charlotte keeps Spain". names: office id -> name.
export function eventText(e, names) {
  const n = (ids) => joinNames(ids.map((id) => names[id] || 'An office'));
  const place = countryName(e.code);
  if (e.kind === 'claim') return `${n(e.after)} ${e.after.length > 1 ? 'claim' : 'claims'} ${place}${e.after.length > 1 ? ' together' : ''}`;
  if (e.kind === 'take') {
    const lost = e.before.filter((id) => !e.after.includes(id));
    const gained = e.after.filter((id) => !e.before.includes(id));
    if (!gained.length) return `${n(e.after)} ${e.after.length > 1 ? 'take' : 'takes'} ${place} outright`;
    return `${n(gained)} ${gained.length > 1 ? 'take' : 'takes'} ${place} from ${n(lost)}`;
  }
  if (e.kind === 'share') {
    const joined = e.after.filter((id) => !e.before.includes(id));
    return `${n(joined)} ${joined.length > 1 ? 'tie' : 'ties'} ${n(e.before)}: ${place} is shared`;
  }
  if (e.kind === 'keep') return `${n(e.after)} ${e.after.length > 1 ? 'keep' : 'keeps'} ${place}`;
  return '';
}
