// Browser check: node e2e/check.mjs <url> [screenshot dir]. Uses installed Chrome.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
const [url, shots] = process.argv.slice(2);
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const cell = (p, label) => p.locator('#right tr', { has: p.locator('th', { hasText: new RegExp(`^${label}`) }) }).first().locator('td').innerText();
const first = async (p, label) => parseFloat((await cell(p, label)).replace(',', '.'));
const settle = (p) => p.waitForTimeout(700);
const shot = (p, n) => shots && p.screenshot({ path: `${shots}/${n}.png` });
const tests = {
  async presets(p) {
    for (const ax of ['Tylny', 'Przedni']) {
      await p.getByRole('tab', { name: `${ax} most` }).click(); await settle(p);
      console.log(`--- ${ax}\n` + (await p.locator('#right').innerText()));
      await shot(p, `preset-${ax}`);
      assert(await first(p, 'Ugięcie') > 10); assert(await first(p, 'Przechył, lewe') > 1);
      for (const b of ['Układ 4-link', '3-link + Panhard']) {
        await p.getByRole('button', { name: b }).click(); await settle(p);
        console.log(ax, b, 'bump', await cell(p, 'Ugięcie'), '| droop', await cell(p, 'Odbicie'), '| roll', await cell(p, 'Przechył, lewe'), '|', await p.locator('.alert').allInnerTexts());
      }
    }
  },
  async editing(p) {
    await p.locator('.links button').first().click();
    const len = p.getByLabel('Długość między przegubami, mm'), old = Number(await len.inputValue());
    await len.fill(String(old + 10)); await len.press('Enter'); await settle(p);
    assert.equal(Number(await p.getByLabel('Długość między przegubami, mm').inputValue()), old + 10);
    const mis = p.getByLabel('Limit wychylenia, °').first(), before = await first(p, 'Przechył, lewe');
    await mis.fill('2'); await mis.press('Enter'); await settle(p);
    const after = await first(p, 'Przechył, lewe');
    assert(after < before, `${after} < ${before}`);
    assert.match(await cell(p, 'Przechył, lewe'), /limit wychylenia/);
    await p.getByRole('button', { name: 'Cofnij' }).click(); await settle(p);
    assert.equal(await first(p, 'Przechył, lewe'), before);
    await p.reload(); await settle(p);
    assert.match(await p.locator('.links').innerText(), new RegExp(`${Math.round(old + 10)} mm`));
    await p.locator('.links button').first().click();
    await p.getByRole('button', { name: 'Usuń' }).click(); await settle(p);
    assert.match(await p.locator('.alert').first().innerText(), /luźny/);
  },
  async gizmo(p) {
    await p.locator('.links button').first().click();
    await p.getByRole('button', { name: 'Z boku', exact: true }).click();
    await p.getByRole('button', { name: 'Przesuń w 3D' }).first().click(); await settle(p);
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
    await p.getByRole('button', { name: 'Z góry', exact: true }).click();
    await p.getByRole('button', { name: 'Dodaj wahacz' }).click();
    const n = await p.locator('.links button').count(), b = await p.locator('#view canvas').boundingBox();
    const scan = async (done) => {
      for (let i = 2; i < 38; i++) for (let j = 3; j < 38; j++) {
        if ((i * 7 + j) % 3) continue;
        await p.mouse.click(b.x + b.width * i / 40, b.y + 45 + (b.height - 90) * j / 40);
        if (await done()) return;
      }
      assert.fail('no surface hit');
    };
    await scan(async () => /Teraz kliknij/.test(await p.locator('#hint').innerText()));
    await scan(async () => !(await p.locator('#hint').isVisible()));
    await settle(p);
    assert.equal(await p.locator('.links button').count(), n + 1);
    assert.match((await p.locator('.alert').allInnerTexts()).join(), /przesztywniony|nie pasują|Limit/);
  },
  async sharing(p, ctx) {
    await p.locator('.links button').first().click();
    const name = p.getByLabel('Nazwa wahacza'); await name.fill('<img src=x onerror=alert(1)> ąę'); await name.press('Enter'); await settle(p);
    await ctx.grantPermissions(['clipboard-read', 'clipboard-write']);
    await p.getByRole('button', { name: 'Kopiuj link' }).click();
    const link = await p.evaluate(() => navigator.clipboard.readText());
    assert.match(link, /#s=/);
    await p.evaluate(() => localStorage.clear());
    await p.goto('about:blank'); await p.goto(link); await settle(p);
    assert.match(await p.locator('.links').innerText(), /<img src=x onerror=alert\(1\)> ąę/);
    await p.goto('about:blank'); await p.goto(url + '#s=garbage'); await settle(p);
    assert.match(await p.locator('#toast').innerText(), /uszkodzony/);
  },
  async motion(p) {
    const c = p.locator('.mapbox canvas'), b = await c.boundingBox();
    await c.click({ position: { x: b.width * 0.6, y: b.height * 0.4 } });
    assert.notEqual(await p.getByLabel('Przechył mostu', { exact: true }).inputValue(), '0');
    await settle(p); await shot(p, 'posed');
    await p.getByRole('button', { name: 'Pokaż ruch' }).click(); 
    const seen = new Set();
    for (let i = 0; i < 8; i++) { await p.waitForTimeout(150); seen.add(await p.getByLabel('Wysokość mostu', { exact: true }).inputValue()); }
    assert(seen.size > 2, 'the axle moves while playing');
    await p.getByRole('button', { name: 'Zatrzymaj' }).click();
    await p.locator('summary', { hasText: 'Wymiary' }).click();
    const w = p.getByLabel(/Rozstaw osi/); await w.fill('2200'); await w.press('Enter'); await settle(p);
    assert(await first(p, 'Ugięcie') > 10);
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
