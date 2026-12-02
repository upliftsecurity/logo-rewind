import { expect, test } from 'vitest';
import { capSize, savingNote } from './saving-note.ts';

const CAP = 250_000_000;

test('says what a reload brings back: the last version kept, or nothing of this logo', () => {
  const detail = 'QuotaExceededError: no room';
  expect(savingNote({ saved: true }, CAP)).toBeNull();
  expect(savingNote({ saved: false, why: 'unavailable', kept: false, detail }, CAP)).toBe(
    'History won’t survive a reload: this browser isn’t letting the page store anything, as happens in some private windows.',
  );
  expect(savingNote({ saved: false, why: 'full', kept: true, detail }, CAP)).toBe(
    'History from here on won’t survive a reload: the browser has no more room for this site. A reload goes back to the last version kept.',
  );
  expect(savingNote({ saved: false, why: 'full', kept: false, detail }, CAP)).toBe(
    'This logo’s history won’t survive a reload: the browser has no more room for this site. Nothing of it was kept, so a reload won’t bring it back.',
  );
  expect(savingNote({ saved: false, why: 'refused', kept: true, detail }, CAP)).toBe(
    'History from here on won’t survive a reload: the browser refused to store it. A reload goes back to the last version kept.',
  );
  expect(savingNote({ saved: false, why: 'refused', kept: false, detail }, CAP)).toBe(
    'This logo’s history won’t survive a reload: the browser refused to store it. Nothing of it was kept, so a reload won’t bring it back.',
  );
});

test('says when the size cap stopped the saving, and names the cap', () => {
  const detail = 'HistoryCapError: over';
  expect(savingNote({ saved: false, why: 'cap', kept: true, detail }, CAP)).toBe(
    'History from here on won’t survive a reload: this logo’s history would take more than the 250 MB kept for history. A reload goes back to the last version kept.',
  );
  expect(savingNote({ saved: false, why: 'cap', kept: false, detail }, 1_500_000)).toBe(
    'This logo’s history won’t survive a reload: this logo’s history would take more than the 1.5 MB kept for history. Nothing of it was kept, so a reload won’t bring it back.',
  );
  expect(savingNote({ saved: false, why: 'cap-open', kept: true, detail }, CAP)).toBe(
    'History from here on won’t survive a reload: the 250 MB kept for history is taken by logos open in other tabs. A reload goes back to the last version kept.',
  );
  expect([capSize(CAP), capSize(2_000_000), capSize(123_456_789)]).toEqual(['250 MB', '2 MB', '123 MB']);
});
