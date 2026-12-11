import './globals.css';
// A11: Barlow + Barlow Condensed for the owner report and the project header strip (self-hosted).
import './styles/fonts.css';
// One stylesheet per area (design §15 M0). shell.css styles the signed-in frame; the others belong to the
// agents that build those pages and start empty.
import './styles/shell.css';
import './styles/home.css';
import './styles/board.css';
import './styles/posts.css';
import './styles/culture.css';
import './styles/calendar.css';
import './styles/admin.css';
import './styles/profile.css';
import './styles/directory.css';
import './styles/geo.css';
// A6 (design-amendments A6.4-A6.7): project structure on the board, and the weekly owner reports (print CSS).
import './styles/projects-a6.css';
import './styles/reports.css';
// A11: the owner report drawn as a plan sheet (and its print CSS), and the project header strip.
import './styles/report-sheet.css';
import './styles/project-strip.css';
// Release 3 (K1): the monthly challenge pages, the Home challenge widget and the /culture challenge cards.
import './styles/challenges.css';
// Office bingo (2026-10-19): the bingo challenge page and its summary on the challenge cards.
import './styles/bingo.css';
// GeoGuessr 1v1 (2026-11-30): the 1v1 challenge page.
import './styles/duel.css';
// World Conquest (2026-12-11): the conquest challenge page, its globe and its card lines.
import './styles/conquest.css';

export const metadata = {
  title: { default: 'TeamBoard', template: '%s · TeamBoard' },
  description: 'A simple shared project & task board for your team.',
};

// Phones are the main device: no zoom lock (inputs use 16 px text instead), and the bottom bar sits above
// the home indicator (viewport-fit=cover + env(safe-area-inset-bottom) in shell.css).
export const viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: '#5B5859',
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
