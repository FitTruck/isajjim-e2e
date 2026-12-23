// Standalone local check. The study runs without the Compose stack or a backend.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from '@playwright/test';

const folder = resolve(process.argv[2] ?? '../Isajjim-Frontend/dist/packing-study');
// expm1 can differ in the last bit across Node and Chromium. Compare all counts exactly.
const readReport = text => JSON.parse(text, (key, value) => key === 'upper95' ? Number(value.toFixed(12)) : value);
const browser = await chromium.launch();
try {
  const context = await browser.newContext({ offline: true, acceptDownloads: true });
  const page = await context.newPage();
  const errors = [];
  page.setDefaultTimeout(8000);
  page.on('pageerror', e => errors.push(e.message));
  page.on('request', request => {
    if (/^https?:/.test(request.url())) errors.push(request.url());
  });
  const node = id => page.locator('#' + id);
  const text = id => node(id).textContent();
  const download = async id => {
    const [file] = await Promise.all([page.waitForEvent('download'), node(id).click()]);
    return (await readFile(await file.path(), 'utf8')).replace(/^\uFEFF/, '');
  };
  const upload = csv => node('file').setInputFiles({
    name: 'study.csv', mimeType: 'text/csv', buffer: Buffer.from(csv),
  });

  await page.goto(pathToFileURL(join(folder, 'index.html')).href);
  await node('rateLine').locator('strong').waitFor();
  const initial = await text('rateLine');
  const initialCategory = await node('category').inputValue();
  const initialBox = await node('box').inputValue();
  const cohorts = ['confirm', 'forward', 'experiment'];
  for (const key of cohorts) {
    if (!(await node(key).isVisible())) continue;
    await node(key).click();
    const reportFile = (key === 'experiment' ? 'first' : key) + '-summary.json';
    const report = readReport(await readFile(join(folder, reportFile), 'utf8'));
    assert.deepEqual(readReport(await download('save')), report);
    for (const group of report.groups) {
      await node('category').selectOption(group.category);
      await node('box').selectOption(group.box);
      const stat = group.bands.all.upper;
      if (stat) assert.equal(await node('rateLine').locator('strong').textContent(), (stat.shortRate * 100).toFixed(1) + '%');
      assert.equal(await node('balanced').isVisible(), Boolean(group.rounding && group.leastWithLarge));
      if (!group.rounding) continue;
      if (group.leastWithLarge) {
        const { meanReserve, shortRate, largeRate } = group.leastWithLarge;
        const figures = await text('balancedFigures');
        assert.ok(figures.includes(meanReserve.toFixed(2) + '개'));
        assert.ok(figures.includes('전체 부족률 ' + (shortRate * 100).toFixed(1) + '%'));
        assert.ok(figures.includes('4개 이상 부족률 ' + (largeRate * 100).toFixed(1) + '%'));
      }
      await node('expected').fill('2');
      await node('fill').fill('20');
      assert.match(await text('amountExample'), /1\.20/);
      const table = node('alternatives').locator('tbody tr');
      assert.equal(await table.first().locator('td').nth(1).textContent(), (2 + group.reserve) + '개');
      assert.equal(await node('alternatives').locator('tr.least').count(), group.leastObserved ? 1 : 0);
      assert.equal(await node('tierExplain').isVisible(), Boolean(group.tiered));
      if (group.tiered) {
        assert.equal(await table.last().locator('td').nth(1).textContent(), '2개');
        await node('expected').fill('4');
        await node('fill').fill('95');
        assert.equal(await table.last().locator('td').nth(1).textContent(), '6개');
      }
    }
  }
  await node('example').click();
  for (const category of ['clothes', 'books', 'dishes', 'home']) {
    await node('category').selectOption(category);
    for (const box of ['BOX_5', 'DAN_PLASTIC_BOX_5']) {
      await node('box').selectOption(box);
      assert.match(await text('total'), /^\d+$/);
    }
  }
  await node('caseStudy').locator('summary').click();
  const counts = () => node('caseTable').locator('tbody td:nth-child(2),tbody td:nth-child(3)').allTextContents();
  assert.deepEqual(await counts(), ['1개', '2개', '1개', '2개']);
  await node('caseItem').selectOption('dishes');
  assert.deepEqual(await counts(), ['2개', '3개', '3개', '6개']);

  const header = (await download('template')).trim();
  const calibration = Array.from({ length: 10 }, (_, i) =>
    `measured,calibration,c${i},s${i},front,books,BOX_5,4,3`);
  const csv = [header, ...calibration, 'measured,test,a,t1,front,books,BOX_5,4,3',
    'measured,test,b,t2,front,books,BOX_5,3,'].join('\r\n');
  await upload(csv.replace('a,t1,', 'a,s0,'));
  await node('error').waitFor();
  assert.ok(await node('save').isDisabled());
  await upload(csv);
  await node('results').waitFor();
  assert.equal(await text('reserve'), '1개');
  assert.match(await text('risk'), /50\.0%/);
  await node('target').selectOption('5');
  assert.equal(await text('total'), '보류');
  await node('target').selectOption('10');
  await page.locator('#source button:visible').first().click();
  await node('category').selectOption(initialCategory);
  await node('box').selectOption(initialBox);
  assert.equal(await text('rateLine'), initial);
  if (await node('rounding').isVisible()) await page.locator('.limits summary').click();
  for (const width of [1440, 1024, 820, 768, 600, 390, 360, 320]) {
    await page.setViewportSize({ width, height: 960 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'overflow at ' + width);
    assert.ok(await page.locator('.formula').evaluate(el => el.scrollWidth <= el.clientWidth), 'counter overflow at ' + width);
  }
  assert.deepEqual(errors, []);
  console.log('Offline packing study passed at 8 viewport widths.');
} finally {
  await browser.close();
}
