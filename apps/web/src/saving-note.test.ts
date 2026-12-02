import { expect, test } from 'vitest';
import { savingNote } from './saving-note.ts';

test('says what a reload brings back: the last version kept, or nothing of this logo', () => {
  const detail = 'QuotaExceededError: no room';
  expect(savingNote({ saved: true })).toBeNull();
  expect(savingNote({ saved: false, why: 'unavailable', kept: false, detail })).toBe(
    'History won’t survive a reload: this browser isn’t letting the page store anything, as happens in some private windows.',
  );
  expect(savingNote({ saved: false, why: 'full', kept: true, detail })).toBe(
    'History from here on won’t survive a reload: the browser has no more room for this site. A reload goes back to the last version kept.',
  );
  expect(savingNote({ saved: false, why: 'full', kept: false, detail })).toBe(
    'This logo’s history won’t survive a reload: the browser has no more room for this site. Nothing of it was kept, so a reload won’t bring it back.',
  );
  expect(savingNote({ saved: false, why: 'refused', kept: true, detail })).toBe(
    'History from here on won’t survive a reload: the browser refused to store it. A reload goes back to the last version kept.',
  );
  expect(savingNote({ saved: false, why: 'refused', kept: false, detail })).toBe(
    'This logo’s history won’t survive a reload: the browser refused to store it. Nothing of it was kept, so a reload won’t bring it back.',
  );
});
