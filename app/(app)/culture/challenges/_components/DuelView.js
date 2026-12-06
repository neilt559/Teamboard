'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { api } from '@/app/_ui/api';
import useServerState from '@/app/_ui/useServerState';
import { useRefreshOnFocus } from '@/app/_ui/useRefresh';
import { useConfirm } from '@/app/_ui/ConfirmDialog';
import Crumbs from '@/app/_ui/Crumbs';
import { FormattedNotes } from '@/app/notes-format';
import { IconPencil, IconArchive, IconRestore, IconCalendar, IconTrophy, IconCheck } from '@/app/icons';
import { fmtDay, fmtRange } from '@/lib/challenges';
import { SCORE_MAX, fmtAvg, fmtPct, fmtScore, matchupFor, opponentsOf, parseScore, plusDays } from '@/lib/duel';
import { StatusChip } from './ChallengeCard';
import { Medal } from './Medal';

// The GeoGuessr 1v1 page (Neil, 2026-11-30; rules in lib/duel.js): the two winners, your score for today, today's
// matchups, the round robin standings, the seeded tournament, the round robin days and every daily score with the
// averages. Results are worked out from the scores (no midnight job); a day with no score counts 0 once it's over.

const short = (ymd) => fmtDay(ymd, { weekday: true });

function ScoreForm({ label, hint, busy, onSave, id }) {
  const [v, setV] = useState('');
  const n = parseScore(v);
  const submit = (e) => {
    e.preventDefault();
    if (n == null) return;
    onSave(n, () => setV(''));
  };
  return (
    <form className="du-score-form" onSubmit={submit}>
      <label htmlFor={id} className="du-score-label">{label}</label>
      <input id={id} className="field du-score-input" inputMode="numeric" autoComplete="off" placeholder="e.g. 21,345"
        value={v} onChange={(e) => setV(e.target.value)} aria-describedby={hint ? `${id}-hint` : undefined} />
      <button type="submit" className="btn btn-lime btn-sm wi" disabled={busy || n == null}><IconCheck size={14} /> Save</button>
      {v && n == null && <span className="du-score-bad">0 to {SCORE_MAX.toLocaleString('en-US')}</span>}
      {hint && <span id={`${id}-hint`} className="du-score-hint">{hint}</span>}
    </form>
  );
}

// A loser bracket game of three or more (7 or 9 players; lib/duel.js): everyone's score that day ranks them.
function GroupMatch({ m, names, me, today }) {
  return (
    <div className={`du-match${m.decided ? ' decided' : ''}${m.play_date === today ? ' today' : ''}`}>
      <span className="du-match-label">{m.label}</span>
      {m.pending ? <span className="du-wait">{m.waiting}</span> : m.entrants.map((e) => {
        const tag = m.tags?.[e.id];
        return (
          <span key={e.id} className={`du-side${m.won?.includes(e.id) ? ' won' : ''}${e.id === me ? ' me' : ''}`}>
            <span className="du-seed">{e.seed}</span>
            <span className="du-name">{names[e.id] || 'Someone'}{tag ? ` · ${tag}` : ''}</span>
            <span className="du-pts">{e.score != null ? fmtScore(e.score) : m.decided ? '0' : m.play_date <= today ? '…' : ''}</span>
          </span>
        );
      })}
      {m.decided && m.tie_break && <span className="du-note">{m.tie_note}</span>}
      {!m.decided && <span className="du-note">{m.note}</span>}
    </div>
  );
}

// One matchup. Round robin rows carry winner 'a' | 'b' | 'tie'; tournament rows winner_id, seeds and byes.
function Match({ m, names, me, today, label }) {
  if (m.group) return <GroupMatch m={m} names={names} me={me} today={today} />;
  const aWon = m.winner === 'a' || (m.winner_id && m.winner_id === m.a);
  const bWon = m.winner === 'b' || (m.winner_id && m.winner_id === m.b);
  const side = (id, score, seed, won) => (
    <span className={`du-side${won ? ' won' : ''}${id && id === me ? ' me' : ''}`}>
      {seed ? <span className="du-seed">{seed}</span> : null}
      <span className="du-name">{id ? names[id] || 'Someone' : 'TBD'}</span>
      <span className="du-pts">{m.bye ? '' : score != null ? fmtScore(score) : m.decided ? '0' : m.play_date <= today ? '…' : ''}</span>
    </span>
  );
  return (
    <div className={`du-match${m.decided ? ' decided' : ''}${m.play_date === today ? ' today' : ''}`}>
      {label && <span className="du-match-label">{label}</span>}
      {m.bye ? (
        <span className="du-side won"><span className="du-name">{names[m.winner_id] || 'TBD'}</span><span className="du-pts du-bye">bye</span></span>
      ) : (
        <>
          {side(m.a, m.a_score, m.a_seed, aWon)}
          {side(m.b, m.b_score, m.b_seed, bWon)}
          {m.winner === 'tie' && <span className="du-note">Tie: half a win each</span>}
          {m.tie_break && <span className="du-note">Tied: the better seed advances</span>}
        </>
      )}
    </div>
  );
}

export default function DuelView({ initial, viewer }) {
  const router = useRouter();
  useRefreshOnFocus(30_000);
  const [data, setData] = useServerState(initial);
  const [confirmUI, ask] = useConfirm();
  const [toast, setToast] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [adminWho, setAdminWho] = useState('');
  const [adminDay, setAdminDay] = useState('');
  const c = data.challenge;
  const today = data.today;
  const b = data.duel;
  const me = data.me;
  const names = b.names || {};
  const yesterday = plusDays(today, -1);
  const scoreOf = (uid, d) => b.scores.find((s) => s.user_id === uid && s.play_date === d) || null;

  useEffect(() => {
    if (!toast) return undefined;
    const t = setTimeout(() => setToast(null), 4500);
    return () => clearTimeout(t);
  }, [toast]);

  const patch = async (body, done) => {
    setBusy(true);
    setErr('');
    try {
      await api(`/api/culture/challenges/${c.id}`, { method: 'PATCH', body });
      setToast({ text: done });
      router.refresh();
    } catch (e) {
      setErr(e.message || 'That didn’t work.');
    } finally {
      setBusy(false);
    }
  };
  const setArchived = async (archived) => {
    if (archived && !(await ask({ title: `Archive “${c.title}”?`, lines: ['It disappears from the challenge list, Home and the Culture page. Every score is kept, and an organizer can restore it any time.'], confirmLabel: 'Archive' }))) return;
    patch({ archived }, archived ? 'Challenge archived.' : 'Challenge restored.');
  };
  const redraw = async () => {
    if (!(await ask({ title: 'Redraw the round robin?', lines: ['Everyone still plays everyone once; the days are shuffled at random again.'], confirmLabel: 'Redraw' }))) return;
    patch({ redraw: true }, 'New round robin drawn.');
  };

  const save = async (body, done, after) => {
    setBusy(true);
    setErr('');
    try {
      const r = await api(`/api/culture/challenges/${c.id}/duel-scores`, { method: 'POST', body });
      setData((d) => ({ ...d, duel: r.board }));
      setToast({ text: done(r.saved) });
      if (after) after();
      router.refresh();
    } catch (e) {
      setErr(e.message || 'That didn’t save.');
    } finally {
      setBusy(false);
    }
  };

  const isDay = b.days.all.includes(today);
  const myToday = me ? matchupFor(b, me, today) : null;
  const myOpp = myToday ? opponentsOf(myToday, me, names) : null;
  const mineToday = me ? scoreOf(me, today) : null;
  const mineYesterday = me ? scoreOf(me, yesterday) : null;
  const todays = isDay ? [...b.rr.filter((m) => m.play_date === today), ...b.tournament.matches.filter((m) => m.play_date === today)] : [];
  const champ = b.champion_id ? names[b.champion_id] : null;
  const over = b.phase === 'done';
  const avgIds = over ? b.top_average_ids : b.leader_average_ids;
  const avgTop = b.averages[0];
  const pastDays = b.days.all.filter((d) => d <= today);
  const started = today >= b.days.all[0];
  const byDay = b.days.rr.map((d) => ({ d, matches: b.rr.filter((m) => m.play_date === d), out: (b.byes.find((x) => x.play_date === d) || {}).user_ids || [] }));

  return (
    <div className="ch-page ch-detail du-page">
      <Crumbs items={[{ label: 'Culture', href: '/culture' }, { label: 'Challenges', href: '/culture/challenges' }, { label: c.title || 'GeoGuessr 1v1' }]} />
      <div className="proj-head ch-head">
        <h1 className="wi-h"><span className="du-mark" aria-hidden="true">1v1</span> <span className="ch-title">{c.title || 'GeoGuessr 1v1'}</span></h1>
        <div className="spacer" />
        {data.can.manage && (
          <div className="ch-head-actions">
            {!started && !c.archived && <button type="button" className="btn btn-plain btn-sm" disabled={busy} onClick={redraw}>Redraw matchups</button>}
            <Link href={`/culture/challenges/${c.id}/edit`} prefetch={false} className="btn btn-plain btn-sm wi"><IconPencil size={14} /> Edit</Link>
            {c.archived
              ? <button type="button" className="btn btn-ink btn-sm wi" disabled={busy} onClick={() => setArchived(false)}><IconRestore size={14} /> Restore</button>
              : <button type="button" className="btn btn-plain btn-sm wi" disabled={busy} onClick={() => setArchived(true)}><IconArchive size={14} /> Archive</button>}
          </div>
        )}
      </div>
      {c.archived && <div className="ch-banner" role="status"><IconArchive size={15} /> This challenge is archived. Only organizers can see it until it’s restored.</div>}
      <div className="ch-chips">
        <StatusChip c={{ ...c, status: data.status }} today={today} />
        <span className="ch-chip ch-chip-metric">GeoGuessr 1v1</span>
        <span className="ch-chip ch-chip-dates"><IconCalendar size={12} /> Round robin {fmtRange(b.days.rr[0], b.days.rr[b.days.rr.length - 1])} · Tournament {fmtRange(b.days.tourney[0], b.days.tourney[2])}</span>
      </div>
      {String(c.description || '').trim() && <div className="ch-desc"><FormattedNotes text={c.description} linkify /></div>}

      <div className="du-winners">
        <div className={`du-win${champ ? ' is-won' : ''}`}>
          <IconTrophy size={20} />
          <div>
            <p className="du-win-k">Tournament champion</p>
            <p className="du-win-v">{champ || `Decided ${short(b.days.ends_on)}`}</p>
          </div>
        </div>
        <div className={`du-win${over && avgIds.length ? ' is-won' : ''}`}>
          <IconTrophy size={20} />
          <div>
            <p className="du-win-k">{over ? 'Highest average' : 'Highest average so far'}</p>
            <p className="du-win-v">{avgIds.length ? <>{avgIds.map((id) => names[id]).join(' and ')} <span className="du-win-n">{fmtAvg(avgTop?.average)}</span></> : 'No scores yet'}</p>
          </div>
        </div>
      </div>

      {(me || data.can.admin) && !c.archived && (
        <section id="score" className="ch-panel du-score">
          {me && isDay && (
            <>
              <p className="du-today-line">
                <b>{short(today)}</b>
                {myToday ? <> · You vs <b>{myOpp || 'TBD'}</b>{myToday.label ? ` (${myToday.label})` : ''}</> : (b.days.tourney.includes(today) ? ' · No matchup for you today, but your score still counts toward your average.' : ' · You sit out today, but your score still counts toward your points and average.')}
                {mineToday ? <> · Your score: <b>{fmtScore(mineToday.score)}</b></> : null}
              </p>
              {data.can.score_today && (
                <ScoreForm id="du-today" busy={busy} label={mineToday ? 'Change today’s score' : 'Your score today'}
                  onSave={(n, clear) => save({ score: n, play_date: today }, (s) => `Saved ${s.text} for ${short(s.play_date)}.`, clear)} />
              )}
            </>
          )}
          {me && !isDay && b.phase === 'upcoming' && <p className="du-today-line">Scores open {short(b.days.all[0])}.</p>}
          {me && data.can.score_yesterday && (
            <details className="du-fix">
              <summary>{mineYesterday ? `Fix yesterday’s score (${fmtScore(mineYesterday.score)})` : 'Forgot yesterday? Enter it here'}</summary>
              <ScoreForm id="du-yesterday" busy={busy} label={`Your score for ${short(yesterday)}`}
                onSave={(n, clear) => save({ score: n, play_date: yesterday }, (s) => `Saved ${s.text} for ${short(s.play_date)}.`, clear)} />
            </details>
          )}
          {data.can.admin && pastDays.length > 0 && (
            <details className="du-fix">
              <summary>Admin: enter or fix anyone’s score</summary>
              <div className="du-admin-row">
                <select className="field" aria-label="Player" value={adminWho} onChange={(e) => setAdminWho(e.target.value)}>
                  <option value="">Player…</option>
                  {b.players.map((p) => <option key={p.user_id} value={p.user_id}>{p.name}</option>)}
                </select>
                <select className="field" aria-label="Day" value={adminDay || today} onChange={(e) => setAdminDay(e.target.value)}>
                  {[...pastDays].reverse().map((d) => <option key={d} value={d}>{short(d)}</option>)}
                </select>
              </div>
              {adminWho && (
                <ScoreForm id="du-admin" busy={busy}
                  label={`${names[adminWho]}, ${short(adminDay && pastDays.includes(adminDay) ? adminDay : pastDays[pastDays.length - 1])}${(() => { const s = scoreOf(adminWho, adminDay && pastDays.includes(adminDay) ? adminDay : pastDays[pastDays.length - 1]); return s ? ` (now ${fmtScore(s.score)})` : ''; })()}`}
                  onSave={(n, clear) => save({ score: n, user_id: adminWho, play_date: adminDay && pastDays.includes(adminDay) ? adminDay : pastDays[pastDays.length - 1] },
                    (s) => `Saved ${s.text} for ${names[s.user_id]}, ${short(s.play_date)}.`, clear)} />
              )}
            </details>
          )}
        </section>
      )}
      {err && <p className="ch-error" role="alert">{err}</p>}

      {todays.length > 0 && (
        <section className="ch-panel">
          <h2 className="ch-panel-h">Today’s matchups <span className="ch-count">{short(today)}</span></h2>
          <div className="du-match-grid">
            {todays.map((m, i) => <Match key={`${m.key || 'rr'}-${i}`} m={m} names={names} me={me} today={today} label={m.label} />)}
          </div>
        </section>
      )}

      <div className="du-cols">
        <section className="ch-panel">
          <h2 className="ch-panel-h">Round robin standings</h2>
          <div className="du-table-wrap">
            <table className="du-table">
              <thead><tr><th>#</th><th>Player</th><th>W-L-T</th><th>Win %</th><th>Points</th></tr></thead>
              <tbody>
                {b.standings.map((r) => (
                  <tr key={r.user_id} className={r.user_id === me ? 'me' : ''}>
                    <td>{r.seed}</td>
                    <td className="du-tname">{r.name}</td>
                    <td>{r.wins}-{r.losses}-{r.ties}</td>
                    <td>{r.played ? fmtPct(r.pct) : '–'}</td>
                    <td>{fmtScore(r.points)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="ch-quiet">Ranked by win %, then total round robin points. The order seeds the tournament{b.rr_final ? '.' : ' once the round robin is done.'}</p>
        </section>

        <section className="ch-panel">
          <h2 className="ch-panel-h">Tournament {b.tournament.projected && <span className="ch-count">projected</span>}</h2>
          <div className="du-bracket">
            {[0, 1, 2].map((day) => (
              <div key={day} className="du-bcol">
                <h3 className="du-bcol-h">{short(b.days.tourney[day])}</h3>
                {b.tournament.matches.filter((m) => m.day === day).map((m) => (
                  <Match key={m.key} m={m} names={names} me={me} today={today} label={m.label} />
                ))}
                {day === 0 && b.tournament.loser_start_id && (
                  <div className="du-match du-drop">
                    <span className="du-match-label">Straight to the loser bracket</span>
                    <span className={`du-side${b.tournament.loser_start_id === me ? ' me' : ''}`}>
                      <span className="du-seed">9</span><span className="du-name">{names[b.tournament.loser_start_id] || 'Someone'}</span>
                    </span>
                  </div>
                )}
              </div>
            ))}
          </div>
          {b.tournament.projected && <p className="ch-quiet">Seeds as the standings stand now; set when the round robin ends.</p>}
          {Object.keys(b.tournament.places).length > 0 && (
            <ol className="du-places">
              {Object.entries(b.tournament.places).sort((x, y) => Number(x[0]) - Number(y[0])).map(([place, id]) => (
                <li key={place}><Medal rank={Number(place)} size={18} /> {names[id]}</li>
              ))}
            </ol>
          )}
        </section>
      </div>

      <section className="ch-panel">
        <h2 className="ch-panel-h">Round robin days</h2>
        <div className="du-days">
          {byDay.map(({ d, matches, out }) => (
            <div key={d} className={`du-day${d === today ? ' today' : ''}`}>
              <h3 className="du-bcol-h">{short(d)}</h3>
              {matches.map((m, i) => <Match key={i} m={m} names={names} me={me} today={today} />)}
              {out.length > 0 && <p className="du-out">Sits out: {out.map((id) => names[id]).join(', ')}</p>}
            </div>
          ))}
        </div>
      </section>

      <section className="ch-panel">
        <h2 className="ch-panel-h">Every daily score</h2>
        <div className="du-table-wrap">
          <table className="du-table du-grid">
            <thead>
              <tr><th>Player</th>{b.days.all.map((d) => <th key={d} title={short(d)}>{fmtDay(d)}</th>)}<th>Average</th></tr>
            </thead>
            <tbody>
              {b.averages.map((r) => (
                <tr key={r.user_id} className={r.user_id === me ? 'me' : ''}>
                  <td className="du-tname">{r.rank === 1 ? <Medal rank={1} size={16} /> : null} {r.name}</td>
                  {b.days.all.map((d) => {
                    const s = scoreOf(r.user_id, d);
                    return <td key={d} className={s ? '' : 'du-miss'} title={s?.by_other ? `Entered by ${s.by_name}` : undefined}>{s ? fmtScore(s.score) : d < today ? '0' : ''}</td>;
                  })}
                  <td><b>{fmtAvg(r.average)}</b></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="ch-quiet">Average over every playing day so far; a day with no score counts 0.</p>
      </section>

      {toast && <div className="ch-toast" role="status"><span>{toast.text}</span></div>}
      {confirmUI}
    </div>
  );
}
