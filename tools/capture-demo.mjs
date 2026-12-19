// Run only against the temporary server started by the offline demo workflow.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { PNG } from 'pngjs';
import gifenc from 'gifenc';

const { GIFEncoder, quantize, applyPalette } = gifenc;
const origin = 'http://127.0.0.1:8765';
const runs = JSON.parse(readFileSync('demo/trace.json', 'utf8'));
assert.deepEqual(runs.map(r => r.calls), [10, 18]);
assert.equal(runs[0].minutes, runs[1].minutes);
const question = runs[1].minutes.split('问题：')[1].split('\n')[0];
assert.ok(question.startsWith('【离线演示】'));

const browser = await chromium.launch({ channel: 'chrome' });
try {
  const page = await browser.newPage({
    viewport: { width: 1216, height: 800 }, locale: 'zh-CN', reducedMotion: 'reduce'
  });
  page.setDefaultTimeout(20000);
  await page.route('**/*', route =>
    new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  const gif = GIFEncoder();
  async function frame(delay, name) {
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(350);
    const png = await page.screenshot({ animations: 'disabled' });
    if (name) writeFileSync('demo/' + name + '.png', png);
    const { width, height, data } = PNG.sync.read(png);
    const palette = quantize(data, 256);
    gif.writeFrame(applyPalette(data, palette), width, height, { palette, delay });
  }
  await page.goto(origin, { waitUntil: 'networkidle' });
  await frame(1500, 'home');
  await page.locator('.nav-new').click();
  await page.fill('#question', question);
  await page.locator('#btn-start').scrollIntoViewIfNeeded();
  assert.equal(await page.locator('.demo-hint:visible').count(), 1);
  assert.equal(await page.locator('.r-hint:visible').count(), 0);
  await frame(2000, 'question');
  await page.click('#btn-start');
  const pick = page.locator('#ask-body').getByRole('button', { name: 'n1', exact: true });
  await page.waitForSelector('#ask-overlay:not(.hidden)');
  await pick.hover();
  await frame(2600, 'select');
  await pick.click();
  await page.waitForFunction(() => document.querySelector('#timeline').innerText.includes('P6'));
  await frame(2200, 'revision');
  await page.waitForSelector('#status-chip.completed');
  await page.waitForFunction(() => document.querySelector('#digest-proposal').innerText.includes('180'));
  await page.evaluate(() => window.scrollTo(0, 0));
  assert.match(await page.innerText('#room-chip'), /R2 .*V2/);
  assert.match(await page.innerText('#roster'), /^3 .*裁定者/);
  assert.ok(await page.evaluate(() => document.querySelector('main').getBoundingClientRect().right <
    document.querySelector('.topbar').getBoundingClientRect().left));
  await frame(4500, 'session');
  gif.finish();
  writeFileSync('demo/session.gif', gif.bytes());
  const download = page.waitForEvent('download');
  await page.click('#btn-export');
  await (await download).saveAs('demo/minutes.md');
  assert.ok(readFileSync('demo/minutes.md', 'utf8').includes('180'));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => window.scrollTo(0, 0));
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth &&
    document.querySelector('.topbar').getBoundingClientRect().bottom <=
    document.querySelector('.session-head').getBoundingClientRect().top));
  await page.screenshot({ path: 'demo/mobile.png', animations: 'disabled' });

  const card = await browser.newPage({ viewport: { width: 1280, height: 640 } });
  await card.goto(pathToFileURL('tools/social-card.html').href);
  await card.evaluate(() => document.fonts.ready);
  assert.ok(await card.evaluate(() => document.querySelector('img').naturalWidth > 0));
  await card.screenshot({ path: 'demo/social.png' });
} finally {
  await browser.close();
}
