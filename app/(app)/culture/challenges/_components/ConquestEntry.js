'use client';
import { useEffect, useId, useMemo, useState } from 'react';
import { api } from '@/app/_ui/api';
import { IconCheck, IconPencil, IconTrash } from '@/app/icons';
import { fmtDay } from '@/lib/challenges';
import {
  FIVE_K, ROUNDS, countryName, fmtPts, parseRoundScore, parseShare, playDays, searchCountries,
} from '@/lib/conquest';

// World Conquest: entering an office's game (Neil, 2026-12-11). The office hits Copy on GeoGuessr's results screen
// and pastes it here; the 5 rounds (country and points) are read from it (lib/conquest.js parseShare) and shown
// before saving. A name the list doesn't know gets a country picker; "Type it in" is there for when there's nothing
// to paste. Office people pick their office and today or the weekday before; admins any playing office, any day.

const short = (ymd) => fmtDay(ymd, { weekday: true });
const EXAMPLE = '1. France: 4,407 pts, 117 miles, 3 min, 38 steps\n2. Ireland: 4,998 pts, 500 yd, 3 min, 16 steps\n…\nTotal: 23,691 pts, 258 miles, 15 min, 88 steps';

// A country search box (a combobox): type a few letters, pick from the list (arrows + Enter work).
export function CountryPicker({ value, onChange, label, placeholder = 'Type a country', className = '' }) {
  const id = useId();
  const [q, setQ] = useState(value ? countryName(value) : '');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  useEffect(() => { if (value) setQ(countryName(value)); }, [value]);
  const hits = useMemo(() => (open ? searchCountries(q, 8) : []), [open, q]);
  const choose = (c) => {
    setQ(c.name);
    setOpen(false);
    onChange(c.code);
  };
  const onKeyDown = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); setActive((i) => Math.min(i + 1, Math.max(0, hits.length - 1))); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((i) => Math.max(0, i - 1)); }
    else if (e.key === 'Enter' && open && hits[active]) { e.preventDefault(); choose(hits[active]); }
    else if (e.key === 'Escape') setOpen(false);
  };
  const listId = `${id}-list`;
  return (
    <span className={`cq-picker ${className}`}>
      <input className="field cq-picker-input" role="combobox" aria-label={label} aria-expanded={open && hits.length > 0}
        aria-controls={listId} aria-autocomplete="list" autoComplete="off" spellCheck={false} placeholder={placeholder}
        aria-activedescendant={open && hits[active] ? `${id}-${hits[active].code}` : undefined}
        value={q} onChange={(e) => { setQ(e.target.value); setOpen(true); setActive(0); if (value) onChange(null); }}
        onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 150)} onKeyDown={onKeyDown} />
      {open && hits.length > 0 && (
        <ul id={listId} role="listbox" className="cq-picker-list">
          {hits.map((c, i) => (
            <li key={c.code} id={`${id}-${c.code}`} role="option" aria-selected={i === active}
              className={i === active ? 'on' : ''} onMouseDown={(e) => { e.preventDefault(); choose(c); }}>
              {c.name}<span className="cq-picker-sub">{c.continent}</span>
            </li>
          ))}
        </ul>
      )}
    </span>
  );
}

const blankRows = () => Array.from({ length: ROUNDS }, () => ({ code: null, score: '' }));

// The game an office has for a day, if the viewer can see it (board.days), else null.
export const gameOf = (board, officeId, day) => board.days.find((d) => d.date === day)?.games.find((g) => g.office_id === officeId) || null;

export default function ConquestEntry({ c, board, can, peek, onResult, ask }) {
  const today = board.today;
  const names = useMemo(() => Object.fromEntries(board.offices.map((o) => [o.id, o.name])), [board.offices]);
  const hexOf = useMemo(() => Object.fromEntries(board.offices.map((o) => [o.id, o.hex])), [board.offices]);
  const admin = !!can.admin;
  // The offices and days this viewer can enter: their own (today, the weekday before), or for admins every playing
  // office and every playing day so far.
  const allDays = useMemo(() => (admin ? playDays(c, today).reverse() : []), [admin, c, today]);
  const officeChoices = admin ? board.playing : [...new Set(can.enter.map((x) => x.office_id))];
  const daysFor = (oid) => (admin ? allDays : can.enter.filter((x) => x.office_id === oid).map((x) => x.day));
  const entered = (oid, day) => (day === today ? board.entered_today.includes(oid) : !!gameOf(board, oid, day));
  // Start on the viewer's own office that still owes its latest day (today, or Friday's on a weekend), on that day.
  const firstPick = () => {
    const own = [...board.mine, ...officeChoices].filter((id, i, a) => officeChoices.includes(id) && a.indexOf(id) === i);
    const oid = own.find((id) => daysFor(id)[0] && !entered(id, daysFor(id)[0])) || own[0] || officeChoices[0] || '';
    return { oid, day: daysFor(oid)[0] || today };
  };
  const [pickOid, setPickOid] = useState(() => firstPick().oid);
  const [pickDay, setPickDay] = useState(() => firstPick().day);
  const [text, setText] = useState('');
  const [typing, setTyping] = useState(false);
  const [replace, setReplace] = useState(false);          // the office has a game that day: paste one to replace it
  const [rows, setRows] = useState(blankRows);            // typed rounds, or fixes to pasted ones
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const oid = officeChoices.includes(pickOid) ? pickOid : officeChoices[0] || '';
  const days = daysFor(oid);
  const day = days.includes(pickDay) ? pickDay : days[0] || today;
  const parsed = useMemo(() => parseShare(text), [text]);
  // The rounds to save: pasted ones with any fixes (a country picked for a name it didn't know, a score typed for one
  // it couldn't read), or the typed ones.
  const rounds = typing
    ? rows.map((r, i) => ({ n: i + 1, name: '', code: r.code, score: parseRoundScore(r.score) }))
    : parsed.rounds.map((r, i) => ({ ...r, code: r.code || rows[i].code, score: r.score ?? parseRoundScore(rows[i].score) }));
  const ready = rounds.every((r) => r.code && r.score != null);
  const sum = ready ? rounds.reduce((a, r) => a + r.score, 0) : null;
  const pasted = !typing && parsed.found > 0;
  const existing = oid ? gameOf(board, oid, day) : null;
  const hiddenExisting = !existing && day === today && board.entered_today.includes(oid);
  const has = !!(existing || hiddenExisting);
  const open = !has || replace;

  if (!officeChoices.length || !days.length) return null;

  const setRow = (i, patch) => setRows((rs) => rs.map((r, k) => (k === i ? { ...r, ...patch } : r)));
  const reset = () => { setText(''); setRows(blankRows()); setTyping(false); setReplace(false); setErr(''); };

  const save = async () => {
    if (!ready || busy) return;
    setBusy(true);
    setErr('');
    try {
      const r = await api(`/api/culture/challenges/${c.id}/conquest`, {
        method: 'POST',
        body: { action: 'game', office_id: oid, play_date: day, countries: rounds.map((x) => x.code), scores: rounds.map((x) => x.score),
          raw: typing ? '' : text, spoilers: !!peek },
      });
      reset();
      onResult(r, `Saved ${r.saved.text}.${r.mismatch?.length ? ` Heads up: ${r.mismatch.join(' and ')} had different countries that day. If you pasted the wrong day, paste the right one.` : ''}`);
    } catch (e) {
      setErr(e.message || 'That didn’t save.');
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    if (busy) return;
    if (!(await ask({ title: `Remove ${names[oid]}’s game for ${short(day)}?`, lines: ['Its rounds stop counting. It’s kept, and entering the game again brings it back.'], confirmLabel: 'Remove' }))) return;
    setBusy(true);
    setErr('');
    try {
      const r = await api(`/api/culture/challenges/${c.id}/conquest`, { method: 'POST', body: { action: 'remove', office_id: oid, play_date: day, spoilers: !!peek } });
      onResult(r, `Removed ${names[oid]}’s game for ${short(day)}.`);
    } catch (e) {
      setErr(e.message || 'That didn’t work.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="cq-entry">
      <div className="cq-entry-pick">
        {officeChoices.length > 1 ? (
          <label className="cq-entry-sel">
            <span className="ch-sub">Office</span>
            <select className="field" value={oid} onChange={(e) => { setPickOid(e.target.value); setReplace(false); }}>
              {officeChoices.map((id) => <option key={id} value={id}>{names[id]}{entered(id, day) ? ' (entered)' : ''}</option>)}
            </select>
          </label>
        ) : (
          <span className="cq-entry-office"><span className="cq-swatch" style={{ background: hexOf[oid] }} aria-hidden="true" /> {names[oid]}</span>
        )}
        {days.length > 1 ? (
          <label className="cq-entry-sel">
            <span className="ch-sub">Day</span>
            <select className="field" value={day} onChange={(e) => { setPickDay(e.target.value); setReplace(false); }}>
              {days.map((d) => <option key={d} value={d}>{d === today ? `Today, ${short(d)}` : short(d)}{entered(oid, d) ? ' (entered)' : ''}</option>)}
            </select>
          </label>
        ) : (
          <span className="cq-entry-day">{day === today ? `Today, ${short(day)}` : short(day)}</span>
        )}
      </div>

      {has && (
        <p className="cq-entry-has">
          <IconCheck size={14} />
          {existing
            ? <span>{names[oid]} entered {day === today ? 'today’s' : `${short(day)}’s`} game: <b>{fmtPts(existing.total)}</b>.</span>
            : <span>{names[oid]} entered today’s game.</span>}
          {!replace && (
            <button type="button" className="btn btn-plain btn-sm wi" disabled={busy} onClick={() => { setReplace(true); setErr(''); }}><IconPencil size={13} /> Change it</button>
          )}
          {(admin || can.enter.some((x) => x.office_id === oid && x.day === day)) && (
            <button type="button" className="btn btn-plain btn-sm wi cq-entry-remove" disabled={busy} onClick={remove}><IconTrash size={13} /> Remove it</button>
          )}
        </p>
      )}
      {has && replace && <p className="ch-quiet cq-entry-replace">Paste the right result. Saving replaces the game that’s there now.</p>}

      {!open ? null : !typing ? (
        <label className="cq-paste">
          <span className="ch-label">Paste {names[oid]}’s GeoGuessr result <span className="ch-opt">(hit Copy on the results screen, then paste here)</span></span>
          <textarea className="field cq-paste-box" rows={6} value={text} onChange={(e) => { setText(e.target.value); setRows(blankRows()); }} placeholder={EXAMPLE} spellCheck={false} />
        </label>
      ) : (
        <div className="cq-type">
          <span className="ch-label">{names[oid]}’s 5 rounds</span>
          {rows.map((r, i) => (
            <div key={i} className="cq-type-row">
              <span className="cq-type-n">{i + 1}</span>
              <CountryPicker value={r.code} onChange={(code) => setRow(i, { code })} label={`Round ${i + 1} country`} />
              <input className="field cq-type-pts" inputMode="numeric" aria-label={`Round ${i + 1} points`} placeholder="Points"
                value={r.score} onChange={(e) => setRow(i, { score: e.target.value })} />
              {r.score !== '' && parseRoundScore(r.score) == null && <span className="cq-bad">0 to 5,000</span>}
            </div>
          ))}
        </div>
      )}

      {open && pasted && (
        <div className="cq-preview" aria-live="polite">
          <div className="cq-table-wrap">
          <table className="cq-table cq-preview-table">
            <thead><tr><th scope="col">Round</th><th scope="col">Country</th><th scope="col" className="num">Points</th></tr></thead>
            <tbody>
              {parsed.rounds.map((r, i) => (
                <tr key={i} className={!r.name ? 'cq-missing' : ''}>
                  <td>{i + 1}</td>
                  <td>
                    {!r.name ? <span className="cq-bad">Not in what you pasted</span>
                      : r.code ? countryName(r.code)
                        : (
                          <span className="cq-unknown">
                            <span>“{r.name}” isn’t on the list. Which country is it?</span>
                            <CountryPicker value={rows[i].code} onChange={(code) => setRow(i, { code })} label={`Round ${i + 1} country`} />
                          </span>
                        )}
                  </td>
                  <td className="num">
                    {r.score != null ? <>{fmtPts(r.score)}{r.score === FIVE_K && <span className="cq-5k">5K</span>}</>
                      : r.name ? (
                        <input className="field cq-type-pts" inputMode="numeric" aria-label={`Round ${i + 1} points`} placeholder="Points"
                          value={rows[i].score} onChange={(e) => setRow(i, { score: e.target.value })} />
                      ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr><td /><td>Total</td><td className="num"><b>{sum != null ? fmtPts(sum) : '–'}</b></td></tr>
            </tfoot>
          </table>
          </div>
          {parsed.found < ROUNDS && <p className="cq-bad">Only {parsed.found} of {ROUNDS} rounds came through. Copy the whole result and paste it again, or type it in.</p>}
          {parsed.total_ok === false && <p className="cq-bad">GeoGuessr’s total says {fmtPts(parsed.total)}, but the rounds add up to {fmtPts(sum)}. Check the points.</p>}
          {parsed.total_ok === true && <p className="cq-ok"><IconCheck size={13} /> Matches GeoGuessr’s total.</p>}
        </div>
      )}
      {open && !typing && text.trim() && parsed.found === 0 && (
        <p className="cq-bad">That doesn’t look like a GeoGuessr result. Hit Copy on the results screen and paste again, or type it in.</p>
      )}

      {open && (
        <div className="cq-entry-actions">
          <button type="button" className="btn btn-lime wi" disabled={!ready || busy} onClick={save}>
            <IconCheck size={15} /> {busy ? 'Saving…' : `Save ${names[oid]}’s game`}
          </button>
          <button type="button" className="btn btn-plain btn-sm" onClick={() => { setTyping((t) => !t); setRows(blankRows()); setErr(''); }}>
            {typing ? 'Paste it instead' : 'Type it in instead'}
          </button>
          {replace && <button type="button" className="btn btn-plain btn-sm" onClick={reset}>Cancel</button>}
        </div>
      )}
      {err && <p className="ch-error" role="alert">{err}</p>}
    </div>
  );
}
