// SPDX-License-Identifier: GPL-3.0-or-later
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {createHash} = require('node:crypto');
const {chromium, webkit} = require(process.env.MIEMIE_PLAYWRIGHT || 'playwright');

const origin = process.env.MIEMIE_LIFECYCLE_HOST;
if (!/^http:\/\/127\.0\.0\.1:(48962|48967)$/.test(origin || '')) throw Error('Use an isolated lifecycle host on 48962 or 48967.');
const engine = process.env.MIEMIE_BROWSER === 'chromium' ? chromium : webkit;
const presetId = 'miemie.preset-manager';
function load(path) {
  const bytes = readFileSync(path), script = JSON.parse(bytes);
  return {script:{...script, enabled:true}, sha:createHash('sha256').update(bytes).digest('hex')};
}
const [hub, preset, oldHub, baseline] = process.argv.slice(2).map(load);
if (!hub || !preset || !oldHub) throw Error('Usage: node tests/hub-notice-lifecycle-realhost.cjs HUB PRESET OLD_HUB [BASELINE_PRESET]');
const output = {engine:engine.name(), host:origin, sha:{hub:hub.sha, preset:preset.sha, oldHub:oldHub.sha, baseline:baseline?.sha}, cases:[]};
const panel = '.miemie-pm[aria-label="咩咩预设管理"]';
const standalone = '[data-miemie-preset-manager-standalone]';

async function run() {
  const browser = await engine.launch();
  const mobile = engine === webkit;
  const context = await browser.newContext({locale:'zh-CN', viewport:mobile ? {width:390,height:844} : {width:1280,height:900}, isMobile:mobile, hasTouch:mobile});
  await context.route('**/*', route => {
    const url = route.request().url();
    return [origin+'/', 'blob:'+origin+'/', 'data:'].some(prefix => url.startsWith(prefix)) ? route.continue() : route.abort();
  });
  const page = await context.newPage(), errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const hostReady = () => page.waitForFunction(() => window.TavernHelper && window.SillyTavern && !document.querySelector('.splash-screen'));
  const set = async (...entries) => {
    await page.evaluate(({origin, scripts}) => {
      if (location.origin !== origin) throw Error('Unexpected host');
      TavernHelper.replaceScriptTrees(scripts, {type:'global'});
    }, {origin, scripts:entries.map(entry => entry.script)});
  };
  const diskMatches = expected => page.waitForFunction(async ({origin, expected}) => {
    if (location.origin !== origin) throw Error('Unexpected host');
    const context = SillyTavern.getContext();
    const response = await fetch('/api/settings/get', {method:'POST',headers:context.getRequestHeaders(),body:'{}'});
    if (!response.ok) return false;
    const settings = JSON.parse((await response.json()).settings);
    const rows = settings.extension_settings?.tavern_helper?.script?.scripts ?? [];
    return rows.length === expected.length &&
      expected.every(item => rows.some(row => row.id === item.id && row.content === item.content && row.enabled));
  }, {origin, expected:expected.map(entry => entry.script)}, {timeout:15000});
  const state = expected => page.waitForFunction(({presetId, expected}) =>
    window.__MieMieHub?.extensions.get(presetId)?.state === expected, {presetId, expected});
  const noPresetFrame = artifact => page.waitForFunction(id =>
    ![...document.querySelectorAll('iframe')].some(frame => frame.id.startsWith('TH-script--') && frame.id.endsWith('--'+id)), artifact.script.id);
  const cleanScript = () => page.waitForFunction(({panel,standalone}) =>
    !window.__MieMiePresetManagerSource && !document.querySelector(panel) && !document.querySelector(standalone), {panel,standalone}, {timeout:6000});
  const cleanHub = async () => {
    try {
      await page.waitForFunction(() => !window.__MieMieHub && !window.__MieMieHubDisposal, null, {timeout:18000});
    } catch (error) {
      output.hubResidue = await page.evaluate(() => ({active:Boolean(window.__MieMieHub),
        disposal:Boolean(window.__MieMieHubDisposal), frameIds:[...document.querySelectorAll('iframe')].map(frame => frame.id),
        runtime:window.__MieMieHub?.extensions.get('miemie.preset-manager')?.state,
        source:window.__MieMiePresetManagerSource?.disposed}));
      throw error;
    }
  };
  const requirePanel = () => page.locator(panel).waitFor({state:'attached'});
  const requireStandalone = () => page.locator(standalone).waitFor({state:'visible'});
  const provided = () => page.evaluate(id => window.__MieMieHub?.extensions.get(id) || null, presetId);
  let canClean = false;
  try {
    await page.goto(origin);
    await hostReady();
    assert.deepEqual(await page.evaluate(() => TavernHelper.getScriptTrees({type:'global'})), []);
    await diskMatches([]);
    canClean = true;
    if (baseline) {
      await set(hub, baseline);
      await state('enabled');
      await set(hub);
      await noPresetFrame(baseline);
      await page.waitForTimeout(1800);
      const residue = await page.evaluate(selector => {
        const source = window.__MieMiePresetManagerSource;
        return {retained:Boolean(source), disposed:source?.disposed ?? false, panels:document.querySelectorAll(selector).length};
      }, panel);
      output.cases.push({name:'baseline physical removal observation',...residue});
      await set();
      await noPresetFrame(hub);
      await diskMatches([]);
      await page.reload();
      await hostReady();
    }
    await set(hub);
    await page.waitForFunction(() => window.__MieMieHub?.version === '2027.1.0');
    await set(hub,preset);
    await state('enabled');
    await requirePanel();
    await diskMatches([hub,preset]);
    assert.equal((await provided()).manifest.version,'2027.1.0');
    assert.equal(await page.locator(standalone).count(),0);
    await page.evaluate(async id => {
      const result = await __MieMieHub.extensions.disable(id);
      if (!result.ok) throw Error(result.error);
    }, presetId);
    await state('disabled');
    await page.locator(panel).waitFor({state:'detached'});
    assert.equal(await page.locator(standalone).count(),0);
    await set(preset);
    await cleanHub();
    assert.equal(await page.locator(standalone).count(),0);
    await set(preset,hub);
    await state('disabled');
    assert.equal(await page.locator(panel).count(),0);
    await page.evaluate(async id => {
      const result = await __MieMieHub.extensions.enable(id);
      if (!result.ok) throw Error(result.error);
    }, presetId);
    await state('enabled');
    await requirePanel();
    output.cases.push({name:'Hub-first registration, disable, Hub stop, disabled ready, explicit re-enable'});
    await set(hub);
    await noPresetFrame(preset);
    await cleanScript();
    await page.waitForFunction(id => !window.__MieMieHub?.extensions.get(id), presetId);
    await diskMatches([hub]);
    await set(hub,preset);
    await state('enabled');
    await requirePanel();
    output.cases.push({name:'real Helper removal and fresh registration without browser reload'});
    await page.evaluate(() => {window.__lifecyclePanel = document.querySelector('.miemie-pm[aria-label="咩咩预设管理"]');});
    await set(preset);
    await cleanHub();
    await requireStandalone();
    assert.equal(await page.evaluate(() => window.__lifecyclePanel === document.querySelector('.miemie-pm[aria-label="咩咩预设管理"]')),true);
    await set(preset,oldHub);
    await page.waitForFunction(() => window.__MieMieHub?.version === '1.1.1');
    await state('enabled');
    await requirePanel();
    assert.equal(await page.evaluate(() => window.__lifecyclePanel === document.querySelector('.miemie-pm[aria-label="咩咩预设管理"]')),true);
    await set(preset);
    await cleanHub();
    await requireStandalone();
    await set(preset,hub);
    await state('enabled');
    assert.equal(await page.evaluate(() => window.__lifecyclePanel === document.querySelector('.miemie-pm[aria-label="咩咩预设管理"]')),true);
    output.cases.push({name:'Preset-first adoption, old API2, and repeated Hub hot handoff retain one panel'});
    await diskMatches([preset,hub]);
    await page.reload();
    await hostReady();
    await state('enabled');
    await requirePanel();
    assert.equal(await page.locator(panel).count(),1);
    await diskMatches([preset,hub]);
    output.cases.push({name:'browser reload with one restored Runtime and exact persisted JSON'});
    assert.deepEqual(errors, []);
  } catch (error) {
    output.failure = error.message;
    throw error;
  } finally {
    try {
      if (canClean) {
        await set();
        await diskMatches([]);
        output.diskCleanup = true;
        await noPresetFrame(preset);
        await cleanScript();
        await cleanHub();
        output.cleanup = true;
      }
    } finally {
      output.errors = errors;
      console.log(JSON.stringify(output,null,2));
      await browser.close();
    }
  }
}
run().catch(error => {console.error(error.stack);process.exitCode=1;});
