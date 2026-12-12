import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const source = readFileSync(new URL('../src/profile-cache.js', import.meta.url), 'utf8');
const KEY = 'premeyzel-profile-preview-v1';
const image = 'data:image/jpeg;base64,YQ==';
const alice = { id: 'supabase:alice', name: 'Alice', photo: '/api/residents/alice/photo' };
function fixture({ saved, subject = 'alice', broken = false, callback = false } = {}) {
  const storage = new Map([
    ['premeyzel-account-v1', JSON.stringify(subject ? { user: { id: subject } } : null)],
  ]);
  if (saved) storage.set(KEY, typeof saved === 'string' ? saved : JSON.stringify(saved));
  const reads = [];
  const context = {
    URL,
    Date,
    location: { href: 'https://app.test/' + (callback ? '?code=single-use' : '') },
    localStorage: {
      getItem: (key) => {
        if (broken) throw new Error('Unavailable');
        return storage.get(key);
      },
      setItem: (key, value) => {
        if (broken) throw new Error('Quota');
        storage.set(key, value);
      },
      removeItem: (key) => storage.delete(key),
    },
    FileReader: class {
      readAsDataURL() {
        reads.push(() => {
          this.result = image;
          this.onload();
        });
      }
    },
  };
  vm.runInNewContext(
    source.replaceAll('export ', '') +
      '\nthis.api={profilePreview,rememberProfile,cachedProfilePhoto,rememberProfilePhoto,clearProfilePreview};',
    context,
  );
  return { ...context.api, storage, reads };
}
const snapshot = () => ({
  id: alice.id,
  name: alice.name,
  source: alice.photo,
  photo: image,
  savedAt: Date.now(),
});
test('a remembered profile restores immediately only for the same stored session', () => {
  const f = fixture({ saved: { ...snapshot(), role: 'owner', email: 'private@example.test' } });
  assert.equal(f.profilePreview().photo, image);
  assert.equal(f.cachedProfilePhoto(alice), image);
  assert.equal(f.profilePreview().role, undefined);
  assert.equal(f.profilePreview().email, undefined);
  for (const options of [{ subject: 'bob' }, { subject: null }, { callback: true }]) {
    const other = fixture({ saved: snapshot(), ...options });
    assert.equal(other.profilePreview(), null);
    assert.equal(other.storage.has(KEY), false);
  }
});
test('expired, corrupt and unavailable storage cannot prevent startup', () => {
  for (const options of [
    { saved: { ...snapshot(), savedAt: Date.now() - 31 * 86400000 } },
    { saved: '{invalid' },
    { broken: true },
  ]) {
    const f = fixture(options);
    assert.equal(f.profilePreview(), null);
    assert.doesNotThrow(() => f.rememberProfile(alice));
  }
});
test('profile edits retain the matching thumbnail and discard a replaced or removed photo', () => {
  const f = fixture({ saved: snapshot() });
  f.rememberProfile({ ...alice, name: 'Alice Updated', role: 'owner' });
  assert.equal(f.profilePreview().name, 'Alice Updated');
  assert.equal(f.cachedProfilePhoto(alice), image);
  assert.equal(JSON.parse(f.storage.get(KEY)).role, undefined);
  f.rememberProfile({ ...alice, photo: '/api/residents/alice/photo?v=2' });
  assert.equal(f.profilePreview().photo, null);
  f.rememberProfile({ ...alice, photo: null });
  assert.equal(f.profilePreview().source, null);
  assert.equal(f.profilePreview().photo, null);
});
test('an in-flight thumbnail cannot restore data after logout or an account switch', async () => {
  for (const change of [
    (f) => f.clearProfilePreview(),
    (f) => f.rememberProfile({ ...alice, id: 'supabase:bob' }),
  ]) {
    const f = fixture();
    f.rememberProfile(alice);
    const job = f.rememberProfilePhoto(alice.id, alice.photo, { type: 'image/jpeg', size: 2 });
    change(f);
    f.reads[0]();
    await job;
    assert.notEqual(f.profilePreview()?.photo, image);
  }
});
test('photo persistence survives concurrent same-account refreshes, and rejects oversized images', async () => {
  const f = fixture();
  f.rememberProfile(alice);
  const job = f.rememberProfilePhoto(alice.id, alice.photo, { type: 'image/jpeg', size: 2 });
  f.rememberProfile({ ...alice, name: 'Updated' });
  f.reads[0]();
  await job;
  assert.equal(f.profilePreview().photo, image);
  assert.equal(f.profilePreview().name, 'Updated');
  await f.rememberProfilePhoto(alice.id, alice.photo, { type: 'image/jpeg', size: 400000 });
  assert.equal(f.reads.length, 1);
});
