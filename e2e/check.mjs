// Browser check: node e2e/check.mjs <url> [screenshot dir]. Uses installed Chrome.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
const [url, shots] = process.argv.slice(2);
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const cell = (p, label) => p.locator('#right tr', { has: p.locator('th', { hasText: new RegExp(`^${label}`) }) }).first().locator('td').innerText();
const first = async (p, label) => parseFloat(await cell(p, label));
const settle = (p) => p.waitForTimeout(700);
const shot = (p, n) => shots && p.screenshot({ path: `${shots}/${n}.png` });
const tests = {
  async presets(p) {
    for (const ax of ['Rear', 'Front']) {
      await p.getByRole('tab', { name: `${ax} axle` }).click(); await settle(p);
      console.log(`--- ${ax}\n` + (await p.locator('#right').innerText()));
      await shot(p, `preset-${ax}`);
      assert(await first(p, 'Bump') > 10); assert(await first(p, 'Roll, left') > 1);
      for (const b of ['4-link preset', '3-link + panhard']) {
        await p.getByRole('button', { name: b }).click(); await settle(p);
        console.log(ax, b, 'bump', await cell(p, 'Bump'), '| droop', await cell(p, 'Droop'), '| roll', await cell(p, 'Roll, left'), '|', await p.locator('.alert').allInnerTexts());
      }
    }
  },
  async editing(p) {
    await p.locator('.links button').first().click();
    const len = p.getByLabel('Length between joints, mm'), old = Number(await len.inputValue());
    await len.fill(String(old + 10)); await len.press('Enter'); await settle(p);
    assert.equal(Number(await p.getByLabel('Length between joints, mm').inputValue()), old + 10);
    const mis = p.getByLabel('Misalignment limit, °').first(), before = await first(p, 'Roll, left');
    await mis.fill('2'); await mis.press('Enter'); await settle(p);
    const after = await first(p, 'Roll, left');
    assert(after < before, `${after} < ${before}`);
    assert.match(await cell(p, 'Roll, left'), /misalignment limit/);
    await p.getByRole('button', { name: 'Undo' }).click(); await settle(p);
    assert.equal(await first(p, 'Roll, left'), before);
    await p.reload(); await settle(p);
    assert.match(await p.locator('.links').innerText(), new RegExp(`${Math.round(old + 10)} mm`));
    await p.locator('.links button').first().click();
    await p.getByRole('button', { name: 'Delete' }).click(); await settle(p);
    assert.match(await p.locator('.alert').first().innerText(), /loose/);
  },
  async gizmo(p) {
    await p.locator('.links button').first().click();
    await p.getByRole('button', { name: 'Side', exact: true }).click();
    await p.getByRole('button', { name: 'Move in 3D' }).first().click(); await settle(p);
    await shot(p, 'gizmo');
    const up = p.locator('.xyz input').nth(2), z0 = Number(await up.inputValue());
    // Project the frame joint in the side view (camera on +y looking along -y, 40 degree lens).
    const box = await p.locator('#view canvas').boundingBox();
    const [x, y, z] = await Promise.all([0, 1, 2].map(async (i) => Number(await p.locator('.xyz input').nth(i).inputValue())));
    const r = 2900 * Math.max(1, 1.3 / (box.width / box.height)), k = box.height / 2 / Math.tan(Math.PI / 9) / (r - y);
    const sx = box.x + box.width / 2 - (x + 1730) * k, sy = box.y + box.height / 2 - (z + 60) * k;
    let moved = false;
    for (const d of [35, 50, 65, 25, 80]) {
      await p.mouse.move(sx, sy - d); await p.mouse.down(); await p.mouse.move(sx, sy - d - 20, { steps: 4 }); await p.mouse.up(); await settle(p);
      if (Number(await up.inputValue()) !== z0) { moved = true; break; }
    }
    assert(moved, 'dragging the arrow moved the joint');
    console.log('gizmo z', z0, '->', await up.inputValue());
  },
  async placing(p) {
    await p.getByRole('button', { name: 'Top', exact: true }).click();
    await p.getByRole('button', { name: 'Add link' }).click();
    const n = await p.locator('.links button').count(), b = await p.locator('#view canvas').boundingBox();
    const scan = async (done) => {
      for (let i = 2; i < 38; i++) for (let j = 3; j < 38; j++) {
        if ((i * 7 + j) % 3) continue;
        await p.mouse.click(b.x + b.width * i / 40, b.y + 45 + (b.height - 90) * j / 40);
        if (await done()) return;
      }
      assert.fail('no surface hit');
    };
    await scan(async () => /axle where/.test(await p.locator('#hint').innerText()));
    await scan(async () => !(await p.locator('#hint').isVisible()));
    await settle(p);
    assert.equal(await p.locator('.links button').count(), n + 1);
    assert.match((await p.locator('.alert').allInnerTexts()).join(), /Over-constrained|do not fit|limit/);
  },
  async sharing(p, ctx) {
    await p.locator('.links button').first().click();
    const name = p.getByLabel('Link name'); await name.fill('<img src=x onerror=alert(1)> ąę'); await name.press('Enter'); await settle(p);
    await ctx.grantPermissions(['clipboard-read', 'clipboard-write']);
    await p.getByRole('button', { name: 'Copy link' }).click();
    const link = await p.evaluate(() => navigator.clipboard.readText());
    assert.match(link, /#s=/);
    await p.evaluate(() => localStorage.clear());
    await p.goto('about:blank'); await p.goto(link); await settle(p);
    assert.match(await p.locator('.links').innerText(), /<img src=x onerror=alert\(1\)> ąę/);
    await p.goto('about:blank'); await p.goto(url + '#s=garbage'); await settle(p);
    assert.match(await p.locator('#toast').innerText(), /damaged/);
  },
  async motion(p) {
    const c = p.locator('.mapbox canvas'), b = await c.boundingBox();
    await c.click({ position: { x: b.width * 0.6, y: b.height * 0.4 } });
    assert.notEqual(await p.getByLabel('Axle roll', { exact: true }).inputValue(), '0');
    await settle(p); await shot(p, 'posed');
    await p.getByRole('button', { name: 'Play range' }).click(); await p.waitForTimeout(900);
    const a = await p.getByLabel('Axle height', { exact: true }).inputValue(); await p.waitForTimeout(400);
    assert.notEqual(await p.getByLabel('Axle height', { exact: true }).inputValue(), a);
    await p.getByRole('button', { name: 'Stop' }).click();
    await p.locator('summary', { hasText: 'Dimensions' }).click();
    const w = p.getByLabel(/Wheelbase/); await w.fill('2200'); await w.press('Enter'); await settle(p);
    assert(await first(p, 'Bump') > 10);
    await shot(p, 'dimensions');
  },
  async narrow(p) {
    await p.setViewportSize({ width: 390, height: 800 }); await settle(p); await shot(p, 'narrow');
    assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scroll');
  },
};
const results = await Promise.all(Object.entries(tests).map(async ([name, fn]) => {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } }), p = await ctx.newPage(), errs = [];
  p.setDefaultTimeout(15000);
  p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => m.type() === 'error' && errs.push(m.text()));
  try { await p.goto(url); await p.locator('#right th').first().waitFor(); await settle(p); await fn(p, ctx); assert.deepEqual(errs, []); return `PASS ${name}`; }
  catch (e) { await shot(p, `fail-${name}`); return `FAIL ${name}: ${e.message} ${errs.join(' | ')}`; }
}));
console.log(results.join('\n')); await browser.close();
process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
