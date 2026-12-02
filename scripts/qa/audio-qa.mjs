import { collectRejections, integer, observePage, options, run } from './common.mjs';

const opts = options();
opts.browserMode = 'smoke';
await run('audio-qa', opts, async ({ browser, url, report }) => {
  const page = await browser.newPage();
  await observePage(page, report.issues, report.notes);
  await page.goto(new URL('audio-lab.html', url).href);
  await page.waitForFunction(() => window.audioLab, null, { timeout: 30_000 });
  const rows = await page.evaluate(() => window.audioLab.runAll());
  const expected = integer(opts.expected, 68, 'expected cases');
  report.result = { expected, count: rows.length, rows, session: null };
  if (rows.length !== expected) report.issues.push({ kind: 'audio-cases', text: `Expected ${expected} cases; found ${rows.length}` });
  for (const row of rows) {
    const hardcut = row.name === 'selftest.hardcut';
    if (row.nan || row.clip || (hardcut ? row.clicks === 0 : row.clicks > 0)) {
      report.issues.push({ kind: 'audio-metric', text: `${row.name}: NaN=${row.nan}, clips=${row.clip}, clicks=${row.clicks}` });
    }
  }
  if (opts.session) {
    const session = await page.evaluate(() => window.audioLab.runSession());
    report.result.session = session;
    const { nan, clip, clicks } = session.metrics;
    if (nan || clip || clicks) report.issues.push({ kind: 'audio-session', text: `NaN=${nan}, clips=${clip}, clicks=${clicks}` });
  }
  await collectRejections(page, report.issues);
});
