import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_FILE_BYTES,
  MAX_PHOTO_LENGTH,
  validatePhotoFile,
  validPhoto,
  photoSource,
} from '../src/photos.js';
const photo = 'data:image/jpeg;base64,/9j/AAAA';

test('only bounded raster images and known local samples are accepted', () => {
  for (const type of ['image/jpeg', 'image/png', 'image/webp'])
    assert.doesNotThrow(() => validatePhotoFile({ type, size: 123 }));
  for (const file of [
    { type: 'image/svg+xml', size: 100 },
    { type: 'text/html', size: 100 },
    { type: 'image/jpeg', size: 0 },
    { type: 'image/png', size: MAX_FILE_BYTES + 1 },
  ])
    assert.throws(() => validatePhotoFile(file));
  for (const value of [
    'https://example.com/photo.jpg',
    'javascript:alert(1)',
    'data:image/svg+xml;base64,AAAA',
    'sample:unknown',
    {},
    'data:image/jpeg;base64,' + 'A'.repeat(MAX_PHOTO_LENGTH),
  ]) {
    assert.equal(validPhoto(value), false);
    assert.equal(photoSource(value), '');
  }
  assert.equal(validPhoto(photo), true);
  assert.equal(photoSource(null), '');
  assert.match(
    decodeURIComponent(photoSource('sample:dog')),
    /xmlns="http:\/\/www.w3.org\/2000\/svg"/,
  );
});
