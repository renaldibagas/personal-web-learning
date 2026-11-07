import assert from 'node:assert/strict';
import test from 'node:test';
import {
  getNoteFileInfo,
  MAX_NOTE_ATTACHMENTS,
  MAX_NOTE_ATTACHMENT_TOTAL_BYTES,
  MAX_NOTE_FILE_BYTES,
  noteFileValidationError,
  sanitizeStorageFilename,
} from '../src/lib/storage-upload.ts';

await test('note file validation: accepted formats', () => {
  assert.equal(MAX_NOTE_FILE_BYTES, 15 * 1024 * 1024);
  assert.equal(MAX_NOTE_ATTACHMENTS, 25);
  assert.equal(MAX_NOTE_ATTACHMENT_TOTAL_BYTES, 100 * 1024 * 1024);

  for (const [name, mime] of [
    ['a.png', 'image/png'],
    ['a.jpg', 'image/jpeg'],
    ['a.jpeg', 'image/jpeg'],
    ['a.webp', 'image/webp'],
    ['a.heic', 'image/heic'],
    ['a.heif', 'image/heif'],
    ['a.pdf', 'application/pdf'],
    ['a.pptx', 'application/vnd.openxmlformats-officedocument.presentationml.presentation'],
    ['a.txt', 'text/plain'],
    ['a.md', 'text/markdown'],
    ['a.markdown', 'text/markdown'],
  ]) {
    const info = getNoteFileInfo(name);
    assert.ok(info, `${name} should be recognized`);
    assert.equal(info.mimeType, mime);
    assert.equal(info.extension, name.split('.').pop());
    assert.equal(noteFileValidationError(new File(['x'], name, { type: mime })), null);
  }
});

await test('note file validation: rejected formats', () => {
  for (const name of ['a.svg', 'a.html', 'a.exe', 'a.doc', 'a.xls', 'a.zip', 'a', '.hidden']) {
    assert.equal(getNoteFileInfo(name), null, `${name} should be rejected`);
    assert.ok(noteFileValidationError(new File(['x'], name)), `${name} should produce a validation error`);
  }
});

await test('note file validation: size and name limits', () => {
  const overSize = new File(['x'.repeat(MAX_NOTE_FILE_BYTES + 1)], 'big.png', { type: 'image/png' });
  assert.ok(noteFileValidationError(overSize));
  const empty = new File([], 'empty.png', { type: 'image/png' });
  assert.ok(noteFileValidationError(empty));
  const longName = new File(['x'], 'a'.repeat(300) + '.png', { type: 'image/png' });
  assert.ok(noteFileValidationError(longName));
});

await test('sanitizeStorageFilename: neutralizes traversal and unsafe characters', () => {
  const sanitized = sanitizeStorageFilename('../../../etc/passwd');
  assert.ok(!sanitized.includes('/') && !sanitized.includes('\\'), 'path separators must be neutralized');
  assert.equal(sanitizeStorageFilename('my notes/v2!.png'), 'my_notes_v2_.png');
  assert.equal(sanitizeStorageFilename(''), 'lampiran');
  assert.equal(sanitizeStorageFilename('a/b/c.txt'), 'a_b_c.txt');
});
