/** What is read, whatever the way it is written: no accent, no invisible character, « ¹² » and « １２ » are 12. */
export const fold = (text: string): string => text.normalize('NFKD').replace(/[\p{M}\p{Cf}]/gu, '');

// Without accents. « Un » and « une » are articles, « neuve » is not a number, « neuf » always is one.
const WORD = [
  'zeros?|deux|trois|quatre|cinq|six|sept|huit|neufs?|dix|onze|douze|treize|quatorze|quinze|seize',
  'vingts?|trente|quarante|cinquante|soixante|septante|huitante|octante|nonante|cents?|mill?e|milliers?',
  '(?:m|b|tr)illi(?:on|ard)s?|pourcents?',
  '(?:deux|trois|quatr|cinqu|six|sept|huit|neuv|dix|onz|douz|treiz|quatorz|quinz|seiz|vingt|trent|quarant|cinquant|soixant|cent|mill|milli(?:on|ard)|un)iemes?(?:ment)?',
  '(?:huit|neuv|diz|douz|quatorz|quinz|vingt|trent|quarant|cinquant|soixant|cent)aines?',
  'seconde?s?|demi(?:e?s?)|moities?|tiers(?!-lieux?)|quarts?|paires?|couples?|duos?|trios?',
  '(?:re|de)?doubl(?:e|es|er|ee|ees|ement|ent|ait|ant)|(?:tri|quadru|quintu|sextu|septu|octu|nonu|decu|centu)pl(?:e|es|er|ee|ees|ement|ent|ait|ant)',
  // The most common ones in English, but « four », « six » and « second ».
  // ponytail: no letters apart, « d o u z e », and no other language. What shows a free text says it was not checked.
  'two|three|five|seven|eight|nine|ten|eleven|twelve|(?:thir|four|fif|six|seven|eigh|nine)teen',
  '(?:twen|thir|for|fif|six|seven|eigh|nine)ty|hundreds?|thousands?',
].join('|');
const DIGITS = '\\p{N}{1,3}(?: \\p{N}{3})+(?!\\p{N})(?:[.,]\\p{N}+)?|\\p{N}+(?:[.,\u2044]\\p{N}+)*';
const ALONE = '(?!\\p{L})';
// « Vingt et un mille » and « 12 millions » are one number.
const NUMBER = new RegExp(
  `(?:${DIGITS}|(?<!\\p{L})(?:${WORD})${ALONE})(?:[ -](?:(?:${WORD})|et (?:une?|onze)|une?(?<=-une?))${ALONE})*|(?<!\\p{L})(?:une? ?[%‰]|numero une?${ALONE})`,
  'giu',
);
const ROMAN =
  /(?<![\p{L}\p{N}])(?=[IVXLCDM]{2})M{0,3}(?:CM|CD|D?C{0,3})(?:XC|XL|L?X{0,3})(?:IX|IV|V?I{0,3})(?:es?|er|eme)?(?![\p{L}\p{N}])/gu;
// In small letters, those of centuries and chapters only: « mi », « ml », « ci », « mix » and « vie » are not numbers.
const SMALL_ROMAN =
  /(?<![\p{L}\p{N}])(?=[ivx]{2})(?!vies?(?!\p{L}))x{0,3}(?:ix|iv|v?i{0,3})(?:es?|er|eme)?(?![\p{L}\p{N}])/giu;
const HOLE = /\{f\d{1,3}\.[a-z-]{1,64}\}/g;

const numbersIn = (text: string) => {
  const read = fold(text.replace(HOLE, '|'));
  // The same one may be found twice: once in capital letters.
  const found = new Map(
    [ROMAN, SMALL_ROMAN, NUMBER].flatMap((all) => [...read.matchAll(all)].map((one) => [one.index, one])),
  );
  return [...found.values()].sort((a, b) => a.index - b.index).map(([number]) => number);
};
const same = (number: string) => number.toLowerCase().replaceAll(' ', '').replaceAll('.', ',');

/**
 * The numbers written in a text, in digits or in French words. `allowed`: a text that may repeat them.
 * The holes of a sentence, « {f1.change} », are not numbers.
 */
export function figuresIn(text: string, allowed = ''): string[] {
  const known = new Set(numbersIn(allowed).map(same));
  return numbersIn(text).filter((number) => !known.has(same(number)));
}
