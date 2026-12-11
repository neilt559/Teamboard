import { IconTrophy } from '@/app/icons';
import { fmtDay } from '@/lib/challenges';
import { CELLS } from '@/lib/bingo';
import { fmtAvg } from '@/lib/chili';

// An office bingo challenge on the cards (the challenge list, Home's challenge widget, the /culture cards): each
// playing office's marked squares as a bar, then the five prizes. A plain module (no hooks), so server pages render
// it. c = a challenge from lib/queries/challenges.js with c.bingo = { offices, winners } (lib/queries/bingo.js).

export function BingoOffices({ c, max = 4 }) {
  const offices = c.bingo?.offices || [];
  if (!offices.length) return null;
  return (
    <ul className="bg-sum" aria-label="Offices">
      {offices.slice(0, max).map((o) => (
        <li key={o.id} className="bg-sum-row">
          <span className="bg-sum-name">{o.name}</span>
          {o.mine && <span className="bg-sum-you">you</span>}
          <span className="bg-sum-bar" aria-hidden="true"><i style={{ width: `${Math.round((o.marks / CELLS) * 100)}%` }} /></span>
          <span className="bg-sum-n">{o.marks} of {CELLS}</span>
          {o.bingo && <span className="bg-badge">CAGEO</span>}
          {o.letters && <span className="bg-badge">C-A-G-E-O</span>}
          {o.plus && <span className="bg-badge">Plus</span>}
          {o.box && <span className="bg-badge">Box</span>}
        </li>
      ))}
    </ul>
  );
}

export function BingoWinners({ c, short = false }) {
  const w = c.bingo?.winners || {};
  const one = (label, win) => (
    <span className={`bg-sum-win${win ? '' : ' is-open'}`}>
      <IconTrophy size={13} /> {label}: {win ? <b>{win.office_name}</b> : 'nobody yet'}
    </span>
  );
  const champ = c.bingo?.champion;
  return <span className="bg-sum-wins">{champ && <span className="bg-sum-win"><IconTrophy size={13} /> Champion: <b>{champ.office_name}</b></span>}{one('CAGEO', w.bingo)}{one('Four corners', w.corners)}{one('C-A-G-E-O', w.letters)}{one('Plus', w.plus)}{one('Box', w.box)}</span>;
}

// One line for the viewer: today's square for their office(s), or nothing when they aren't playing.
export function BingoMyLine({ c }) {
  const mine = (c.bingo?.offices || []).filter((o) => o.mine);
  if (!mine.length) return null;
  if (c.status !== 'running') return null;
  return (
    <span className="ch-w-me">
      {mine.map((o) => `${o.name}: ${o.picked_today ? 'today’s square is marked' : 'today’s square is open'}`).join(' · ')}
    </span>
  );
}

// A chili cook-off on the cards: before the reveal the next chili and the viewer's progress (never a score); after
// it, the winner with the average.
export function ChiliLine({ c, short = false }) {
  const z = c.chili || {};
  if (z.revealed) {
    const w = z.winners || [];
    return (
      <span className="bg-sum-wins">
        <span className={`bg-sum-win${w.length ? '' : ' is-open'}`}>
          <IconTrophy size={13} /> {w.length ? <>Winner: <b>{w.map((x) => x.cook_name).join(' and ')}</b>{short ? '' : ` (${fmtAvg(w[0].average)} average)`}</> : 'No ratings'}
        </span>
      </span>
    );
  }
  return (
    <span className="ch-w-me">
      {z.next_week_of ? `Next chili: week of ${fmtDay(z.next_week_of)}` : 'Every chili is in'}
      {z.total ? ` · You’ve rated ${z.my_rated} of ${z.total}` : ''}
      {short ? '' : ' · Results stay secret until the end'}
    </span>
  );
}

// World Conquest on the cards: each office's countries next to its globe color, and whether it has entered today's
// game; once the season is over, the champion.
export function ConquestLine({ c, short = false }) {
  const z = c.conquest || {};
  const offs = z.offices || [];
  if (z.champion) {
    return (
      <span className="bg-sum-wins">
        <span className="bg-sum-win"><IconTrophy size={13} /> {z.champion.length > 1 ? 'Co-champions' : 'Champion'}: <b>{z.champion.join(' and ')}</b></span>
      </span>
    );
  }
  if (!offs.length) return <span className="ch-w-me">No offices yet</span>;
  return (
    <span className="cq-line">
      {offs.map((o) => (
        <span key={o.id} className="cq-line-office">
          <span className="cq-swatch" style={{ background: o.hex }} aria-hidden="true" />
          {o.name} <b>{o.countries}</b>{short ? '' : ` ${o.countries === 1 ? 'country' : 'countries'}`}
          {!short && z.phase === 'running' && o.entered_today ? <span className="cq-line-in"> (in today)</span> : null}
        </span>
      ))}
    </span>
  );
}

// A GeoGuessr 1v1 on the cards: the viewer's matchup today (and whether their score is in), the round robin leader
// and the best average; once it's over, both winners.
export function DuelLine({ c, short = false }) {
  const z = c.duel || {};
  if (z.phase === 'done') {
    return (
      <span className="bg-sum-wins">
        <span className={`bg-sum-win${z.champion ? '' : ' is-open'}`}><IconTrophy size={13} /> Champion: <b>{z.champion || 'TBD'}</b></span>
        <span className={`bg-sum-win${(z.top_average_names || []).length ? '' : ' is-open'}`}><IconTrophy size={13} /> Best average: <b>{(z.top_average_names || []).join(' and ') || 'none'}</b></span>
      </span>
    );
  }
  const bits = [];
  if (z.my_matchup) bits.push(`Today: you vs ${z.my_matchup.opponent || 'a bye'}${z.scored_today ? ' (score in)' : ''}`);
  if (z.phase === 'upcoming') bits.push(`${z.players || 0} players`);
  if (z.leader) bits.push(`Leading: ${z.leader.name} ${z.leader.wins}-${z.leader.losses}${z.leader.ties ? `-${z.leader.ties}` : ''}`);
  if (!short && z.top_average) bits.push(`Best average: ${z.top_average.name} ${Math.round(z.top_average.average).toLocaleString('en-US')}`);
  return <span className="ch-w-me">{bits.join(' · ') || 'Round robin, then a seeded tournament'}</span>;
}
