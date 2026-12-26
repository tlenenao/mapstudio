import { round } from './draw.ts';

// After d3-shape 3.2.1 and d3-path 3.1.1, by Mike Bostock, under the licences in d3-shape.LICENSE.txt and
// d3-path.LICENSE.txt: these three are all that is drawn, and their files hold many more.
type Point = { x: number; y: number };
type Points = readonly (Point | null)[];

const write = ({ x, y }: Point) => `${round(x)},${round(y)}`;
function runsOf(points: Points): Point[][] {
  const runs: Point[][] = [[]];
  for (const point of points) {
    if (point) runs.at(-1)?.push(point);
    else runs.push([]);
  }
  return runs.filter((run) => run.length > 0);
}

/** A line through the points, cut where one is null. */
export const linePath = (points: Points): string =>
  runsOf(points)
    .map((run) => `M${run.map(write).join('L')}${run.length === 1 ? 'Z' : ''}`)
    .join('');

/** The same, cut where it leaves this band. */
export function clippedPath(points: Points, top: number, bottom: number): string {
  let d = '';
  let isOn = false;
  points.forEach((b, i) => {
    const a = points[i - 1];
    if (!a || !b) {
      isOn = false;
      return;
    }
    const at = (y: number) => (y - a.y) / (b.y - a.y);
    const isIn = a.y >= top && a.y <= bottom;
    const [from, to] =
      a.y === b.y
        ? [0, isIn ? 1 : 0]
        : [Math.max(0, Math.min(at(top), at(bottom))), Math.min(1, Math.max(at(top), at(bottom)))];
    if (from < to) {
      const point = (t: number) => write({ x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) });
      d += `${isOn && from === 0 ? '' : `M${point(from)}`}L${point(to)}`;
    }
    isOn = from < to && to === 1;
  });
  return d;
}

/** Between the points and a horizontal line. */
export const areaPath = (points: Points, base: number): string =>
  runsOf(points)
    .map((run) => `M${[...run, ...run.map(({ x }) => ({ x, y: base })).reverse()].map(write).join('L')}Z`)
    .join('');

/** A part of a ring around 0,0. The angles are clockwise from the top, the second one the larger. */
export function ringPath(from: number, to: number, inner: number, outer: number): string {
  const at = (angle: number, radius: number) =>
    write({ x: radius * Math.sin(angle), y: -radius * Math.cos(angle) });
  const arc = (radius: number, large: boolean, clockwise: boolean, end: number) =>
    `A${round(radius)},${round(radius)},0,${Number(large)},${Number(clockwise)},${at(end, radius)}`;
  const angle = to - from;
  // An arc cannot come back to its start: two halves.
  if (angle > 2 * Math.PI - 1e-6) {
    const circle = (radius: number, clockwise: boolean) =>
      `M${at(from, radius)}${[from + Math.PI, from].map((end) => arc(radius, true, clockwise, end)).join('')}`;
    return `${circle(outer, true)}${circle(inner, false)}Z`;
  }
  // Too thin for an arc.
  if (angle <= 1e-6) return `M${at(from, outer)}L${at(to, inner)}Z`;
  // Almost the whole: once rounded, its two ends may be one point, between which no arc is drawn. Two halves again.
  if (angle > 1.9 * Math.PI) {
    const middle = from + angle / 2;
    const there = [middle, to].map((end) => arc(outer, false, true, end)).join('');
    const back = [middle, from].map((end) => arc(inner, false, false, end)).join('');
    return `M${at(from, outer)}${there}L${at(to, inner)}${back}Z`;
  }
  const large = angle >= Math.PI;
  return `M${at(from, outer)}${arc(outer, large, true, to)}L${at(to, inner)}${arc(inner, large, false, from)}Z`;
}
