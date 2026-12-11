'use client';
import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { api, ConflictError } from '@/app/_ui/api';
import { DraftConflict } from '@/app/_ui/ConflictNotice';
import { NotesEditor } from '@/app/notes-format';
import { IconMedal, IconCheck, IconAlert } from '@/app/icons';
import { AGGREGATIONS, GROUP_RANKS, LIMITS, MAX_RANGE_DAYS, fmtRange, monthRange } from '@/lib/challenges';
import { CELLS, DEFAULT_RULES, DEFAULT_SQUARES, SQUARE_MAX, shuffle } from '@/lib/bingo';
import { DEFAULT_RULES as CHILI_RULES, datesFor, isYmd, MAX_CHILIS } from '@/lib/chili';
import { addDays, daysBetween } from '@/lib/time';
import { DEFAULT_RULES as DUEL_RULES, MAX_PLAYERS, MIN_PLAYERS, duelDays, fridayFinishStart, isWeekday, rrRounds } from '@/lib/duel';
import { DEFAULT_RULES as CONQUEST_RULES, COLORS, MAX_OFFICES, assignColors, colorOf, defaultColorKey, nextQuarter, quarterOf } from '@/lib/conquest';

// New / edit challenge (design §10(a) "Configuration"; organizers). A draft editor (design §7.4): the base is
// frozen when the form opens, Save sends only the changed fields (text ones with their base), and a 409 keeps the
// form open with each conflicting field's other version plus "Overwrite with mine" / "Discard mine and reload".
// Office bingo (2026-10-19, lib/bingo.js): a new challenge picks its kind first. A bingo challenge has no metric; it
// has the playing offices (the GeoGuessr offices by default) and 25 squares, one per line, which Shuffle reorders
// until an office marks its first square.
// World Conquest (2026-12-11, lib/conquest.js): the playing offices again, each with its own color on the globe
// (Charlotte CAGE Green, Asheville CAGE Gray, Chandler black by default); dates default to the next quarter.

const IDEAS = [
  { key: 'steps', label: 'Steps', set: { metric_label: 'Steps', unit: 'steps', aggregation: 'sum', higher_is_better: true } },
  { key: 'miles', label: 'Miles walked or run', set: { metric_label: 'Miles', unit: 'mi', aggregation: 'sum', higher_is_better: true } },
  { key: 'workouts', label: 'Workouts', set: { metric_label: 'Workouts', unit: 'workouts', aggregation: 'count', higher_is_better: true } },
  { key: '5k', label: 'Fastest 5K', set: { metric_label: '5K time (minutes)', unit: 'min', aggregation: 'max', higher_is_better: false } },
];
const TEXT = ['title', 'description', 'metric_label', 'unit'];
const FIELDS = [...TEXT, 'aggregation', 'higher_is_better', 'group_rank', 'starts_on', 'ends_on', 'office_id'];
const LABELS = { title: 'Title', description: 'Description', metric_label: 'What people log', unit: 'Unit' };

const BINGO_FIELDS = ['squares_text', 'office_ids'];
const CHILI_FIELDS = ['chilis_key'];
const DUEL_FIELDS = ['player_ids'];
const CONQUEST_FIELDS = ['office_ids', 'colors_key'];
const colorsKey = (m) => JSON.stringify(Object.keys(m || {}).sort().map((k) => [k, m[k]]));
// A chili row's identity for change detection (what is saved: the week, the cook).
const chiliKey = (rows) => JSON.stringify((rows || []).map((r) => [r.id || '', r.week_of || '', r.cook_user_id || '', r.cook_user_id ? '' : (r.cook_name || '').trim()]));
let rowSeq = 0;
const newRow = (x = {}) => ({ key: `r${++rowSeq}`, id: '', week_of: '', cook_user_id: '', cook_name: '', other: false, ...x });
const squareLines = (text) => String(text || '').split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
const idsKey = (ids) => [...ids].map(String).sort().join(',');

const fromChallenge = (c, offices, schedule = [], players = []) => ({
  title: c.title || '', description: c.description || '', metric_label: c.metric_label || 'Points', unit: c.unit || '',
  aggregation: c.aggregation || 'sum', higher_is_better: c.higher_is_better !== false, group_rank: c.group_rank || 'avg',
  starts_on: c.starts_on, ends_on: c.ends_on, office_id: c.office_id ? String(c.office_id) : '',
  kind: ['bingo', 'chili', 'duel', 'conquest'].includes(c.kind) ? c.kind : 'stats',
  player_ids: idsKey(players),
  squares_text: (c.squares || []).join('\n'),
  office_ids: idsKey(offices.filter((o) => o.playing).map((o) => o.id)),
  colors: Object.fromEntries(offices.filter((o) => o.playing && o.color).map((o) => [o.id, o.color])),
  colors_key: colorsKey(Object.fromEntries(offices.filter((o) => o.playing && o.color).map((o) => [o.id, o.color]))),
  chilis: schedule.map((x) => newRow({ id: x.id, week_of: x.week_of, cook_user_id: x.cook_user_id, cook_name: x.cook_name, other: !x.cook_user_id, count: x.count })),
  chilis_key: chiliKey(schedule),
});

export default function ChallengeForm({ mode, challenge = null, defaults = null, offices = [], today, cooks = [], schedule = [], players = [], homeOfficeId = '' }) {
  const router = useRouter();
  const start = challenge ? fromChallenge(challenge, offices, schedule, players) : {
    title: '', description: '', metric_label: 'Miles', unit: 'mi', aggregation: 'sum', higher_is_better: true, group_rank: 'avg',
    starts_on: defaults?.starts_on, ends_on: defaults?.ends_on, office_id: '',
    kind: 'stats', squares_text: '', office_ids: '', chilis: [], chilis_key: '[]', player_ids: '', colors: {}, colors_key: '[]',
  };
  const [base, setBase] = useState(start);          // frozen when the form opened (edit)
  const [f, setF] = useState(start);
  const [editorKey, setEditorKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [bad, setBad] = useState({});
  const [conflict, setConflict] = useState(null);
  // Changing a field clears its error (either date clears both date errors).
  const setMany = (patch) => {
    setF((x) => ({ ...x, ...patch }));
    const keys = Object.keys(patch).flatMap((k) => (k === 'starts_on' || k === 'ends_on' ? ['starts_on', 'ends_on'] : [k]));
    setBad((b) => (keys.some((k) => b[k]) ? { ...b, ...Object.fromEntries(keys.map((k) => [k, undefined])) } : b));
  };
  const set = (k, v) => setMany({ [k]: v });
  const isEdit = mode === 'edit';
  const bingo = f.kind === 'bingo';
  const chili = f.kind === 'chili';
  const duel = f.kind === 'duel';
  const conquest = f.kind === 'conquest';
  const stats = !bingo && !chili && !duel && !conquest;
  const changed = [...FIELDS, ...(bingo ? BINGO_FIELDS : []), ...(chili ? CHILI_FIELDS : []), ...(duel ? DUEL_FIELDS : []),
    ...(conquest ? CONQUEST_FIELDS : [])].filter((k) => f[k] !== base[k]);
  // A 1v1's players, draw and start are set once it starts (the server refuses too).
  const duelLocked = duel && isEdit && !!today && today >= base.starts_on;
  const picked = new Set(f.player_ids ? f.player_ids.split(',') : []);
  const togglePlayer = (id) => {
    const next = new Set(picked);
    if (next.has(id)) next.delete(id); else next.add(id);
    setMany({ player_ids: idsKey(next), ...duelSpan(f.starts_on, next.size) });
  };
  // The end follows the start and the player count (the round robin, then 3 tournament days).
  const duelSpan = (start, n) => (isWeekday(start) && n >= MIN_PLAYERS ? { starts_on: start, ends_on: duelDays(start, n).ends_on } : { starts_on: start });
  const setDuelStart = (d) => setMany(duelSpan(d, picked.size));
  // The chili schedule: every change re-derives the dates (first chili's Monday to the last chili's Friday).
  const setChiliRows = (rows) => {
    const span = datesFor(rows.map((r) => r.week_of).filter(isYmd));
    setMany({ chilis: rows, chilis_key: chiliKey(rows), ...(span || {}) });
    setBad((b) => (b.chilis ? { ...b, chilis: undefined } : b));
  };
  const editRow = (key, patch) => setChiliRows(f.chilis.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const squares = squareLines(f.squares_text);
  const marked = offices.some((o) => o.marked);          // an office has marked a square: the order is set
  const playing = new Set(f.office_ids ? f.office_ids.split(',') : []);
  const nameOf = (id) => offices.find((o) => o.id === id)?.name || '';
  // World Conquest: every playing office keeps a color of its own (a new one gets its default or the first free one).
  const recolor = (ids, prefer) => assignColors([...ids].sort().map((id) => ({ id, name: nameOf(id) })), prefer);
  const toggleOffice = (id) => {
    const next = new Set(playing);
    if (next.has(id)) next.delete(id); else next.add(id);
    if (conquest) {
      const colors = recolor(next, f.colors);
      setMany({ office_ids: idsKey(next), colors, colors_key: colorsKey(colors) });
      return;
    }
    set('office_ids', idsKey(next));
  };
  // Picking a color another office has swaps the two.
  const setColor = (id, key) => {
    const next = { ...f.colors };
    const other = Object.keys(next).find((k) => k !== id && next[k] === key);
    if (other) next[other] = next[id];
    next[id] = key;
    setMany({ colors: next, colors_key: colorsKey(next) });
  };
  // Switching a new challenge to bingo fills in the GeoGuessr card, the GeoGuessr offices, the rules and today
  // through the end of the month; switching back leaves what was typed.
  const pickKind = (kind) => {
    if (kind === f.kind) return;
    if (kind === 'duel') {
      const first = fridayFinishStart(Math.max(picked.size, 7), today);
      const patch = { kind, ...duelSpan(first, Math.max(picked.size, 7)) };
      if (!f.title.trim()) patch.title = `${new Date(`${duelDays(first, 7).ends_on}T12:00:00Z`).toLocaleString('en-US', { month: 'long', timeZone: 'UTC' })} GeoGuessr 1v1`;
      if (!f.description.trim()) { patch.description = DUEL_RULES; setEditorKey((n) => n + 1); }
      setMany(patch);
      return;
    }
    if (kind === 'conquest') {
      const patch = { kind };
      if (!f.title.trim()) patch.title = 'World Conquest';
      if (!f.description.trim()) { patch.description = CONQUEST_RULES; setEditorKey((n) => n + 1); }
      const ids = f.office_ids ? playing
        : new Set(offices.filter((o) => !o.archived && (o.geo_on || defaultColorKey(o.name))).map((o) => o.id));
      const colors = recolor(ids, f.colors);
      Object.assign(patch, { office_ids: idsKey(ids), colors, colors_key: colorsKey(colors) });
      if (f.starts_on === defaults?.starts_on && f.ends_on === defaults?.ends_on && today) Object.assign(patch, nextQuarter(today));
      setMany(patch);
      return;
    }
    if (kind === 'chili') {
      const patch = { kind };
      if (!f.title.trim()) patch.title = 'Chili Cook-Off';
      if (!f.description.trim()) { patch.description = CHILI_RULES; setEditorKey((n) => n + 1); }
      if (!f.office_id && homeOfficeId) patch.office_id = String(homeOfficeId);
      setMany(patch);
      if (!f.chilis.length) setChiliRows([newRow()]);
      return;
    }
    if (kind === 'bingo') {
      const patch = { kind };
      if (!f.squares_text.trim()) patch.squares_text = shuffle(DEFAULT_SQUARES).join('\n');
      if (!f.office_ids) patch.office_ids = idsKey(offices.filter((o) => o.geo_on && !o.archived).map((o) => o.id));
      if (!f.description.trim()) { patch.description = DEFAULT_RULES; setEditorKey((n) => n + 1); }
      if (!f.title.trim()) patch.title = `${new Date(`${today}T12:00:00Z`).toLocaleString('en-US', { month: 'long', timeZone: 'UTC' })} CAGEO`;
      if (f.starts_on === defaults?.starts_on && f.ends_on === defaults?.ends_on && today) {
        patch.starts_on = today;
        patch.ends_on = monthRange(today).ends_on;
      }
      setMany(patch);
    } else {
      set('kind', kind);
    }
  };

  const thisMonth = monthRange(today);
  const nextMonth = monthRange(addDays(thisMonth.ends_on, 1));

  const validate = () => {
    const b = {};
    if (!f.title.trim()) b.title = 'Give the challenge a title.';
    if (!f.starts_on) b.starts_on = 'Pick the start date.';
    if (!f.ends_on) b.ends_on = 'Pick the end date.';
    if (f.starts_on && f.ends_on && f.ends_on < f.starts_on) b.ends_on = 'The end date can’t be before the start date.';
    else if (f.starts_on && f.ends_on && daysBetween(f.starts_on, f.ends_on) + 1 > MAX_RANGE_DAYS) b.ends_on = 'A challenge can run for a year at most.';
    if (duel) {
      if (!isWeekday(f.starts_on)) b.starts_on = 'Pick the weekday the round robin starts.';
      if (picked.size < MIN_PLAYERS || picked.size > MAX_PLAYERS) b.player_ids = `Pick ${MIN_PLAYERS} to ${MAX_PLAYERS} players (${picked.size} picked).`;
    }
    if (chili) {
      if (!f.chilis.length) b.chilis = 'Add at least one chili week.';
      else if (f.chilis.some((r) => !isYmd(r.week_of))) b.chilis = 'Pick the week for every chili.';
      else if (f.chilis.some((r) => !r.cook_user_id && !(r.cook_name || '').trim())) b.chilis = 'Pick or type the cook for every chili.';
    }
    if (conquest) {
      if (!playing.size) b.office_ids = 'Pick the offices that play.';
      else if (playing.size > MAX_OFFICES) b.office_ids = `Pick ${MAX_OFFICES} offices at most.`;
    }
    if (bingo) {
      if (squares.length !== CELLS) b.squares_text = `The card needs exactly ${CELLS} squares, one per line (it has ${squares.length}).`;
      else if (squares.some((q) => q.length > SQUARE_MAX)) b.squares_text = `Keep each square to ${SQUARE_MAX} characters.`;
      if (!playing.size) b.office_ids = 'Pick at least one office to play.';
    }
    setBad(b);
    return !Object.keys(b).length;
  };

  const send = async (baseOverride = null) => {
    if (busy || !validate()) return;
    setBusy(true);
    setErr('');
    try {
      if (!isEdit) {
        const { squares_text, office_ids, ...rest } = f;   // eslint-disable-line no-unused-vars
        const chiliBody = () => f.chilis.map((r) => ({ week_of: r.week_of, cook_user_id: r.cook_user_id || null, cook_name: r.cook_user_id ? '' : r.cook_name }));
        const body = bingo
          ? { kind: 'bingo', title: f.title, description: f.description, starts_on: f.starts_on, ends_on: f.ends_on, squares, office_ids: [...playing] }
          : duel
            ? { kind: 'duel', title: f.title, description: f.description, starts_on: f.starts_on, player_ids: [...picked] }
          : conquest
            ? { kind: 'conquest', title: f.title, description: f.description, starts_on: f.starts_on, ends_on: f.ends_on,
              office_ids: [...playing], office_colors: f.colors }
          : chili
            ? { kind: 'chili', title: f.title, description: f.description, starts_on: f.starts_on, ends_on: f.ends_on, office_id: f.office_id || null, chilis: chiliBody() }
            : { ...rest, kind: 'stats', office_id: f.office_id || null };
        const r = await api('/api/culture/challenges', { method: 'POST', body });
        router.push(`/culture/challenges/${r.id}`);
        router.refresh();
        return;
      }
      if (!changed.length) { router.push(`/culture/challenges/${challenge.id}`); return; }
      const body = {};
      const bases = {};
      for (const k of changed) {
        if (k === 'squares_text') { body.squares = squares; continue; }
        if (k === 'office_ids') { body.office_ids = [...playing]; if (conquest) body.office_colors = f.colors; continue; }
        if (k === 'colors_key') { body.office_colors = f.colors; continue; }
        if (k === 'player_ids') { body.player_ids = [...picked]; continue; }
        if (duel && (k === 'ends_on' || k === 'office_id')) continue;   // follows the start / not used
        if (conquest && k === 'office_id') continue;                     // not used: the playing offices are
        if (k === 'chilis_key') { body.chilis = f.chilis.map((r) => ({ id: r.id || null, week_of: r.week_of, cook_user_id: r.cook_user_id || null, cook_name: r.cook_user_id ? '' : r.cook_name })); continue; }
        body[k] = k === 'office_id' ? (f.office_id || null) : f[k];
        if (TEXT.includes(k)) bases[k] = baseOverride && k in baseOverride ? baseOverride[k] : base[k];
      }
      if (Object.keys(bases).length) body.base = bases;
      await api(`/api/culture/challenges/${challenge.id}`, { method: 'PATCH', body });
      setConflict(null);
      router.push(`/culture/challenges/${challenge.id}`);
      router.refresh();
    } catch (e) {
      if (e instanceof ConflictError) setConflict(e.json);
      else setErr(e.message || 'That didn’t save.');
      setBusy(false);
    }
  };

  const overwrite = () => {
    const cur = conflict?.current || {};
    const over = {};
    for (const k of TEXT) if (k in cur) over[k] = cur[k] ?? '';
    send(over);
  };
  const discard = () => {
    const cur = conflict?.current || {};
    const next = { ...f };
    for (const k of TEXT) if (k in cur) next[k] = cur[k] ?? '';
    setBase((b) => ({ ...b, ...Object.fromEntries(TEXT.filter((k) => k in cur).map((k) => [k, cur[k] ?? ''])) }));
    setF(next);
    setEditorKey((n) => n + 1);
    setConflict(null);
    router.refresh();
  };

  const range = f.starts_on && f.ends_on && f.ends_on >= f.starts_on ? fmtRange(f.starts_on, f.ends_on) : '';
  const datesMoved = isEdit && (f.starts_on !== base.starts_on || f.ends_on !== base.ends_on);
  return (
    <div className="ch-page ch-form-page">
      <div className="proj-head">
        <h1 className="wi-h"><IconMedal size={24} /> {isEdit ? (bingo ? 'Edit CAGEO' : chili ? 'Edit chili cook-off' : duel ? 'Edit GeoGuessr 1v1' : conquest ? 'Edit World Conquest' : 'Edit challenge') : 'New challenge'}</h1>
      </div>
      <form className="ch-form ch-panel" onSubmit={(e) => { e.preventDefault(); send(); }} noValidate>
        {!isEdit && (
          <fieldset className="ch-fieldset">
            <legend className="ch-label">Kind of challenge</legend>
            <div className="ch-seg" role="radiogroup">
              <label className={`ch-seg-opt${stats ? ' on' : ''}`}>
                <input type="radio" name="kind" value="stats" checked={stats} onChange={() => pickKind('stats')} /> Stats leaderboard
              </label>
              <label className={`ch-seg-opt${bingo ? ' on' : ''}`}>
                <input type="radio" name="kind" value="bingo" checked={bingo} onChange={() => pickKind('bingo')} /> CAGEO (office bingo)
              </label>
              <label className={`ch-seg-opt${chili ? ' on' : ''}`}>
                <input type="radio" name="kind" value="chili" checked={chili} onChange={() => pickKind('chili')} /> Chili cook-off
              </label>
              <label className={`ch-seg-opt${duel ? ' on' : ''}`}>
                <input type="radio" name="kind" value="duel" checked={duel} onChange={() => pickKind('duel')} /> GeoGuessr 1v1
              </label>
              <label className={`ch-seg-opt${conquest ? ' on' : ''}`}>
                <input type="radio" name="kind" value="conquest" checked={conquest} onChange={() => pickKind('conquest')} /> World Conquest
              </label>
            </div>
            {conquest && <span className="ch-hint">Office GeoGuessr all season: each office pastes its daily result, and every country goes to the office with the best record there (most 5Ks, then the best score). Most countries at the end wins. The globe shows who owns what.</span>}
            {duel && <span className="ch-hint">Individual GeoGuessr: a random round robin Monday to Friday (one matchup a day, higher daily score wins), then a seeded tournament the next Monday to Wednesday with games for every place. Winners: the tournament champion and the highest average score.</span>}
            {chili && <span className="ch-hint">One chili a week, rated 1 to 10 by everyone, blind and secret. The best average wins, revealed after the last chili.</span>}
            {bingo && <span className="ch-hint">Offices share one 5×5 card and mark one square a day for what their GeoGuessr round earned (honor system). Prizes: first CAGEO (five in a row) and four corners.</span>}
          </fieldset>
        )}
        {!isEdit && stats && (
          <div className="ch-ideas">
            <span className="ch-label">Start from an idea</span>
            <div className="ch-ideas-row">
              {IDEAS.map((i) => (
                <button key={i.key} type="button" className="ch-idea" onClick={() => setMany(i.set)}>{i.label}</button>
              ))}
            </div>
          </div>
        )}
        <label className="ch-field">
          <span className="ch-label">Title</span>
          <input className={`field ch-input${bad.title ? ' ch-bad' : ''}`} maxLength={LIMITS.title} value={f.title}
            onChange={(e) => set('title', e.target.value)} placeholder={bingo ? 'October CAGEO' : chili ? 'Chili Cook-Off' : duel ? 'December GeoGuessr 1v1' : conquest ? 'World Conquest' : 'October Step Challenge'} />
          {bad.title && <span className="ch-field-err">{bad.title}</span>}
        </label>
        <div className="ch-field">
          <span className="ch-label">Description <span className="ch-opt">(rules, prizes, links)</span></span>
          <NotesEditor key={editorKey} value={f.description} onChange={(v) => set('description', v)}
            placeholder="How it works, what counts, what the winners get…" />
        </div>
        {stats && (<>
        <div className="ch-form-row">
          <label className="ch-field">
            <span className="ch-label">What people log</span>
            <input className="field ch-input" maxLength={LIMITS.metric_label} value={f.metric_label}
              onChange={(e) => set('metric_label', e.target.value)} placeholder="Miles" />
          </label>
          <label className="ch-field ch-field-unit">
            <span className="ch-label">Unit <span className="ch-opt">(optional)</span></span>
            <input className="field ch-input" maxLength={LIMITS.unit} value={f.unit} onChange={(e) => set('unit', e.target.value)} placeholder="mi" />
          </label>
        </div>
        <fieldset className="ch-fieldset">
          <legend className="ch-label">How a person’s score adds up</legend>
          <div className="ch-seg" role="radiogroup">
            {Object.entries(AGGREGATIONS).map(([k, a]) => (
              <label key={k} className={`ch-seg-opt${f.aggregation === k ? ' on' : ''}`}>
                <input type="radio" name="aggregation" value={k} checked={f.aggregation === k} onChange={() => set('aggregation', k)} />
                {a.label}
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset className="ch-fieldset">
          <legend className="ch-label">Who wins</legend>
          <div className="ch-seg" role="radiogroup">
            <label className={`ch-seg-opt${f.higher_is_better ? ' on' : ''}`}>
              <input type="radio" name="hib" checked={f.higher_is_better} onChange={() => set('higher_is_better', true)} /> Highest score
            </label>
            <label className={`ch-seg-opt${!f.higher_is_better ? ' on' : ''}`}>
              <input type="radio" name="hib" checked={!f.higher_is_better} onChange={() => set('higher_is_better', false)} /> Lowest score (times)
            </label>
          </div>
        </fieldset>
        </>)}
        {chili && (
          <div className="ch-field cz-sched">
            <span className="ch-label">The chilis <span className="ch-opt">(one row per week; any day of that week works, it’s shown as “week of”)</span></span>
            {f.chilis.map((r, i) => (
              <div key={r.key} className="cz-sched-row">
                <span className="cz-sched-n">#{i + 1}</span>
                <input type="date" aria-label={`Chili ${i + 1} week`} className="field ch-input" value={r.week_of || ''} onChange={(e) => editRow(r.key, { week_of: e.target.value })} />
                <select aria-label={`Chili ${i + 1} cook`} className="field ch-input" value={r.other ? '__other' : r.cook_user_id}
                  onChange={(e) => (e.target.value === '__other' ? editRow(r.key, { other: true, cook_user_id: '' }) : editRow(r.key, { other: false, cook_user_id: e.target.value, cook_name: '' }))}>
                  <option value="">Who’s cooking?</option>
                  {cooks.map((u) => <option key={u.id} value={u.id}>{u.name}{u.office ? ` (${u.office})` : ''}</option>)}
                  <option value="__other">Someone else (type a name)</option>
                </select>
                {r.other && <input className="field ch-input" aria-label={`Chili ${i + 1} cook name`} placeholder="Cook’s name" maxLength={80} value={r.cook_name} onChange={(e) => editRow(r.key, { cook_name: e.target.value })} />}
                <button type="button" className="btn btn-plain btn-sm" disabled={r.count > 0} title={r.count > 0 ? 'People already rated this chili, so it stays.' : undefined}
                  onClick={() => setChiliRows(f.chilis.filter((x) => x.key !== r.key))}>Remove</button>
              </div>
            ))}
            <div className="ch-ideas-row">
              <button type="button" className="ch-idea" disabled={f.chilis.length >= MAX_CHILIS} onClick={() => setChiliRows([...f.chilis, newRow()])}>+ Add a chili week</button>
              {range && <span className="ch-hint">Runs {range}; the results reveal the day after.</span>}
            </div>
            {bad.chilis && <span className="ch-field-err">{bad.chilis}</span>}
          </div>
        )}
        {duel && (
          <>
            <div className="ch-field">
              <span className="ch-label">Round robin starts <span className="ch-opt">(a weekday; weekends are skipped)</span></span>
              <div className="ch-ideas-row">
                <input type="date" className={`field ch-input${bad.starts_on ? ' ch-bad' : ''}`} value={f.starts_on || ''} disabled={duelLocked}
                  onChange={(e) => setDuelStart(e.target.value)} aria-label="Round robin start (a weekday)" />
                {!duelLocked && picked.size >= MIN_PLAYERS && (
                  <button type="button" className="ch-idea" onClick={() => setDuelStart(fridayFinishStart(picked.size, today))}>End the round robin on a Friday</button>
                )}
              </div>
              {isWeekday(f.starts_on) && picked.size >= MIN_PLAYERS && (() => {
                const d = duelDays(f.starts_on, picked.size);
                return <span className="ch-hint">{picked.size} players: everyone plays everyone once, so the round robin takes {rrRounds(picked.size)} weekdays ({fmtRange(d.rr[0], d.rr[d.rr.length - 1])}){picked.size % 2 ? ', each player sits out one day' : ''} · tournament {fmtRange(d.tourney[0], d.tourney[2])}{picked.size === 9 ? ' (top 8 make the championship bracket; 9th starts in the loser bracket)' : ''}</span>;
              })()}
              {bad.starts_on && <span className="ch-field-err">{bad.starts_on}</span>}
            </div>
            <fieldset className="ch-fieldset">
              <legend className="ch-label">Players <span className="ch-opt">({picked.size} picked; {MIN_PLAYERS} to {MAX_PLAYERS}; each enters their own daily score)</span></legend>
              <div className="ch-seg du-form-players">
                {cooks.map((u) => {
                  const on = picked.has(u.id);
                  return (
                    <label key={u.id} className={`ch-seg-opt${on ? ' on' : ''}`}>
                      <input type="checkbox" checked={on} disabled={duelLocked} onChange={() => togglePlayer(u.id)} />
                      {u.name}{u.office ? <span className="ch-opt"> {u.office}</span> : null}
                    </label>
                  );
                })}
              </div>
              {bad.player_ids && <span className="ch-field-err">{bad.player_ids}</span>}
              {duelLocked
                ? <span className="ch-hint">The 1v1 has started, so the players, the matchups and the dates are set.</span>
                : <span className="ch-hint">The round robin matchups are drawn at random when you save (and again whenever the players change, until it starts).</span>}
            </fieldset>
          </>
        )}
        {!chili && !duel && (
        <div className="ch-field">
          <span className="ch-label">Dates</span>
          <div className="ch-form-row ch-dates">
            <label className="ch-field">
              <span className="ch-sub">Starts</span>
              <input type="date" className={`field ch-input${bad.starts_on ? ' ch-bad' : ''}`} value={f.starts_on || ''} onChange={(e) => set('starts_on', e.target.value)} />
            </label>
            <label className="ch-field">
              <span className="ch-sub">Ends</span>
              <input type="date" className={`field ch-input${bad.ends_on ? ' ch-bad' : ''}`} value={f.ends_on || ''} onChange={(e) => set('ends_on', e.target.value)} />
            </label>
          </div>
          <div className="ch-ideas-row">
            {conquest ? (<>
              <button type="button" className="ch-idea" onClick={() => setMany(quarterOf(today))}>This quarter</button>
              <button type="button" className="ch-idea" onClick={() => setMany(nextQuarter(today))}>Next quarter</button>
            </>) : (<>
              <button type="button" className="ch-idea" onClick={() => setMany(thisMonth)}>This month</button>
              <button type="button" className="ch-idea" onClick={() => setMany(nextMonth)}>Next month</button>
            </>)}
            {range && <span className="ch-hint">{range}</span>}
          </div>
          {(bad.starts_on || bad.ends_on) && <span className="ch-field-err">{bad.starts_on || bad.ends_on}</span>}
          {datesMoved && stats && <span className="ch-hint ch-warn"><IconAlert size={13} /> Entries outside the new dates stop counting (they’re kept, and count again if the dates move back).</span>}
          {datesMoved && conquest && <span className="ch-hint ch-warn"><IconAlert size={13} /> Games outside the new dates stop counting (they’re kept, and count again if the dates move back).</span>}
        </div>
        )}
        {bingo && (
          <>
            <fieldset className="ch-fieldset">
              <legend className="ch-label">Offices playing</legend>
              <div className="ch-seg bg-form-offices">
                {offices.map((o) => {
                  const on = playing.has(o.id);
                  const locked = on && o.marked;
                  return (
                    <label key={o.id} className={`ch-seg-opt${on ? ' on' : ''}`} title={locked ? `${o.name} has marked squares, so it stays in the game.` : undefined}>
                      <input type="checkbox" checked={on} disabled={locked} onChange={() => toggleOffice(o.id)} />
                      {o.name}{o.geo_on ? <span className="ch-opt"> GeoGuessr</span> : null}{o.archived ? ' (archived)' : ''}
                    </label>
                  );
                })}
              </div>
              {bad.office_ids && <span className="ch-field-err">{bad.office_ids}</span>}
            </fieldset>
            <div className="ch-field">
              <span className="ch-label">The squares <span className="ch-opt">(one per line, {CELLS} in all; the card reads left to right, top to bottom)</span></span>
              <textarea className={`field ch-input bg-form-squares${bad.squares_text ? ' ch-bad' : ''}`} rows={CELLS} value={f.squares_text}
                onChange={(e) => set('squares_text', e.target.value)} spellCheck />
              <div className="ch-ideas-row">
                <button type="button" className="ch-idea" disabled={marked} onClick={() => set('squares_text', shuffle(squares).join('\n'))}
                  title={marked ? 'An office has marked squares, so the order stays.' : undefined}>Shuffle</button>
                {!isEdit && <button type="button" className="ch-idea" onClick={() => set('squares_text', shuffle(DEFAULT_SQUARES).join('\n'))}>Use the GeoGuessr squares</button>}
                <span className={`ch-hint${squares.length === CELLS ? '' : ' ch-warn'}`}>{squares.length} of {CELLS} squares</span>
              </div>
              {bad.squares_text && <span className="ch-field-err">{bad.squares_text}</span>}
              {marked && <span className="ch-hint ch-warn"><IconAlert size={13} /> Offices have marked squares. A mark stays with its spot on the card, so fix wording here but don’t reorder the lines.</span>}
              {squares.length === CELLS && (
                <div className="bg-form-preview" aria-label="Card preview">
                  {squares.map((q, i) => <span key={i} className="bg-form-cell">{q}</span>)}
                </div>
              )}
            </div>
          </>
        )}
        {conquest && (
          <fieldset className="ch-fieldset">
            <legend className="ch-label">Offices playing <span className="ch-opt">(each one’s color on the globe)</span></legend>
            <div className="cq-form-offices">
              {offices.map((o) => {
                const on = playing.has(o.id);
                const locked = on && o.marked;
                const col = colorOf(f.colors[o.id]);
                return (
                  <div key={o.id} className={`cq-form-office${on ? ' on' : ''}`}>
                    <label className="cq-form-check" title={locked ? `${o.name} has played, so it stays in the game.` : undefined}>
                      <input type="checkbox" checked={on} disabled={locked} onChange={() => toggleOffice(o.id)} />
                      {o.name}{o.geo_on ? <span className="ch-opt"> GeoGuessr</span> : null}{o.archived ? ' (archived)' : ''}
                    </label>
                    {on && (
                      <span className="cq-form-color">
                        <span className="cq-swatch" style={{ background: col.hex }} aria-hidden="true" />
                        <select className="field" aria-label={`${o.name} color`} value={f.colors[o.id] || ''} onChange={(e) => setColor(o.id, e.target.value)}>
                          {COLORS.map((x) => <option key={x.key} value={x.key}>{x.name}</option>)}
                        </select>
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
            {bad.office_ids && <span className="ch-field-err">{bad.office_ids}</span>}
          </fieldset>
        )}
        {!bingo && !duel && !conquest && (
        <div className="ch-form-row">
          <label className="ch-field">
            <span className="ch-label">{chili ? 'Who rates' : 'Who takes part'}</span>
            <select className="field ch-input" value={f.office_id} onChange={(e) => set('office_id', e.target.value)}>
              <option value="">The whole company</option>
              {offices.map((o) => <option key={o.id} value={o.id}>{o.name} office only{o.archived ? ' (archived)' : ''}</option>)}
            </select>
          </label>
          {stats && <label className="ch-field">
            <span className="ch-label">Office and department boards rank by</span>
            <select className="field ch-input" value={f.group_rank} onChange={(e) => set('group_rank', e.target.value)}>
              {Object.entries(GROUP_RANKS).map(([k, g]) => <option key={k} value={k}>{g.label} ({g.hint.toLowerCase()})</option>)}
            </select>
          </label>}
        </div>
        )}
        <DraftConflict conflict={conflict} labels={LABELS} onOverwrite={overwrite} onDiscard={discard} />
        {err && <p className="ch-error" role="alert">{err}</p>}
        <div className="ch-form-actions">
          <Link href={isEdit ? `/culture/challenges/${challenge.id}` : '/culture/challenges'} prefetch={false} className="btn btn-plain">Cancel</Link>
          <button type="submit" className="btn btn-lime wi" disabled={busy || (isEdit && !changed.length)}>
            <IconCheck size={15} /> {busy ? 'Saving…' : isEdit ? 'Save changes' : bingo ? 'Create CAGEO' : chili ? 'Create cook-off' : duel ? 'Create 1v1' : conquest ? 'Create World Conquest' : 'Create challenge'}
          </button>
        </div>
      </form>
    </div>
  );
}
