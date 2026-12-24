import { spot } from './routing.js';

const text = (s, max) => typeof s === 'string' && s.trim().length > 0 && s.length <= max;
const integer = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;

function validPoint(p) {
  if (!Array.isArray(p) || p.length !== 5) return false;
  const [name, lng, lat, minutes, note] = p;
  return text(name, 45) && Number.isFinite(lng) && lng > 73 && lng < 136 &&
    Number.isFinite(lat) && lat > 3 && lat < 54 &&
    integer(minutes, 1, 240) && text(note, 160);
}

// Shape validation for the B format. The coordinate envelope is only a quick
// typo check. Opening hours, local accessibility and city limits need review.
export function valid(w) {
  return !!w && text(w.city, 16) && text(w.name, 35) && text(w.tags, 300) &&
    text(w.tip, 180) && ['春', '夏', '秋', '冬', '四季'].includes(w.season) &&
    typeof w.start === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(w.start) &&
    integer(w.budget, 15, 720) && Array.isArray(w.points) &&
    integer(w.points.length, 2, 8) && w.points.every(validPoint) &&
    (w.kind === undefined || ['red','walk'].includes(w.kind)) &&
    (w.buffer === undefined || integer(w.buffer, 0, 30)) &&
    (w.must === undefined || (Array.isArray(w.must) &&
      w.must.every(i => integer(i, 0, w.points.length-1)) &&
      new Set(w.must).size === w.must.length)) &&
    new Set(w.points.map(spot)).size === w.points.length;
}