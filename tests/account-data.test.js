import { isExpired, expiryTime } from '../src/post-expiry.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const source = readFileSync(new URL('../src/resident-app.js', import.meta.url), 'utf8');
const start = source.indexOf('function clearSessionUI('),
  end = source.indexOf('document.addEventListener(', start);
const deferred = () => {
  let resolve;
  const promise = new Promise((r) => {
    resolve = r;
  });
  return { promise, resolve };
};
function fixture() {
  let activeInput = false;
  let page = 'admin';
  let generation = 0,
    account = async () => null,
    pages = async () => [];
  const snapshots = [];
  let timer = null;
  const context = {
    $: () => null,
    profilePreview: () => null,
    rememberProfile() {},
    clearProfilePreview() {},
    isExpired,
    expiryTime,
    route: () => page,
    navigator: { onLine: true },
    document: { querySelectorAll: () => [] },
    clearTimeout: () => {
      timer = null;
    },
    setTimeout: (callback) => {
      timer = callback;
      return 1;
    },
    hasActiveInput: () => activeInput,
    updateVisibleResults: () => false,
    setPage: (value) => (page = value),
    sessionGeneration: () => generation,
    isSessionChange: (error) => error?.code === 'SESSION_CHANGED',
    currentAccount: () => account(),
    allPages: (...args) => pages(...args),
    authConfig: () => ({ accountsEnabled: true }),
    clearPhotos() {},
    clearFeedbackDraft() {},
    closeModal() {},
    setMessagingAccount() {},
    setTrailAccount() {},
    unmountTrails() {},
    avatar() {},
    loadPhotos() {},
    toast() {},
    modal() {},
    detail() {},
    snapshot: (value) => snapshots.push(JSON.parse(JSON.stringify(value))),
  };
  vm.createContext(context);
  vm.runInContext(
    `let user=null,events=[],ads=[],trips=[],tripDate='',filteredTripDate='',filteredTrips=[],tripExpiryTimer=null,members=[],refreshing=null,loading=true,loadError='';const isAdmin=()=>['owner','admin'].includes(user?.role);function render(){snapshot({user,events,ads,trips,members,tripDate,filteredTripDate,filteredTrips});}\n` +
      source.slice(source.indexOf('const loadedLists ='), source.indexOf('const imageURLs =')) +
      source.slice(
        source.indexOf('function removeExpiredPosts('),
        source.indexOf('function render()'),
      ) +
      source.slice(start, end) +
      `\nthis.api={refreshData,clearSessionUI,setDate:(value)=>{setPage('trajets');tripDate=value;filteredTripDate='';filteredTrips=[];},state:()=>({user,events,ads,trips,members,loading,tripDate,filteredTripDate,filteredTrips,loadError})};`,
    context,
  );
  return {
    api: context.api,
    setPage: (value) => (page = value),
    setActiveInput: (value) => (activeInput = value),
    snapshots,
    expire: () => timer?.(),
    setAccount: (fn) => (account = fn),
    setPages: (fn) => (pages = fn),
    change() {
      generation++;
      context.api.clearSessionUI();
    },
  };
}
test('a request from a signed-out account cannot restore its private lists', async () => {
  const f = fixture(),
    oldAds = deferred(),
    oldTrips = deferred(),
    started = deferred();
  f.setAccount(async () => ({ id: 'alice', role: 'admin' }));
  f.setPages((path) => {
    if (path.includes('trips')) return oldTrips.promise;
    if (path.includes('ads')) {
      started.resolve();
      return oldAds.promise;
    }
    return Promise.resolve([]);
  });
  const old = f.api.refreshData();
  await started.promise;
  f.change();
  f.setAccount(async () => null);
  f.setPages(async () => []);
  await f.api.refreshData();
  oldAds.resolve([{ title: 'Alice private ad' }]);
  oldTrips.resolve([{ title: 'Alice private ride', departureAt: Date.now() + 60000 }]);
  await old;
  assert.equal(f.api.state().user, null);
  assert.equal(f.api.state().ads.length, 0);
  assert.equal(f.api.state().trips.length, 0);
  assert.equal(f.api.state().members.length, 0);
  assert.ok(f.snapshots.every((s) => s.ads.length === 0));
  assert.equal(f.snapshots.at(-1).user, null);
});
test('late account lookup cannot overwrite a new session or release its refresh guard', async () => {
  const f = fixture(),
    oldAccount = deferred(),
    newAccount = deferred();
  f.setAccount(() => oldAccount.promise);
  const old = f.api.refreshData();
  f.change();
  let newCalls = 0;
  f.setAccount(() => {
    newCalls++;
    return newAccount.promise;
  });
  const fresh = f.api.refreshData();
  oldAccount.resolve({ id: 'alice', role: 'admin' });
  await old;
  assert.equal(f.api.refreshData(), fresh);
  assert.equal(newCalls, 1);
  newAccount.resolve({ id: 'bob', role: 'member' });
  await fresh;
  assert.equal(f.api.state().user.id, 'bob');
  assert.ok(f.snapshots.every((s) => s.user?.id === 'bob'));
});

test('token renewal and repeated same-account sign-in leave active drafts untouched', () => {
  const from = source.indexOf('let authSubject;'),
    to = source.indexOf('\nrender();', from);
  const calls = [];
  const context = {
    isExpired,
    expiryTime,
    document: { querySelectorAll: () => [] },
    clearSessionUI: () => calls.push('clear'),
    render: () => calls.push('render'),
    refreshData: () => calls.push('refresh'),
    disconnectPush: async () => calls.push('disconnect'),
  };
  vm.createContext(context);
  vm.runInContext(
    "let user={id:'supabase:alice'};" + source.slice(from, to) + '\nthis.change=handleAuthChange;',
    context,
  );
  context.change('TOKEN_REFRESHED', 'alice');
  context.change('SIGNED_IN', 'alice');
  assert.deepEqual(calls, []);
  context.change('SIGNED_IN', 'bob');
  assert.deepEqual(calls, ['clear', 'render', 'refresh']);
  context.change('SIGNED_OUT', null);
  assert.deepEqual(calls.slice(-4), ['clear', 'render', 'disconnect', 'refresh']);
});

test('departure expiry refreshes the shared feed and sign-out cancels the timer', async () => {
  const f = fixture();
  f.setAccount(async () => ({ id: 'alice', role: 'member' }));
  let calls = 0;
  f.setPages(async (path) => {
    if (!path.includes('trips')) return [];
    calls++;
    return calls === 1 ? [{ id: 'trip', kind: 'trips', departureAt: Date.now() + 1000 }] : [];
  });
  await f.api.refreshData();
  assert.equal(f.api.state().trips.length, 1);
  f.expire();
  await f.api.refreshData();
  assert.equal(calls, 2);
  assert.equal(f.api.state().trips.length, 0);
  f.change();
  f.expire();
  assert.equal(calls, 2);
});

test('changing the selected date during a refresh never displays stale date results', async () => {
  const f = fixture(),
    oldDate = deferred(),
    started = deferred();
  f.setAccount(async () => ({ id: 'alice', role: 'member' }));
  await f.api.refreshData();
  f.api.setDate('2026-12-04');
  f.setPages((path) => {
    if (path.includes('date=2026-12-04')) {
      started.resolve();
      return oldDate.promise;
    }
    return Promise.resolve(
      path.includes('date=2026-12-11') ? [{ id: 'chosen', departureAt: Date.now() + 60000 }] : [],
    );
  });
  const old = f.api.refreshData(false);
  await started.promise;
  f.api.setDate('2026-12-11');
  f.api.refreshData();
  oldDate.resolve([{ id: 'stale', departureAt: Date.now() + 60000 }]);
  await old;
  await f.api.refreshData();
  assert.equal(f.api.state().filteredTripDate, '2026-12-11');
  assert.equal(f.api.state().filteredTrips[0].id, 'chosen');
  assert.ok(f.snapshots.every((s) => !s.filteredTrips.some((p) => p.id === 'stale')));
});

test('clearing a date or signing out discards pending private date-filter results', async () => {
  for (const signOut of [false, true]) {
    const f = fixture(),
      pending = deferred(),
      started = deferred();
    f.setAccount(async () => ({ id: 'alice', role: 'member' }));
    await f.api.refreshData();
    f.api.setDate('2026-12-11');
    f.setPages((path) => {
      if (path.includes('date=')) {
        started.resolve();
        return pending.promise;
      }
      return Promise.resolve([]);
    });
    const loading = f.api.refreshData();
    await started.promise;
    if (signOut) {
      f.change();
      f.setAccount(async () => null);
    } else f.api.setDate('');
    pending.resolve([{ id: 'private', departureAt: Date.now() + 60000 }]);
    await loading;
    await f.api.refreshData();
    assert.equal(f.api.state().tripDate, '');
    assert.equal(f.api.state().filteredTrips.length, 0);
    assert.ok(f.snapshots.every((s) => !s.filteredTrips.some((p) => p.id === 'private')));
  }
});

test('a failed date search stops loading and can be retried', async () => {
  const f = fixture();
  f.setAccount(async () => ({ id: 'alice', role: 'member' }));
  await f.api.refreshData();
  f.api.setDate('2026-12-11');
  f.setPages(async (path) => {
    if (path.includes('date=')) throw new Error('Offline');
    return [];
  });
  await f.api.refreshData();
  assert.equal(f.api.state().filteredTripDate, '2026-12-11');
  assert.equal(f.api.state().loadError, 'Offline');
  f.setPages(async (path) =>
    path.includes('date=') ? [{ id: 'recovered', departureAt: Date.now() + 60000 }] : [],
  );
  await f.api.refreshData();
  assert.equal(f.api.state().loadError, '');
  assert.equal(f.api.state().filteredTrips[0].id, 'recovered');
});

test('temporary account-service failures retain the current session and private drafts; rejected sessions clear them', async () => {
  const f = fixture();
  f.setAccount(async () => ({ id: 'alice', role: 'member' }));
  f.setPages(async (path) => (path.includes('ads') ? [{ title: 'Alice ad' }] : []));
  await f.api.refreshData();
  f.setAccount(async () => {
    throw Object.assign(new Error('Service unavailable'), { status: 503 });
  });
  await f.api.refreshData(false);
  assert.equal(f.api.state().user.id, 'alice');
  assert.equal(f.api.state().ads.length, 1);
  assert.equal(f.api.state().loadError, 'Service unavailable');
  f.setAccount(async () => {
    throw Object.assign(new Error('Session expired'), { status: 401 });
  });
  await f.api.refreshData(false);
  assert.equal(f.api.state().user, null);
  assert.equal(f.api.state().ads.length, 0);
});

test('the verified profile renders while unrelated lists are still pending', async () => {
  const f = fixture(),
    lists = deferred(),
    started = deferred();
  f.setAccount(async () => ({ id: 'alice', role: 'admin', photo: '/api/residents/alice/photo' }));
  f.setPages(() => {
    started.resolve();
    return lists.promise;
  });
  const refresh = f.api.refreshData();
  await started.promise;
  assert.equal(f.snapshots.at(-1).user.id, 'alice');
  assert.equal(f.snapshots.at(-1).user.photo, '/api/residents/alice/photo');
  assert.equal(f.api.state().loading, true);
  lists.resolve([]);
  await refresh;
  assert.equal(f.api.state().loading, false);
});

test('finishing background lists does not replace a profile form opened meanwhile', async () => {
  const f = fixture(),
    lists = deferred(),
    started = deferred();
  f.setAccount(async () => ({ id: 'alice', role: 'member' }));
  f.setPages(() => {
    started.resolve();
    return lists.promise;
  });
  const refresh = f.api.refreshData();
  await started.promise;
  const renders = f.snapshots.length;
  f.setActiveInput(true);
  lists.resolve([]);
  await refresh;
  assert.equal(f.snapshots.length, renders);
  assert.equal(f.api.state().loading, false);
});

test('homepage requests only events; other lists load on demand and recent lists are reused', async () => {
  const f = fixture(),
    paths = [];
  f.setAccount(async () => ({ id: 'alice', role: 'admin' }));
  f.setPages(async (path) => {
    paths.push(path);
    return [];
  });
  f.setPage('accueil');
  await f.api.refreshData();
  assert.deepEqual(paths, ['posts?kind=events']);
  f.setPage('annonces');
  await f.api.refreshData(true, false);
  assert.deepEqual(paths, ['posts?kind=events', 'posts?kind=ads']);
  f.setPage('evenements');
  await f.api.refreshData(true, false);
  assert.equal(paths.length, 2);
  await f.api.refreshData();
  assert.equal(paths.length, 3, 'explicit refresh bypasses freshness');
  f.setPage('admin');
  await f.api.refreshData(true, false);
  assert.ok(paths.includes('admin/users'));
  assert.ok(paths.includes('posts?kind=trips'));
});

test('navigation to another section does not wait for a slow previous section', async () => {
  const f = fixture(),
    pending = deferred(),
    started = deferred();
  f.setAccount(async () => ({ id: 'alice', role: 'member' }));
  f.setPage('accueil');
  f.setPages((path) => {
    if (path.includes('events')) {
      started.resolve();
      return pending.promise;
    }
    return Promise.resolve([{ id: 'ad' }]);
  });
  const old = f.api.refreshData();
  await started.promise;
  f.setPage('annonces');
  await f.api.refreshData();
  assert.equal(f.snapshots.at(-1).ads[0].id, 'ad');
  const renders = f.snapshots.length;
  pending.resolve([]);
  await old;
  assert.equal(f.snapshots.length, renders);
});

test('overlapping pages share a list request without restoring data after logout', async () => {
  const f = fixture(),
    pending = deferred(),
    started = deferred();
  let calls = 0;
  f.setAccount(async () => ({ id: 'alice', role: 'member' }));
  f.setPages((path) => {
    if (path.includes('events')) {
      calls++;
      started.resolve();
      return pending.promise;
    }
    return Promise.resolve([]);
  });
  f.setPage('accueil');
  const first = f.api.refreshData();
  await started.promise;
  f.setPage('evenements');
  const second = f.api.refreshData();
  await Promise.resolve();
  assert.equal(calls, 1);
  f.change();
  pending.resolve([{ id: 'private', date: '2099-12-01' }]);
  await Promise.all([first, second]);
  assert.equal(f.api.state().events.length, 0);
});
