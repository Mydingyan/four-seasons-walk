import test from 'node:test';
import assert from 'node:assert/strict';
import { calendarSeason, initialWalk, themeColors } from '../public/ui/seasons.js';
import { walks } from '../public/data/walks.js';

test('season turnover uses Chinese local midnight, including winter across years', () => {
  for (const [m,season] of [...'冬冬春春春夏夏夏秋秋秋冬'].entries()) {
    const start = Date.UTC(2026,m,1,-8);
    assert.equal(calendarSeason(new Date(start)),season);
    assert.equal(calendarSeason(new Date(start-1)),[...'冬冬春春春夏夏夏秋秋秋冬'][(m+11)%12]);
  }
});
test('Shanghai has four distinct seasons, fixed red theme and neutral all-year walks', () => {
  const tones = new Set();
  for (const season of '春夏秋冬') {
    const w = initialWalk(walks,'上海','walk',season);
    assert.equal(w.season,season);
    const tone = themeColors(w).accent;
    tones.add(tone);
    assert.equal(themeColors({kind:'red',season},season).accent,'#b7192b');
    assert.equal(themeColors(initialWalk(walks,'杭州','walk',season),season).accent,tone);
  }
  assert.equal(tones.size,4);
  assert.ok(!tones.has('#b7192b'));
});