/** The same text without what nobody sees: a sign between two letters hides a word from a pattern. */
export const withoutInvisible = (value: string): string =>
  value.replace(/[\p{Cf}\p{Default_Ignorable_Code_Point}]/gu, '');

/**
 * The same text, each hole being a sign that makes neither an address nor a number with what is beside it, and that
 * hides none. As long, so that a place in one is the same in the other.
 */
export const withoutHoles = (text: string): string =>
  text.replace(/\{[^{}]*\}/g, (hole, at: number) => {
    // A letter beside it stays the first one, or the last one, of its word.
    const [before, after] = [text.slice(0, at), text.slice(at + hole.length)];
    const start = /[\p{L}\p{N}]$/u.test(before) ? ' ' : 'x';
    return `${start}${'·'.repeat(hole.length - 2)}${/^[\p{L}\p{N}]/u.test(after) ? ' ' : 'x'}`;
  });

// What follows the name of a secret: a word, or several between quotes.
const VALUE = String.raw`["']?\s*(?:[=:]\s*)?(?:"[^"]*"?|'[^']*'?|\S+)`;
// French typography puts a space before a colon: « Secret : dossiers » is a name, "secret: dossiers" is not.
const SECRETS = [
  String.raw`authorization["']?\s*[=:].*`,
  String.raw`(?<!\p{L})bearer(?:\s*[=:]|\s|%20|\+)\s*\S*`,
  String.raw`(?<!\p{L})(?:basic|negotiate)\s*[ :]\s*\S{4,}`,
  String.raw`(?:token|password|passwd|mot de passe|api[ _-]?key)(?=["']?\s*[=:])${VALUE}`,
  String.raw`(?<!\p{L})(?:pwd|mdp|jeton|secret|username|login)(?=["']?(?:\s*=|:))${VALUE}`,
  // Everyday words too: « le chiffre clé: total des réparations », « filtre user: tous ». After a colon, one plain word
  // of the language is not a secret. A digit, a sign, or a capital in the middle may be one.
  String.raw`(?<!\p{L})(?:key|cl[ée]|sig|signature|user)(?=["']?(?:\s*=|:))(?!:\s*(?-i:\p{L}\p{Ll}{0,14})[.,;!?]?(?!\S))${VALUE}`,
];
const SECRET = new RegExp(SECRETS.join('|'), 'iu');
// Addresses with spaces inside, or with too few slashes.
const SPACED = [
  String.raw`(?<!\p{L})(?:https?|ftps?|wss?|ldaps?|smb|file)(?:\s*:\s*[\\/][\\/\s]*\S*|:\S*)`,
  String.raw`(?<!\S)\S+(?:\s+\.\s+[\p{L}\p{N}]\S*)+`,
];
const LINES = new RegExp([...SECRETS, ...SPACED].join('|'), 'giu');

const ENDINGS =
  'com|org|net|edu|gov|gouv|int|info|biz|eu|fr|be|ch|ca|lu|mc|de|uk|es|it|nl|pt|us|re|gp|gf|mq|nc|pf|io|dev|app|cloud|example|test|invalid|localhost|local|localdomain|lan|intra|intranet|internal|corp|home';
const WORDS = [
  // Slashes of an address, written as such or escaped.
  String.raw`//|\\\\|%(?:25|3a|2f|5c|40|3d)`,
  String.raw`[^\s@]@\p{L}`,
  String.raw`^\W{0,9}www\.|(?<!\p{L})localhost(?!\p{L})|(?:feature|map)server`,
  // The folders of a machine, and the usual ones of a server.
  String.raw`(?<![\p{L}\p{N}])[a-z]:[\\/]|^\W{0,9}/[\w.-]+/`,
  String.raw`(?:^|/)(?:arcgis|portal|rest|sharing|webadaptor)/|/(?:arcgis|portal|rest|sharing|webadaptor)(?![\p{L}\p{N}])`,
  // A port.
  String.raw`[\p{L}\d-]:\d{4,5}(?!\d)|\p{L}[\w.-]{0,99}:\d+/`,
  String.raw`(?<!\d)\d{1,3}(?:\.\d{1,3}){3}(?!\d)|(?:[\da-f]{1,4}:){3}`,
  // The name of a machine: a known ending, or three parts.
  String.raw`[\p{L}\p{N}-]\.(?:${ENDINGS})(?![\p{L}\p{N}])`,
  String.raw`[\p{L}\p{N}-]{2,63}\.[\p{L}\p{N}-]{2,63}\.\p{L}{2}`,
  // An identifier. « Saint-Remy-en-Bouzemont-Saint-Genest-et-Isson » has no digit.
  String.raw`(?=[\w=-]{0,31}\d)[\w=-]{32}`,
];
const WORD = new RegExp(WORDS.join('|'), 'iu');
// « St.Denis », « p.ex. » and « Eff.moyen » are abbreviations, "srv.workshop" is not.
// Nor is a sentence without its space: « compare janvier.février », « 2024.puis 2025 ». No machine has an accent.
const MACHINE = /[\p{L}\p{N}-]{2}\.\p{Ll}[\p{L}\p{N}-]/u;
const ABBREVIATION = /(?<![\p{L}\p{N}-])\p{Lu}\p{Ll}{1,3}\.\p{Ll}+(?![\p{L}\p{N}.-])/gu;
const UNSPACED =
  /^(?:\d{4}|[\p{L}’']{2,}(?=\.\p{L}*[^\p{ASCII}])|(?=\p{L}*[^\p{ASCII}’'])[\p{L}’']{2,})\.\p{Ll}[\p{L}’']*[.,;:!?]?$/u;
const isAddress = (word: string) =>
  WORD.test(word) || (!UNSPACED.test(word) && MACHINE.test(word.replace(ABBREVIATION, '')));

/**
 * A text without its addresses, those of a person and of a folder included, nor its tokens and passwords: « … » takes
 * their place. Letters that only look like ours are read too. Unchanged when it holds none.
 */
export function withoutAddress(value: string): string {
  const read = withoutInvisible(value).normalize('NFKC');
  const safe = read.replace(LINES, '…').replace(/\S+/gu, (word) => (isAddress(word) ? '…' : word));
  return safe === read ? value : safe;
}
export const holdsAddress = (value: string): boolean => withoutAddress(value) !== value;
/** Whether the text around the holes is an address or a secret. For a secret, a hole may also be only a space. */
export const holdsAddressAround = (text: string): boolean =>
  holdsAddress(withoutHoles(text)) ||
  SECRET.test(withoutInvisible(text.replace(/\{[^{}]*\}/g, ' ')).normalize('NFKC'));
