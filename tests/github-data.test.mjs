import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeWindow, normalizeDays, parsePublicCalendar } from '../profile/fetch.mjs';

const range = { from: '2026-01-03', to: '2026-01-05' };
const one = (date, contributionCount) => ({
  date, contributionCount, contributionLevel: contributionCount ? 'FIRST_QUARTILE' : 'NONE',
});
function cell(day, n, level, label) {
  const id = 'contribution-day-component-' + n;
  return '<td class="ContributionCalendar-day" data-date="' + day + '" id="' + id + '" data-level="' + level + '"></td>' +
    '<tool-tip for="' + id + '">' + label + '</tool-tip>';
}
test('UTC 365-day range spans leap day correctly', () => {
  assert.deepEqual(makeWindow(new Date('2024-12-31T18:01:05Z')), { from: '2024-01-02', to: '2024-12-31' });
});
test('dates are sorted and split into Sunday-start weeks', () => {
  const data = normalizeDays([one('2026-01-05', 2), one('2026-01-03', 0), one('2026-01-04', 1)], range);
  assert.equal(data.total, 3);
  assert.deepEqual(data.weeks.map(w => w.contributionDays.map(d => d.weekday)), [[6], [0, 1]]);
});
test('missing, duplicate, and impossible calendar dates fail rather than becoming zero', () => {
  assert.throws(() => normalizeDays([one('2026-01-03', 0)], range), /incomplete/);
  assert.throws(() => normalizeDays([one('2026-01-03', 0), one('2026-01-03', 0)], range), /duplicate/);
  assert.throws(() => normalizeDays([one('2026-02-30', 0)], range), /Invalid GitHub calendar date/);
});
test('public GitHub HTML recovers exact count and verified level; disregards out-of-window cells', () => {
  const html = [
    cell('2026-01-02', '5-0', 0, 'irrelevant'),
    cell('2026-01-03', '6-0', 0, 'No contributions on January 3rd.'),
    cell('2026-01-04', '0-1', 1, '1 contribution on January 4th.'),
    cell('2026-01-05', '1-1', 4, '1,234 contributions on January 5th.'),
  ].join('');
  const data = parsePublicCalendar(html, range);
  assert.equal(data.total, 1235);
  assert.equal(data.weeks[1].contributionDays[1].contributionLevel, 'FOURTH_QUARTILE');
  assert.throws(() => parsePublicCalendar(html.replace('1 contribution on', 'Missing counts'), range), /invalid GitHub count/i);
});
