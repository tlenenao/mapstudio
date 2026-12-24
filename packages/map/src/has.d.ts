// The switches of the SDK, which it does not declare. To check again at each of its updates.
declare module '@arcgis/core/core/has.js' {
  const has: { add(name: string, value: boolean, now: boolean, force: boolean): void };
  export default has;
}
