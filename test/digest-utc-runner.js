import { digestWindow } from '../server/lib/digest.js';

// Digest runs at 9:00 AM IST. Yesterday in India is 24 Dec 2026.
const win = digestWindow(new Date('2026-12-25T09:00:00+05:30'));
const lateNight = new Date('2026-12-24T01:15:00+05:30'); // 1:15 AM IST
const expectedStart = '2026-12-23T18:30:00.000Z'; // 24 Dec 00:00 IST

if (win.start.toISOString() !== expectedStart) {
  console.error(
    JSON.stringify({
      tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
      ymd: win.ymd,
      start: win.start.toISOString(),
      end: win.end.toISOString(),
      expectedStart,
    }),
  );
  process.exit(1);
}

if (!(lateNight >= win.start && lateNight <= win.end)) {
  console.error('late-night IST lead is outside the digest window');
  process.exit(1);
}
