// Minutos desde meia-noite, no horário do salão. Os intervalos incluem só a ponta inicial.
const StudioSchedule = (() => {
  const step = 15;
  const fixed = {
    '01-01': 'Confraternização Universal',
    '01-25': 'Aniversário de São Paulo',
    '04-21': 'Tiradentes',
    '05-01': 'Dia do Trabalho',
    '07-09': 'Revolução Constitucionalista',
    '09-07': 'Independência do Brasil',
    '10-12': 'Nossa Senhora Aparecida',
    '11-02': 'Finados',
    '11-15': 'Proclamação da República',
    '11-20': 'Dia da Consciência Negra',
    '12-25': 'Natal',
  };
  const years = new Map();

  // Computus gregoriano (Meeus/Jones/Butcher). UTC evita deslocar a data civil.
  function holidays(year) {
    if (years.has(year)) return years.get(year);
    const a = year % 19, b = Math.floor(year / 100), c = year % 100;
    const f = Math.floor((b + 8) / 25);
    const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - f + 1) / 3) + 15) % 30;
    const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - c % 4) % 7;
    const n = h + l - 7 * Math.floor((a + 11 * h + 22 * l) / 451) + 114;
    const relative = (days) => new Date(Date.UTC(year, Math.floor(n / 31) - 1, 1 + n % 31 + days))
      .toISOString().slice(0, 10);
    const dates = new Map(Object.entries(fixed).map(([key, name]) => [year + '-' + key, name]));
    dates.set(relative(-2), 'Sexta-feira Santa');
    dates.set(relative(60), 'Corpus Christi');
    years.set(year, dates);
    return dates;
  }

  function holiday(date) {
    return holidays(Number(date.slice(0, 4))).get(date);
  }

  function regular(day, rules) {
    return rules[day] ?? (day >= 2 && day <= 6 ? [[9 * 60, 19 * 60]] : []);
  }

  function merge(periods) {
    const result = [];
    for (const [start, end] of periods) {
      const last = result.at(-1);
      if (last && start === last[1]) last[1] = end;
      else result.push([start, end]);
    }
    return result;
  }

  function subtract(periods, breaks) {
    let remaining = merge(periods);
    for (const [from, to] of breaks) {
      remaining = remaining.flatMap(([start, end]) => {
        if (end <= from || start >= to) return [[start, end]];
        const parts = [];
        if (start < from) parts.push([start, from]);
        if (to < end) parts.push([to, end]);
        return parts;
      });
    }
    return remaining;
  }

  function weekly(day, rules) {
    return subtract(regular(day, rules), rules.pausas ?? []);
  }

  function forDate(date, rules) {
    if (rules[date]) return merge(rules[date]);
    if (holiday(date)) return [];
    return weekly(new Date(date + 'T12:00:00Z').getUTCDay(), rules);
  }

  function fits(periods, start, duration) {
    return periods.some(([from, to]) => start >= from && start + duration <= to);
  }

  return { step, holidays, holiday, regular, merge, subtract, weekly, forDate, fits };
})();

if (typeof module !== 'undefined') module.exports = StudioSchedule;
