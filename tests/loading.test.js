import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { loadingPlaceholder } from '../src/loading-ui.js';

const source = readFileSync(new URL('../src/lazy-trails.js', import.meta.url), 'utf8')
  .replace(/^import .*;\n/gm, '')
  .replaceAll('export ', '')
  .replace("import('./trails-ui.js')", 'loadModule()');
function fixture() {
  const assets = [],
    calls = [];
  let imports = 0;
  const context = {
    loadingPlaceholder,
    setTimeout: () => 1,
    clearTimeout() {},
    loadModule: async () => {
      imports++;
      return {
        mountTrails: () => calls.push('mount'),
        unmountTrails: () => calls.push('unmount'),
        requestTrailCompose: () => calls.push('compose'),
      };
    },
    document: {
      createElement: (tag) => ({ tag, remove() {} }),
      head: { append: (node) => assets.push(node) },
    },
  };
  vm.runInNewContext(
    source + '\nthis.api={mountTrails,unmountTrails,requestTrailCompose};',
    context,
  );
  return { api: context.api, assets, calls, imports: () => imports };
}
test('map code and assets wait until requested; leaving during loading cannot mount a stale map', async () => {
  const f = fixture();
  assert.equal(f.imports(), 0);
  assert.equal(f.assets.length, 0);
  const element = { isConnected: true, innerHTML: '' };
  const mount = f.api.mountTrails(element, {});
  assert.match(element.innerHTML, /role="status"/);
  f.api.unmountTrails();
  f.assets.forEach((node) => node.onload());
  await mount;
  assert.deepEqual(f.calls, []);
  await f.api.mountTrails(element, {});
  assert.deepEqual(f.calls, ['mount']);
  assert.equal(f.imports(), 1);
  assert.equal(f.assets.length, 2);
});
test('failed map assets offer a working retry and retain an import request', async () => {
  const f = fixture(),
    button = {};
  const element = { isConnected: true, innerHTML: '', querySelector: () => button };
  f.api.requestTrailCompose();
  const mount = f.api.mountTrails(element, {});
  f.assets[0].onerror();
  f.assets[1].onload();
  await mount;
  assert.match(element.innerHTML, /Réessayer/);
  const retry = button.onclick();
  f.assets.slice(2).forEach((node) => node.onload());
  await retry;
  assert.deepEqual(f.calls, ['compose', 'mount']);
});
test('loading placeholders expose a readable status while hiding decorative blocks', () => {
  const html = loadingPlaceholder('<Loading>', 2);
  assert.match(html, /role="status"/);
  assert.match(html, /aria-hidden="true"/);
  assert.match(html, /&lt;Loading&gt;/);
  assert.equal((html.match(/class="skeleton-card"/g) || []).length, 2);
});

test('private photos wait for visibility, load independently, and cannot survive an account change', async () => {
  const resident = readFileSync(new URL('../src/resident-app.js', import.meta.url), 'utf8');
  const images = [
    {
      isConnected: true,
      dataset: { privatePhoto: 'https://api.test/api/residents/alice/photo' },
      closest: () => true,
    },
    {
      isConnected: true,
      dataset: { privatePhoto: 'https://api.test/api/posts/one/photo' },
      closest: () => false,
    },
  ];
  const calls = [],
    observed = [],
    created = [];
  let onVisible,
    serial = 0;
  const context = {
    API_BASE: 'https://api.test',
    sessionGeneration: () => serial,
    IntersectionObserver: class {
      constructor(callback) {
        onVisible = callback;
      }
      observe(img) {
        observed.push(img);
      }
      unobserve() {}
      disconnect() {}
    },
    document: { querySelectorAll: () => images },
    request: (path) => new Promise((resolve) => calls.push({ path, resolve })),
    URL: {
      createObjectURL: () => {
        created.push('blob:photo');
        return 'blob:photo';
      },
      revokeObjectURL() {},
    },
  };
  vm.runInNewContext(
    "let user={id:'alice'},photoGeneration=0;" +
      resident.slice(
        resident.indexOf('const imageURLs ='),
        resident.indexOf('let profileDraft ='),
      ) +
      resident.slice(
        resident.indexOf('function clearPhotos()'),
        resident.indexOf('function visual('),
      ) +
      resident.slice(
        resident.indexOf('function loadPhotos()'),
        resident.indexOf('function canManage('),
      ) +
      '\nthis.api={loadPhotos,logout:()=>{user=null;clearPhotos();}};',
    context,
  );
  context.api.loadPhotos();
  assert.equal(calls.length, 1, 'profile photo starts immediately');
  assert.equal(observed.length, 1, 'offscreen post photo waits');
  context.api.loadPhotos();
  assert.equal(calls.length, 1, 'repeat rendering does not duplicate the image request');
  onVisible([{ target: images[1], isIntersecting: true }]);
  assert.equal(calls.length, 2, 'visible post can load without waiting for the profile photo');
  serial++;
  context.api.logout();
  calls.forEach(({ resolve }) => resolve({}));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(created.length, 0);
  assert.equal(images[0].src, undefined);
  assert.equal(images[1].src, undefined);
});

test('account lookups are shared only within the same session', async () => {
  const auth = readFileSync(new URL('../src/auth.js', import.meta.url), 'utf8');
  const requests = [];
  let serial = 0;
  const context = {
    sessionGeneration: () => serial,
    request: () => new Promise((resolve) => requests.push(resolve)),
  };
  vm.runInNewContext(
    auth.slice(auth.indexOf('let accountRequest =')).replace('export ', '') +
      '\nthis.account=currentAccount;',
    context,
  );
  const first = context.account();
  assert.equal(context.account(), first);
  serial++;
  const next = context.account();
  assert.notEqual(next, first);
  requests[0]({ user: { id: 'alice' } });
  await first;
  assert.equal(context.account(), next, 'old lookup cannot clear the new session request');
  requests[1]({ user: { id: 'bob' } });
  assert.equal((await next).id, 'bob');
});
