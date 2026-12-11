'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { api } from '@/app/_ui/api';
import useServerState from '@/app/_ui/useServerState';
import { useRefreshOnFocus } from '@/app/_ui/useRefresh';
import { useConfirm } from '@/app/_ui/ConfirmDialog';
import Crumbs from '@/app/_ui/Crumbs';
import { FormattedNotes } from '@/app/notes-format';
import { IconArchive, IconCalendar, IconCheck, IconClock, IconEye, IconEyeOff, IconGlobe, IconPencil, IconRestore, IconTrophy } from '@/app/icons';
import { fmtDay, fmtRange } from '@/lib/challenges';
import { FIVE_K, compareRecords, countryName, countryOf, eventText, fmtPts, joinNames, recordText } from '@/lib/conquest';
import { StatusChip } from './ChallengeCard';
import { Medal } from './Medal';
import ConquestEntry, { CountryPicker } from './ConquestEntry';

// World Conquest (Neil, 2026-12-11; rules in lib/conquest.js): the standings, today's game (paste it in), the globe
// with every office's countries, every country's record, and the days with what changed hands. Today's rounds come
// from the server only once the viewer's office has entered its game (or the day is over); admins can peek.

const ConquestGlobe = dynamic(() => import('./ConquestGlobe'), { ssr: false, loading: () => <div className="cq-globe cq-globe-wait">Loading the globe…</div> });
const short = (ymd) => fmtDay(ymd, { weekday: true });
const PAGE_DAYS = 10;
const PAGE_COUNTRIES = 30;

function Swatch({ hexes }) {
  const list = hexes.filter(Boolean);
  if (!list.length) return <span className="cq-swatch cq-swatch-none" aria-hidden="true" />;
  const bg = list.length === 1 ? list[0]
    : `repeating-linear-gradient(135deg, ${list.map((h, i) => `${h} ${i * 4}px ${(i + 1) * 4}px`).join(', ')})`;
  return <span className="cq-swatch" style={{ background: bg }} aria-hidden="true" />;
}

export default function ConquestView({ initial }) {
  const router = useRouter();
  useRefreshOnFocus(30_000);
  const [data, setData] = useServerState(initial);
  const [confirmUI, ask] = useConfirm();
  const [toast, setToast] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [selected, setSelected] = useState(null);
  const [filter, setFilter] = useState('all');
  const [sort, setSort] = useState('name');
  const [allCountries, setAllCountries] = useState(false);
  const [dayCount, setDayCount] = useState(PAGE_DAYS);
  const globeRef = useRef(null);
  const c = data.challenge;
  const b = data.conquest;
  const today = b.today;
  const peek = !!data.peek;

  useEffect(() => {
    if (!toast) return undefined;
    const t = setTimeout(() => setToast(null), 7000);
    return () => clearTimeout(t);
  }, [toast]);

  const names = useMemo(() => Object.fromEntries(b.offices.map((o) => [o.id, o.name])), [b.offices]);
  const hexOf = useMemo(() => Object.fromEntries(b.offices.map((o) => [o.id, o.hex])), [b.offices]);
  const byCode = useMemo(() => new Map(b.countries.map((x) => [x.code, x])), [b.countries]);
  const globeColors = useMemo(() => Object.fromEntries(b.countries.filter((x) => x.owners.length)
    .map((x) => [x.code, x.owners.map((id) => hexOf[id])])), [b.countries, hexOf]);
  const seen = useMemo(() => b.countries.map((x) => x.code), [b.countries]);
  const describe = (code) => {
    const row = byCode.get(code);
    const name = countryName(code);
    if (!row || !row.owners.length) return `${name}\nNot claimed yet`;
    return `${name}\n${joinNames(row.owners.map((id) => names[id]))}${row.shared ? ' (shared)' : ''} · ${recordText(row.record)}`;
  };

  const patch = async (body, done) => {
    setBusy(true);
    setErr('');
    try {
      await api(`/api/culture/challenges/${c.id}`, { method: 'PATCH', body });
      setToast(done);
      router.refresh();
    } catch (e) {
      setErr(e.message || 'That didn’t work.');
    } finally {
      setBusy(false);
    }
  };
  const setArchived = async (archived) => {
    if (archived && !(await ask({ title: `Archive “${c.title}”?`, lines: ['It disappears from the challenge list, Home and the Culture page. Every game is kept, and an organizer can restore it any time.'], confirmLabel: 'Archive' }))) return;
    patch({ archived }, archived ? 'Challenge archived.' : 'Challenge restored.');
  };
  const onResult = (r, text) => {
    setData((d) => ({ ...d, conquest: r.board, can: { ...d.can, ...r.can } }));
    setToast(text);
    router.refresh();
  };

  const standings = b.standings.map((s) => ({ ...s, o: b.offices.find((o) => o.id === s.id) }));
  const champ = b.champion;
  const playing = b.phase === 'running' || b.phase === 'closing';
  const canPlay = !c.archived && (data.can.admin || data.can.enter.length > 0);
  const sel = selected ? byCode.get(selected) : null;
  // A country picked in the table further down: bring the globe (and its card) into view to watch it turn there.
  const showOnGlobe = (code) => {
    setSelected(code);
    const el = globeRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    if (r.top >= 0 && r.bottom <= window.innerHeight) return;
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    (el.closest('.cq-world') || el).scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'start' });
  };

  // The countries table: filtered by owner, sorted.
  const rows = b.countries.filter((x) => (filter === 'all' ? true : filter === 'shared' ? x.shared : filter === 'open' ? !x.owners.length : x.owners.includes(filter)));
  const sorted = [...rows].sort((x, y) => {
    if (sort === 'record') return compareRecords(x.record || { fivek: -1, best: -1, since: '9' }, y.record || { fivek: -1, best: -1, since: '9' }) || x.name.localeCompare(y.name);
    if (sort === 'rounds') return y.rounds - x.rounds || x.name.localeCompare(y.name);
    if (sort === 'last') return (y.last || '').localeCompare(x.last || '') || x.name.localeCompare(y.name);
    return x.name.localeCompare(y.name);
  });
  const shown = allCountries ? sorted : sorted.slice(0, PAGE_COUNTRIES);
  const sortBtn = (k, label) => (
    <button type="button" className={`cq-sort${sort === k ? ' on' : ''}`} aria-pressed={sort === k} onClick={() => setSort(k)}>{label}</button>
  );

  return (
    <div className="ch-page ch-detail cq-page">
      <Crumbs items={[{ label: 'Culture', href: '/culture' }, { label: 'Challenges', href: '/culture/challenges' }, { label: c.title || 'World Conquest' }]} />
      <div className="proj-head ch-head">
        <h1 className="wi-h"><IconGlobe size={24} /> <span className="ch-title">{c.title || 'World Conquest'}</span></h1>
        <div className="spacer" />
        {data.can.manage && (
          <div className="ch-head-actions">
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
        <span className="ch-chip ch-chip-metric">World Conquest</span>
        <span className="ch-chip ch-chip-dates"><IconCalendar size={12} /> {fmtRange(c.starts_on, c.ends_on)} · weekdays</span>
        {data.can.admin && b.hidden_today && !peek && (
          <Link href={`/culture/challenges/${c.id}?spoilers=1`} prefetch={false} className="ch-chip cq-peek"><IconEye size={12} /> Admin: show today’s rounds</Link>
        )}
        {peek && (
          <Link href={`/culture/challenges/${c.id}`} prefetch={false} className="ch-chip cq-peek on"><IconEyeOff size={12} /> Hide today’s rounds</Link>
        )}
      </div>
      {peek && b.spoilers && <div className="ch-banner cq-peek-banner" role="status"><IconEye size={15} /> Spoilers: you’re seeing today’s rounds before your office has entered its game.</div>}

      {champ ? (
        <div className="cq-champ" role="status">
          <IconTrophy size={22} />
          <div>
            <p className="cq-champ-k">{champ.tie ? 'Co-champions' : 'Champion'}</p>
            <p className="cq-champ-v">{joinNames(champ.office_ids.map((id) => names[id]))}</p>
          </div>
        </div>
      ) : null}

      <section className="cq-board" aria-label="Standings">
        {standings.map((s) => (
          <div key={s.id} className={`cq-office${b.mine.includes(s.id) ? ' mine' : ''}${b.leaders.includes(s.id) ? ' lead' : ''}`}>
            <span className="cq-office-bar" style={{ background: s.o.hex }} aria-hidden="true" />
            <div className="cq-office-main">
              <p className="cq-office-name">
                {s.rank <= 3 && s.o.games > 0 ? <Medal rank={s.rank} size={18} /> : null}
                {s.o.name}
                <span className="cq-office-color">{s.o.color_name}</span>
              </p>
              <p className="cq-office-big"><b>{s.o.countries}</b> {s.o.countries === 1 ? 'country' : 'countries'}</p>
              <p className="cq-office-sub">
                {s.o.fivek} {s.o.fivek === 1 ? '5K' : '5Ks'} · {s.o.games} {s.o.games === 1 ? 'game' : 'games'}
                {s.o.average != null ? ` · avg ${fmtPts(s.o.average)}` : ''}{s.o.shared ? ` · ${s.o.shared} shared` : ''}
              </p>
              {playing && (
                <p className={`cq-office-today${b.entered_today.includes(s.id) ? ' in' : ''}`}>
                  {b.entered_today.includes(s.id) ? <><IconCheck size={12} /> Played today</> : <><IconClock size={12} /> Not in yet today</>}
                </p>
              )}
            </div>
          </div>
        ))}
        {!standings.length && <p className="ch-quiet">No offices are playing yet. An organizer can add them with Edit.</p>}
      </section>
      <p className="ch-quiet cq-board-note">Most countries wins. Tied on countries: more 5Ks. {b.claimed} {b.claimed === 1 ? 'country' : 'countries'} claimed so far.</p>

      {canPlay && playing && (
        <section id="play" className="ch-panel cq-play">
          <h2 className="ch-panel-h">Enter a game <span className="ch-count">{short(today)}</span></h2>
          {b.hidden_today && (
            <p className="cq-note"><IconEyeOff size={14} /> {joinNames(b.entered_today.map((id) => names[id]))} already played today. Today’s countries and scores stay hidden until your office enters its game.</p>
          )}
          <ConquestEntry key={`${today}-${b.entered_today.join(',')}`} c={c} board={b} can={data.can} peek={peek} onResult={onResult} ask={ask} />
        </section>
      )}
      {b.phase === 'upcoming' && (
        <section id="play" className="ch-panel cq-play">
          <p className="cq-note"><IconCalendar size={14} /> The season starts {short(c.starts_on)}. Every weekday, each office plays the GeoGuessr Daily Challenge and pastes its result here.</p>
        </section>
      )}
      {err && <p className="ch-error" role="alert">{err}</p>}

      <section className="ch-panel cq-world" aria-label="The globe">
        <div className="cq-world-globe" ref={globeRef}>
          <ConquestGlobe colors={globeColors} seen={seen} selected={selected} onSelect={setSelected} describe={describe}
            label={`Globe: ${b.offices.map((o) => `${o.name} ${o.countries}`).join(', ')}. The table below lists every country.`} />
        </div>
        <div className="cq-world-side">
          <div className="cq-legend" aria-label="Legend">
            {b.offices.map((o) => (
              <span key={o.id} className="cq-legend-item"><Swatch hexes={[o.hex]} /> {o.name} <b>{o.countries}</b></span>
            ))}
            {b.offices.length > 1 && <span className="cq-legend-item"><Swatch hexes={b.offices.slice(0, 2).map((o) => o.hex)} /> Shared</span>}
            <span className="cq-legend-item"><Swatch hexes={[]} /> Not claimed yet</span>
          </div>
          <div className="cq-find">
            <span className="ch-label">Find a country</span>
            <CountryPicker value={selected} onChange={(code) => code && setSelected(code)} label="Find a country on the globe" placeholder="Brazil, Japan, Kenya…" />
          </div>
          {selected ? (
            <div className="cq-sel">
              <p className="cq-sel-name">
                <Swatch hexes={(sel?.owners || []).map((id) => hexOf[id])} /> {countryName(selected)}
                <span className="cq-sel-cont">{countryOf(selected)?.continent}</span>
              </p>
              {sel && sel.owners.length ? (
                <>
                  <p className="cq-sel-own">
                    {sel.shared ? 'Shared by ' : 'Owned by '}<b>{joinNames(sel.owners.map((id) => names[id]))}</b> with <b>{recordText(sel.record)}</b>
                    {sel.record?.since ? ` since ${short(sel.record.since)}` : ''}
                  </p>
                  <table className="cq-table cq-sel-table">
                    <thead><tr><th scope="col">Office</th><th scope="col" className="num">Best</th><th scope="col" className="num">5Ks</th><th scope="col" className="num">Rounds</th></tr></thead>
                    <tbody>
                      {Object.entries(sel.offices).sort((x, y) => compareRecords(x[1], y[1])).map(([id, r]) => (
                        <tr key={id}>
                          <td><Swatch hexes={[hexOf[id]]} /> {names[id] || 'An office'}</td>
                          <td className="num">{fmtPts(r.best)}</td>
                          <td className="num">{r.fivek}</td>
                          <td className="num">{r.rounds}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <p className="ch-quiet">Came up {sel.rounds} {sel.rounds === 1 ? 'time' : 'times'}, last {short(sel.last)}.</p>
                </>
              ) : (
                <p className="ch-quiet">Nobody has played a round here yet this season. The first office to get a round here claims it.</p>
              )}
              <button type="button" className="btn btn-plain btn-sm" onClick={() => setSelected(null)}>Clear</button>
            </div>
          ) : (
            <p className="ch-quiet cq-help">Drag to turn the globe. Hover or tap a country to see who owns it; click to pin it here.</p>
          )}
        </div>
      </section>

      <section className="ch-panel">
        <h2 className="ch-panel-h">Countries <span className="ch-count">{b.countries.length} played</span></h2>
        {b.countries.length > 0 ? (
          <>
            <div className="cq-filters" role="group" aria-label="Show">
              <button type="button" className={`cq-filter${filter === 'all' ? ' on' : ''}`} aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>All</button>
              {b.offices.map((o) => (
                <button key={o.id} type="button" className={`cq-filter${filter === o.id ? ' on' : ''}`} aria-pressed={filter === o.id} onClick={() => setFilter(o.id)}>
                  <Swatch hexes={[o.hex]} /> {o.name} ({o.countries})
                </button>
              ))}
              {b.countries.some((x) => x.shared) && <button type="button" className={`cq-filter${filter === 'shared' ? ' on' : ''}`} aria-pressed={filter === 'shared'} onClick={() => setFilter('shared')}>Shared</button>}
              <span className="cq-sorts">Sort: {sortBtn('name', 'A to Z')}{sortBtn('record', 'Record')}{sortBtn('rounds', 'Times played')}{sortBtn('last', 'Latest')}</span>
            </div>
            <div className="cq-table-wrap">
              <table className="cq-table cq-countries-table">
                <thead>
                  <tr>
                    <th scope="col">Country</th><th scope="col">Owner</th><th scope="col" className="num">Record</th>
                    {b.offices.map((o) => <th key={o.id} scope="col" className="num cq-wide">{o.name}</th>)}
                    <th scope="col" className="num cq-wide">Played</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((x) => (
                    <tr key={x.code} className={x.code === selected ? 'on' : ''}>
                      <td><button type="button" className="cq-link" onClick={() => showOnGlobe(x.code)}>{x.name}</button></td>
                      <td><Swatch hexes={x.owners.map((id) => hexOf[id])} /> {x.owners.length ? joinNames(x.owners.map((id) => names[id])) : '–'}</td>
                      <td className="num"><b>{recordText(x.record)}</b></td>
                      {b.offices.map((o) => {
                        const r = x.offices[o.id];
                        return <td key={o.id} className="num cq-wide">{r ? (r.fivek > 1 ? `${r.fivek} 5Ks` : fmtPts(r.best)) : ''}</td>;
                      })}
                      <td className="num cq-wide">{x.rounds}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {sorted.length > PAGE_COUNTRIES && (
              <button type="button" className="btn btn-plain btn-sm" onClick={() => setAllCountries((v) => !v)}>
                {allCountries ? 'Show fewer' : `Show all ${sorted.length}`}
              </button>
            )}
            <p className="ch-quiet cq-wide">Each office’s column is its best round there (or its 5Ks, when it has more than one).</p>
            <p className="ch-quiet cq-narrow">Tap a country to see each office’s best there.</p>
          </>
        ) : <p className="ch-quiet">No games yet. Once offices start pasting their results, every country that comes up lands here.</p>}
      </section>

      <section className="ch-panel">
        <h2 className="ch-panel-h">Day by day</h2>
        {b.hidden_today && <p className="ch-quiet"><IconEyeOff size={13} /> Today is hidden until your office enters its game.</p>}
        {b.days.length ? (
          <div className="cq-days">
            {b.days.slice(0, dayCount).map((d) => {
              const changes = d.events.filter((e) => e.kind !== 'keep');
              return (
                <article key={d.date} className={`cq-day${d.date === today ? ' today' : ''}`}>
                  <h3 className="cq-day-h">{short(d.date)}{d.date === today ? <span className="ch-count">today</span> : null}</h3>
                  <div className="cq-table-wrap">
                    <table className="cq-table cq-day-table">
                      <tbody>
                        {d.games.map((g) => (
                          <tr key={g.office_id}>
                            <th scope="row"><Swatch hexes={[hexOf[g.office_id]]} /> {names[g.office_id]}</th>
                            {g.countries.map((code, i) => (
                              <td key={i} className={g.scores[i] === FIVE_K ? 'cq-5k-cell' : ''}>
                                <span className="cq-round-c">{countryName(code)}</span>
                                <span className="cq-round-p">{fmtPts(g.scores[i])}{g.scores[i] === FIVE_K ? <span className="cq-5k">5K</span> : null}</span>
                              </td>
                            ))}
                            <td className="num"><b>{fmtPts(g.total)}</b></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {changes.length ? (
                    <ul className="cq-events">
                      {changes.map((e) => (
                        <li key={e.code} className={`cq-event cq-event-${e.kind}`}>
                          <Swatch hexes={e.after.map((id) => hexOf[id])} /> {eventText(e, names)} <span className="cq-event-rec">({recordText(e.record)})</span>
                        </li>
                      ))}
                    </ul>
                  ) : <p className="ch-quiet">No countries changed hands.</p>}
                </article>
              );
            })}
          </div>
        ) : <p className="ch-quiet">{b.phase === 'upcoming' ? `Starts ${short(c.starts_on)}.` : 'No games yet.'}</p>}
        {b.days.length > dayCount && (
          <button type="button" className="btn btn-plain btn-sm" onClick={() => setDayCount((n) => n + PAGE_DAYS)}>Show older days</button>
        )}
      </section>

      {String(c.description || '').trim() && (
        <details className="ch-panel cq-rules" open={b.phase === 'upcoming'}>
          <summary className="ch-panel-h">How it works</summary>
          <div className="ch-desc"><FormattedNotes text={c.description} linkify /></div>
        </details>
      )}

      {toast && <div className="ch-toast" role="status"><span>{toast}</span></div>}
      {confirmUI}
    </div>
  );
}
