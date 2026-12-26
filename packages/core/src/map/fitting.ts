type Size = { width: number; height: number };
/**
 * The nominal scale at which an extent, in metres of map, is whole in a frame, in millimetres. `rotation`: of the
 * ground in the frame, in degrees.
 */
export function fittingScale({ width, height }: Size, frame: Size, rotation = 0): number {
  const angle = (rotation * Math.PI) / 180;
  const [cos, sin] = [Math.abs(Math.cos(angle)), Math.abs(Math.sin(angle))];
  const [across, down] = [width * cos + height * sin, width * sin + height * cos];
  return Math.max(across / frame.width, down / frame.height) * 1000;
}
