import { convert, MAX_OUTLINE, PICTURE_DOTS } from '@mapstudio/core';

/** Around the dots that are not empty, in millimetres from the corner: a cut, where a transparency would be lost. */
export function outlineOf(columns: number, rows: number, from: ArrayLike<number>): string {
  const at = (dots: number) => Number(convert((72 / PICTURE_DOTS) * dots, 'pt', 'mm').toFixed(3));
  let path = '';
  // Rows with the same dots make one box.
  let [start, spans] = [0, ''];
  for (let row = 0; row <= rows; row++) {
    const ends: number[] = [];
    for (let column = 0; row < rows && column <= columns; column++) {
      const isSeen = column < columns && from[4 * (row * columns + column) + 3] !== 0;
      if (isSeen !== (ends.length % 2 === 1)) ends.push(column);
    }
    if (row > 0 && ends.join() === spans) continue;
    const old = spans === '' ? [] : spans.split(',').map(Number);
    for (let i = 0; i < old.length; i += 2) {
      const [left, right] = [at(old[i] as number), at(old[i + 1] as number)];
      path += `M${left},${at(start)}H${right}V${at(row)}H${left}Z`;
    }
    [start, spans] = [row, ends.join()];
  }
  // ponytail: a picture made of dust is not cut. Its white is seen over a coloured shape only.
  return path.length > MAX_OUTLINE ? '' : path;
}
