import { collectRejections, integer, observePage, options, run } from './common.mjs';

const opts = options();
opts.browserMode = 'smoke';
await run('audio-qa', opts, async ({ browser, url, report }) => {
  const page = await browser.newPage();
  await observePage(page, report.issues, report.notes);
  await page.goto(new URL('audio-lab.html', url).href);
  await page.waitForFunction(() => window.audioLab, null, { timeout: 30_000 });
  const rows = await page.evaluate(() => window.audioLab.runAll());
  const expected = integer(opts.expected, 77, 'expected cases');
  report.result = { expected, count: rows.length, rows, session: null };
  if (rows.length !== expected) report.issues.push({ kind: 'audio-cases', text: `Expected ${expected} cases; found ${rows.length}` });
  for (const row of rows) {
    const hardcut = row.name === 'selftest.hardcut';
    if ((row.group === 'score' || row.group === 'flight') && (row.activeS < 7 || row.nodesEnd)) {
      report.issues.push({ kind: 'audio-tail', text: `${row.name}: ${row.activeS}s, ${row.nodesEnd} nodes remaining` });
    }
    if (row.nan || row.clip || (hardcut ? row.clicks === 0 : row.clicks > 0)) {
      report.issues.push({ kind: 'audio-metric', text: `${row.name}: NaN=${row.nan}, clips=${row.clip}, clicks=${row.clicks}` });
    }
  }
  // Exercise the same continuous rig as the flight HUD, including a new
  // launch while the old voice is still fading. Keep the original suite intact.
  const flight = await page.evaluate(async () => {
    const { render, analyze } = await import('/src/audio/qa.ts');
    const track = await render(7, (engine, at) => {
      for (const [start, atmospheric] of [[0.1, 1], [2.2, 0.08]]) {
        for (let i = 0; i < 40; i++) {
          at(start + i / 20, () => engine.setFlightSound({
            atmospheric, altitude: i / 40, boost: i < 20 ? 1 : 0, speed: i < 20 ? 1 : 0.04,
          }));
        }
        at(start + 2, () => engine.setFlightSound(null));
      }
    });
    return analyze('flight.relaunch', 'flight', track);
  });
  report.result.flight = flight;
  if (!flight.nodesPeak || flight.nodesEnd || flight.clip || flight.nan || flight.clicks || flight.activeS < 3) {
    report.issues.push({ kind: 'flight-audio', text: JSON.stringify(flight) });
  }
  if (opts.session) {
    const session = await page.evaluate(() => window.audioLab.runSession());
    report.result.session = session;
    const { nan, clip, clicks } = session.metrics;
    if (session.seconds >= 84 && (session.endNodes || session.endVoices || session.endGroups)) {
      report.issues.push({ kind: 'audio-release', text: `${session.endNodes} nodes, ${session.endVoices} voices, ${session.endGroups} groups` });
    }
    if (nan || clip || clicks) report.issues.push({ kind: 'audio-session', text: `NaN=${nan}, clips=${clip}, clicks=${clicks}` });
  }
  await collectRejections(page, report.issues);
});
