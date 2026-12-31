// The station, Node server and hosted Worker use identical point and bust rules.
export const Scoring = (() => {
  const choices = {
    sum: '일반 합산',
    darts301: '다트 301',
    darts501: '다트 501',
    darts701: '다트 701',
    custom: '다트 · 직접 입력',
  };
  const picker = (target) =>
    !target ? 'sum' : Object.hasOwn(choices, 'darts' + target) ? 'darts' + target : 'custom';
  const targetFor = (choice, value) =>
    choice === 'sum' ? 0 : Number(choice === 'custom' ? value : choice.slice(5));
  const validTarget = (target) => Number.isInteger(target) && target > 0 && target <= 999999;

  function customPattern(options) {
    const number = options.high ? '[0-9]+' : '0*[0-9]';
    const fraction = options.decimal ? '(?:[.][0-9]+)?' : '';
    const ten = options.decimal ? '0*10(?:[.]0+)?' : '0*10';
    return new RegExp('^(?:' + number + fraction + '|' + ten + '|[Xx])$');
  }

  function scaledTotal(points) {
    const parts = points.map((point) => {
      const value = point === 'X' || point === 'x' ? '10' : String(point);
      const [whole, fraction = ''] = value.split('.');
      return { whole, fraction };
    });
    // Use a shared decimal scale, including for goal and overshoot comparisons.
    const scale = parts.reduce((max, part) => Math.max(max, part.fraction.length), 0);
    const sum = parts.reduce(
      (total, { whole, fraction }) => total + BigInt(whole + fraction.padEnd(scale, '0')),
      0n
    );
    return { sum, scale };
  }

  function format({ sum, scale }) {
    const digits = String(sum).padStart(scale + 1, '0');
    const split = digits.length - scale;
    const fraction = digits.slice(split).replace(/0+$/, '');
    return fraction ? digits.slice(0, split) + '.' + fraction : digits.slice(0, split);
  }

  function turn(target, previous, points) {
    let total = previous,
      used = 0,
      bust = false,
      won = false;
    for (const point of points) {
      used++;
      if (point === '') continue;
      const value = scaledTotal([total, point]);
      const goal = BigInt(target) * 10n ** BigInt(value.scale);
      bust = value.sum > goal;
      won = value.sum === goal;
      total = bust ? previous : format(value);
      if (bust || won) break;
    }
    const { sum, scale } = scaledTotal([total]);
    const left = format({ sum: BigInt(target) * 10n ** BigInt(scale) - sum, scale });
    return { score: total, left, bust, won, used };
  }

  function darts(target, rows) {
    const turns = [];
    let last = turn(target, '0', []);
    for (const row of rows) {
      if (last.won) break;
      last = turn(target, last.score, row);
      turns.push(last);
    }
    return { ...last, turns };
  }
  return {
    choices,
    picker,
    targetFor,
    validTarget,
    customPattern,
    scaledTotal,
    sumScores: (points) => format(scaledTotal(points)),
    turn,
    darts,
  };
})();

// The original scoreboard scripts share a classic script context.
if (typeof window !== 'undefined') window.Scoring = Scoring;
