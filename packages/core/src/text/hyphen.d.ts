// The path is complete, and the export is the default one: Node reads this package without a bundler.
declare module 'hyphen/fr/index.js' {
  const french: {
    hyphenateSync(text: string, options?: { hyphenChar?: string; minWordLength?: number }): string;
  };
  export default french;
}
