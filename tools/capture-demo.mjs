// Run only against the temporary server started by the offline demo workflow.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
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
  await frame(1500);
  await page.locator('.nav-new').click();
  await page.fill('#question', question);
  await page.locator('#btn-start').scrollIntoViewIfNeeded();
  await frame(2000);
  await page.click('#btn-start');
  const pick = page.locator('#ask-body').getByRole('button', { name: 'n1', exact: true });
  await page.waitForSelector('#ask-overlay:not(.hidden)');
  await frame(2600);
  await pick.click();
  await page.waitForSelector('#status-chip.completed');
  await page.waitForFunction(() => document.querySelector('#digest-proposal').innerText.includes('180'));
  await page.evaluate(() => window.scrollTo(0, 0));
  await frame(4500, 'session');
  gif.finish();
  writeFileSync('demo/session.gif', gif.bytes());
  const download = page.waitForEvent('download');
  await page.click('#btn-export');
  await (await download).saveAs('demo/minutes.md');
  assert.ok(readFileSync('demo/minutes.md', 'utf8').includes('180'));
} finally {
  await browser.close();
}
