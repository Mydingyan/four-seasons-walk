// Visual seasons follow the Northern Hemisphere calendar in China Standard Time.
export function calendarSeason(date = new Date()) {
  const month = new Date(date.getTime() + 8 * 3600_000).getUTCMonth();
  return ['冬','冬','春','春','春','夏','夏','夏','秋','秋','秋','冬'][month];
}

const colors = {
  春: ['#ac3766','#fce7ef','#762845','#fff6f8','#e9b4c6','#86a365'],
  夏: ['#00745e','#ddf5e9','#005044','#f1faf6','#e8b948','#389671'],
  秋: ['#a24a0c','#ffebcd','#713405','#fff8ee','#ecae47','#cd7424'],
  冬: ['#235e9c','#e2effe','#173e6b','#f2f7fd','#8dbce4','#7097a7'],
  红: ['#b7192b','#fde5e4','#881526','#fff5f3','#eda14c','#a95642'],
};

export function themeColors(w, current = calendarSeason()) {
  const key = w.kind === 'red' ? '红' : w.season === '四季' ? current : w.season;
  const [accent,pale,deep,paper,sun,leaves] = colors[key];
  return {accent,pale,deep,paper,sun,leaves};
}

export function initialWalk(items, city, kind, season = calendarSeason()) {
  const candidates = items.filter(w => w.city === city && (w.kind || 'walk') === kind);
  return candidates.find(w => kind === 'walk' && w.season === season) || candidates[0];
}
