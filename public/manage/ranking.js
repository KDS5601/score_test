// Both live stations and saved rankings use six arrows in each of six ends.
// A blank future end is distinct from an end containing six misses.
function ranking(rows, confirmed) {
  return Array.from({ length: 6 }, (_, index) => {
    const row = rows[index];
    const arrows = Array.from({ length: 6 }, (_, i) => {
      const point = String(row?.[i] ?? '');
      if (/^[Xx]$/.test(point)) return 'X';
      return /^0*(?:[0-9]|10)$/.test(point) ? String(Number(point)) : '';
    });
    const values = arrows.filter(Boolean);
    const total = values.length
      ? values.reduce((sum, value) => sum + (value === 'X' ? 10 : Number(value)), 0)
      : null;
    return { index, arrows, total, x: values.filter((v) => v === 'X').length, draft: !!row && index >= confirmed };
  });
}

export function endStrip(rows, confirmed) {
  return `<div class="end-strip" aria-label="엔드별 점수">${ranking(rows, confirmed)
    .map(
      ({ index, total, draft }) =>
        `<span class="${draft ? 'provisional' : ''}"><small>${index + 1}엔드</small><b>${total ?? '–'}</b></span>`
    )
    .join('')}</div>`;
}

export function rankingTable(rows, confirmed, editable = false) {
  const ends = ranking(rows, confirmed);
  function set(start) {
    const group = ends.slice(start, start + 3);
    const sum = group.some((e) => e.total !== null) ? group.reduce((n, e) => n + (e.total ?? 0), 0) + '점' : '–';
    const count = group.reduce((n, e) => n + e.x, 0);
    const name = start / 3 + 1 + '세트';
    return `<section><div class="row"><b>${name}</b><span>X ${count}회 · <strong>${sum}</strong></span></div>
      <table aria-label="${name} 엔드별 점수"><thead><tr><th>엔드</th>${[1, 2, 3, 4, 5, 6].map((n) => `<th>${n}</th>`).join('')}<th>합계</th></tr></thead>
      <tbody>${group
        .map(
          ({ index, arrows, total, draft }) =>
            `<tr class="${draft ? 'provisional' : ''}"><th scope="row">${index + 1}</th>${arrows
              .map((v, i) => {
                const cell =
                  editable && rows[index]
                    ? `<button type="button" aria-label="${index + 1}엔드 ${i + 1}발 점수 수정" data-shot="${i}" data-row="${index}">${v || '–'}</button>`
                    : v || '–';
                return `<td class="${v === 'X' ? 'inner-ten' : ''}">${cell}</td>`;
              })
              .join('')}<td><strong>${total ?? '–'}</strong></td></tr>`
        )
        .join('')}</tbody></table></section>`;
  }
  return `<div class="ranking-sheet">${set(0)}${set(3)}</div>`;
}
