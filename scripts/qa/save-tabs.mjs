import assert from 'node:assert/strict';
import { join } from 'node:path';
import { collectRejections, observePage, options, run } from './common.mjs';
import { collectButton, museumButton, openButton, sellButton, state, waitAppraisal } from './flow.mjs';

const opts = options();
const profile = opts.profile ?? 'touch';
assert.ok(['touch','desktop'].includes(profile), 'Expected --profile touch or desktop');
const touch = profile === 'touch';
const press = locator => touch ? locator.tap() : locator.click();
const notice = '本页进度仅保留在当前会话';
const saveKeys = ['pocketcosmos.save', 'pocketcosmos.save.a', 'pocketcosmos.save.b', 'pocketcosmos.save.corrupt'];
const saved = (page) => page.evaluate(() => JSON.parse(window.__pc.game.exportSave()).data);
const disk = (page) => page.evaluate((keys) => keys.map((key) => localStorage.getItem(key)), saveKeys);

async function ready(page) {
  await page.waitForFunction(() => window.__pc && document.body.classList.contains('ready'), null, { timeout: 90_000 });
  await page.locator('#loader').waitFor({ state: 'detached' });
  await state(page, 'observatory');
}

async function settings(page) {
  await press(page.getByRole('button', { name: '设置', exact: true }));
  return page.getByRole('dialog', { name: '设置' });
}

await run('save-tabs', opts, async ({ browser, report, out, url }) => {
  const context = await browser.newContext({ viewport: touch ? { width: 390, height: 844 } : { width: 1440, height: 900 }, isMobile: touch, hasTouch: touch });
  await context.addInitScript(() => {
    if (!localStorage.getItem('pocketcosmos.settings')) {
      localStorage.setItem('pocketcosmos.settings', JSON.stringify({ quickShows: true }));
    }
  });
  const pages = await Promise.all([context.newPage(), context.newPage()]);
  const start = new URL(url);
  start.searchParams.set('quality', 'low');
  const result = report.result = { profile };
  try {
    await Promise.all(pages.map((page) => observePage(page, report.issues, report.notes)));
    await Promise.all(pages.map((page) => page.goto(start.href).then(() => ready(page))));
    const roles = await Promise.all(pages.map((page) => page.evaluate(() => window.__pc.game.saveReadOnly)));
    assert.equal(roles.filter((readOnly) => readOnly === true).length, 1, 'Two simultaneous launches have exactly one reader');
    const reader = pages[roles.indexOf(true)];
    const writer = pages[roles.indexOf(false)];
    assert.ok(writer, 'One of the two pages owns the save');
    await reader.getByRole('status').filter({ hasText: notice }).waitFor({ state: 'visible' });
    result.singleWriterOnSimultaneousStart = true;

    await writer.bringToFront();
    await press(openButton(writer));
    await waitAppraisal(writer);
    await writer.evaluate(() => {
      const original = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (key === 'pocketcosmos.save.a' || key === 'pocketcosmos.save.b') {
          throw new DOMException('QA quota', 'QuotaExceededError');
        }
        return original.call(this, key, value);
      };
      window.__restoreWrites = () => { Storage.prototype.setItem = original; };
    });
    await press(collectButton(writer));
    await state(writer, 'museum');
    const warning = writer.getByRole('status').filter({ hasText: '进度未保存' });
    await warning.waitFor();
    await writer.screenshot({ path: join(out, 'unsaved.png'), animations: 'disabled' });
    const retry = warning.getByRole('button', { name: '重试保存' });
    await press(retry);
    assert.ok(await warning.isVisible(), 'The warning survives another failed write');
    const [emergency] = await Promise.all([
      writer.waitForEvent('download'), press(warning.getByRole('button', { name: '导出备份' })),
    ]);
    const pieces = [];
    for await (const piece of await emergency.createReadStream()) pieces.push(piece);
    assert.deepEqual(JSON.parse(Buffer.concat(pieces).toString('utf8')).data, await saved(writer));
    await writer.evaluate(() => window.__restoreWrites());
    await press(retry);
    await warning.waitFor({ state: 'detached' });
    result.failedWriteExportAndRetry = true;
    await press(writer.locator('.museum-bar .back-link'));
    await state(writer, 'observatory');
    const kept = await saved(writer);
    assert.equal(kept.collection.length, 1);
    const shared = await disk(writer);

    await reader.bringToFront();
    await reader.reload();
    await ready(reader);
    assert.deepEqual(await saved(reader), kept, 'The second page starts from the latest saved progress');
    await press(openButton(reader));
    await waitAppraisal(reader);
    await press(sellButton(reader));
    await state(reader, 'observatory');
    const session = await saved(reader);
    assert.ok(session.balance > kept.balance, 'A second tab can continue its temporary session');
    assert.deepEqual(await disk(reader), shared, 'Playing in a reader tab cannot change the shared save');

    await press(museumButton(reader));
    await state(reader, 'museum');
    await reader.locator('.museum-bar').getByRole('status').filter({ hasText: notice }).waitFor({ state: 'visible' });
    await reader.screenshot({ path: join(out, 'reader-museum.png') });
    await press(reader.locator('.museum-bar .back-link'));
    await state(reader, 'observatory');
    const readSettings = await settings(reader);
    assert.equal(await readSettings.getByRole('button', { name: '导入', exact: true }).isDisabled(), true);
    assert.equal(await readSettings.getByRole('button', { name: '重新开始', exact: true }).isDisabled(), true);
    const [backup] = await Promise.all([
      reader.waitForEvent('download'),
      press(readSettings.getByRole('button', { name: '导出', exact: true })),
    ]);
    const chunks = [];
    for await (const chunk of await backup.createReadStream()) chunks.push(chunk);
    assert.deepEqual(JSON.parse(Buffer.concat(chunks).toString('utf8')).data, session);
    await reader.screenshot({ path: join(out, 'reader-settings.png') });
    result.readerPreservesAndExports = true;

    await writer.bringToFront();
    const writeSettings = await settings(writer);
    const replacement = { ...kept, balance: kept.balance + 123 };
    await writeSettings.locator('input[type=file]').setInputFiles({
      name: 'save-tabs.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(replacement)),
    });
    const preview = writer.getByRole('dialog', { name: '导入存档' });
    await preview.waitFor();
    assert.equal(await writer.locator('.sheet').count(), 1, 'Only the comparison remains on screen');
    assert.deepEqual(await preview.locator('tr').filter({ hasText: '星尘' }).locator('td').allTextContents(),
      [String(kept.balance), String(replacement.balance)]);
    await writer.screenshot({ path: join(out, 'import-preview.png') });
    await Promise.all([
      writer.waitForEvent('framenavigated', { predicate: (frame) => frame === writer.mainFrame() }),
      press(writer.getByRole('button', { name: '确认导入', exact: true })),
    ]);
    await ready(writer);
    assert.equal(await writer.evaluate(() => window.__pc.game.saveReadOnly), false, 'Reload after import reacquires the lock');
    assert.equal((await saved(writer)).balance, replacement.balance);
    result.writerImportAndReload = true;

    await writer.close();
    await reader.reload();
    await ready(reader);
    const reloaded = await saved(reader);
    assert.equal(await reader.evaluate(() => window.__pc.game.saveReadOnly), false, 'Reload after the other tab closes grants the lock');
    assert.equal(reloaded.balance, replacement.balance);
    assert.deepEqual(reloaded.collection, kept.collection);
    const reset = await settings(reader);
    await press(reset.getByRole('button', { name: '重新开始', exact: true }));
    await Promise.all([
      reader.waitForEvent('framenavigated', { predicate: (frame) => frame === reader.mainFrame() }),
      press(reset.getByRole('button', { name: '再点一次清空', exact: true })),
    ]);
    await ready(reader);
    assert.equal(await reader.evaluate(() => window.__pc.game.saveReadOnly), false);
    assert.equal((await saved(reader)).collection.length, 0);
    result.handoffAndReset = true;
    await collectRejections(reader, report.issues);
  } finally {
    await context.close();
  }
});
