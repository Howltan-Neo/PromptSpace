import assert from 'node:assert/strict';
import test from 'node:test';
import { indexCoverFiles, isAnimatedCover } from '../web/cover-media.js';

test('distinguishes archived animated and still image covers with extensionless URLs', () => {
  const files = indexCoverFiles([{files: [
    {id: 'animated-file', type: 'image/gif'},
    {id: 'still-file', type: 'image/png', name: 'wrong-name.gif'},
    {id: 'still-webp', type: 'image/webp'},
  ]}, {}]);
  assert.equal(isAnimatedCover('/api/files/animated-file?preview=1', files), true);
  assert.equal(isAnimatedCover('/api/files/still-file', files), false);
  assert.equal(isAnimatedCover('/api/files/still-webp', files), false);
  assert.equal(isAnimatedCover('/api/files/unknown', files), false);
});

test('recognizes direct GIF covers without treating query text as a file extension', () => {
  assert.equal(isAnimatedCover('/media/preview.GIF?size=small'), true);
  assert.equal(isAnimatedCover('data:image/gif;base64,AA=='), true);
  assert.equal(isAnimatedCover('/media/preview.webp?next=other.gif'), false);
  assert.equal(isAnimatedCover(undefined), false);
});
