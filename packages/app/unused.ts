import { readFileSync } from 'node:fs';
import type { Plugin } from 'vite';

// Parts of packages that the application never asks for, and that the build cannot leave out by itself. Whoever asks for
// one is told so at once. The build stops when a file no longer holds what is left out of it, and when it has no such file.
// Only the build leaves them out: `vite dev` and Vitest keep the whole Zod, whose own messages are then in English.
const REFUSE = '{ throw new Error("not in this build"); }';
const refuse = (names: string[]) => names.map((name) => `export function ${name}() ${REFUSE}`).join('\n');
/** The file, with this instead of the one part that `what` finds. */
function instead(source: string, what: RegExp, by: string): string {
  if (source.split(what).length !== 2) throw new Error(`Not once in this version: ${what}`);
  return source.replace(what, () => by);
}
/** This instead of the whole file, which must have the one part that `what` finds. */
const only = (source: string, what: RegExp, by: string): string => instead(source, what, '') && by;
type Part = readonly [what: RegExp, by: string];
const replaced = (source: string, parts: readonly Part[]): string =>
  parts.reduce((text, [what, by]) => instead(text, what, by), source);
// The methods of the schemas of Zod that no schema of ours calls. The formats also have their function: `z.uuid()`.
const METHODS =
  'and catch exactOptional nonoptional prefault readonly describe meta exactPartial required encode decode encodeAsync decodeAsync safeEncode safeDecode safeEncodeAsync safeDecodeAsync email jwt emoji guid uuid uuidv4 uuidv6 uuidv7 nanoid cuid cuid2 ulid base64 base64url xid ksuid ipv4 ipv6 cidrv4 cidrv6 e164 datetime duration time lowercase uppercase normalize toUpperCase slugify includes startsWith endsWith isOptional isNullable nullish or with apply brand register overwrite parseAsync safeParseAsync validateAsync keyof passthrough loose strict strip catchall merge safeExtend omit rest step safe finite'.split(
    ' ',
  );
// The commands of TipTap that neither its keys nor ours ask for.
const COMMANDS =
  'blur clearContent cut deleteNode deleteRange enter forEach insertDefaultBlock joinDown joinItemBackward joinItemForward joinTextblockBackward joinTextblockForward joinUp keyboardShortcut lift liftListItem resetAttributes selectParentNode setContent setMeta setNodeSelection setTextDirection sinkListItem toggleList toggleNode toggleWrap unsetAllMarks unsetTextDirection updateDecorations wrapIn wrapInList'.split(
    ' ',
  );
export const UNUSED: [RegExp, (source: string) => string][] = [
  // Zod can also write its schemas in JSON Schema. The first two make a method, for whoever only validates too: that
  // method throws.
  [
    /[/\\]zod[/\\]v4[/\\]core[/\\]to-json-schema\.js$/,
    () =>
      [
        ...['createStandardJSONSchemaMethod', 'createToJSONSchemaMethod'].map(
          (name) => `export const ${name} = () => () => ${REFUSE};`,
        ),
        refuse(['extractDefs', 'finalize', 'handleUnrepresentable', 'initializeContext', 'processSchema']),
      ].join('\n'),
  ],
  [
    /[/\\]zod[/\\]v4[/\\]core[/\\]json-schema-processors\.js$/,
    (source) =>
      refuse([...source.matchAll(/^export (?:const|function) (\w+)/gm)].map(([, name = '']) => name)),
  ],
  // Its messages in English, which no screen shows: the name of the problem is enough.
  [
    /[/\\]zod[/\\]v4[/\\]locales[/\\]en\.js$/,
    (source) =>
      only(
        source,
        /^export default function \(\) \{\s*return \{\s*localeError: error\(\),\s*\};\s*\}/m,
        'export default () => ({ localeError: ({ code }) => code });',
      ),
  ],
  // Its two other forms of the problems: ours reads the list.
  [
    /[/\\]zod[/\\]v4[/\\]core[/\\]errors\.js$/,
    (source) =>
      replaced(
        source,
        ['flattenError', 'formatError'].map(
          (name): Part => [
            new RegExp(`^export function ${name}\\([\\s\\S]*?^}`, 'm'),
            `export function ${name}() ${REFUSE}`,
          ],
        ),
      ),
  ],
  // Its schemas of objects that write their own code: `jitless`, in core, already turns them into the plain ones. And what
  // follows a value that holds itself, which JSON cannot write.
  [
    /[/\\]zod[/\\]v4[/\\]classic[/\\]schemas\.js$/,
    (source) =>
      replaced(source, [
        [/core\.\$ZodObjectJIT\.init\(/, 'core.$ZodObject.init('],
        [/^ {8}core\.config\(\{ memoizer: core\.memoizer\(\) \}\);\n/m, ' {}\n'],
        ...METHODS.map(
          (name): Part => [
            new RegExp(`^ {4}(?:async )?${name}(?:\\(|: ).*\\{\\n[\\s\\S]*?^ {4}\\},\\n`, 'm'),
            '',
          ],
        ),
      ]),
  ],
  // The history of ProseMirror. TipTap marks its steps after a rule of typing, but the editor of a text has neither.
  [
    /[/\\]prosemirror-history[/\\]dist[/\\]index\.js$/,
    (source) =>
      only(
        source,
        /^function closeHistory\(tr\) \{\s*return tr\.setMeta\(closeHistoryKey, true\);\s*\}/m,
        'export const closeHistory = (change) => change;',
      ),
  ],
  // The changes of TanStack Query and its lists read page by page: the application only reads. A client makes and clears
  // the cache of the changes, and asks it for those that wait.
  [
    /[/\\]@tanstack[/\\]query-core[/\\]build[/\\]modern[/\\]mutationCache\.js$/,
    (source) =>
      only(
        source,
        /^export \{ MutationCache \};/m,
        'export class MutationCache { clear() {} findAll() { return []; } resumePausedMutations() {} }',
      ),
  ],
  [
    /[/\\]@tanstack[/\\]query-core[/\\]build[/\\]modern[/\\]infiniteQueryBehavior\.js$/,
    (source) =>
      only(
        source,
        /^export \{ hasNextPage, hasPreviousPage, infiniteQueryBehavior \};/m,
        refuse(['hasNextPage', 'hasPreviousPage', 'infiniteQueryBehavior']),
      ),
  ],
  // What is dropped in a text, which its editor refuses.
  [
    /[/\\]prosemirror-view[/\\]dist[/\\]index\.js$/,
    (source) => instead(source, /^function handleDrop\([\s\S]*?^}/m, `function handleDrop() ${REFUSE}`),
  ],
  // The steps that change one attribute, or the marks of a whole node. The commands of TipTap write the node again.
  [
    /[/\\]prosemirror-transform[/\\]dist[/\\]index\.js$/,
    (source) =>
      replaced(source, [
        ...['AddNodeMarkStep', 'RemoveNodeMarkStep', 'AttrStep', 'DocAttrStep'].flatMap((name): Part[] => [
          [new RegExp(`^class ${name} extends Step \\{[\\s\\S]*?^}`, 'm'), `class ${name} {}`],
          [new RegExp(`^Step\\.jsonID\\("\\w+", ${name}\\);\\n`, 'm'), ''],
        ]),
        ...['setNodeAttribute', 'setDocAttribute', 'addNodeMark', 'removeNodeMark'].map(
          (name): Part => [new RegExp(`^ {4}${name}\\(.*\\) \\{\\n[\\s\\S]*?^ {4}\\}\\n`, 'm'), ''],
        ),
      ]),
  ],
  // Requests of the REST library: only `rawRequest` is called, with none of its former options, and the list of the servers
  // that need a first request for their cookies, which only `request` fills, stays empty.
  [
    /[/\\]arcgis-rest-request[/\\]dist[/\\]esm[/\\]utils[/\\]warn-deprecated-request-options\.js$/,
    (source) =>
      only(
        source,
        /^export function warnOnDeprecatedRequestOptions\(/m,
        'export const warnOnDeprecatedRequestOptions = () => {};',
      ),
  ],
  [
    /[/\\]arcgis-rest-request[/\\]dist[/\\]esm[/\\]utils[/\\]normalize-deprecated-request-options\.js$/,
    (source) =>
      only(
        source,
        /^export function normalizeDeprecatedRequestOptions\(/m,
        'export const normalizeDeprecatedRequestOptions = (options) => options;',
      ),
  ],
  [
    /[/\\]arcgis-rest-request[/\\]dist[/\\]esm[/\\]utils[/\\]sendNoCorsRequest\.js$/,
    (source) =>
      only(
        source,
        /^export function isNoCorsDomain\(/m,
        [
          'export const isNoCorsDomain = () => false;',
          'export const isNoCorsRequestRequired = () => false;',
          refuse(['getRegisteredNoCorsDomains', 'registerNoCorsDomains', 'sendNoCorsRequest']),
        ].join('\n'),
      ),
  ],
  // What React Aria does for a list whose lines are dragged, or that asks for more of them at its end: ours have neither. And
  // the menus that open with a long press or with the right button.
  [
    /[/\\]react-aria-components[/\\]dist[/\\]private[/\\]ListBox\.mjs$/,
    (source) =>
      replaced(source, [
        [
          /^ {4}if \(isListDraggable && dragAndDropHooks\) \{\n[\s\S]*?^ {4}\}\n/m,
          `    if (dragAndDropHooks) ${REFUSE}\n`,
        ],
        [/^ {4}if \(isListDroppable && dragAndDropHooks\) \{\n[\s\S]*?^ {4}\}\n/m, ''],
        [/(?<=function [$\w]+\$var\$ListBoxDropIndicatorWrapper\(.*\) )\{[\s\S]*?^}/m, REFUSE],
        [/(?<=function ListBoxLoadingIndicator\(.*\) )\{[\s\S]*?^}/m, REFUSE],
      ]),
  ],
  [
    /[/\\]react-aria[/\\]dist[/\\]private[/\\]interactions[/\\]useLongPress\.mjs$/,
    (source) =>
      only(
        source,
        /^export \{[$\w]+ as useLongPress\};/m,
        `export function useLongPress({ isDisabled }) { if (!isDisabled) ${REFUSE} return { longPressProps: {} }; }`,
      ),
  ],
  [
    /[/\\]react-aria[/\\]dist[/\\]private[/\\]interactions[/\\]useContextMenu\.mjs$/,
    (source) =>
      only(
        source,
        /^export \{[$\w]+ as useContextMenu\};/m,
        'export const useContextMenu = () => ({ contextMenuProps: {} });',
      ),
  ],
  // The rules of typing and of pasting, and the <style> element: the editor of a text turns them off. Its lists are its own.
  [
    /[/\\]@tiptap[/\\]core[/\\]dist[/\\]index\.js$/,
    (source) =>
      replaced(source, [
        ...['inputRulesPlugin', 'pasteRulesPlugin', 'createStyleTag'].map(
          (name): Part => [
            new RegExp(`^function ${name}\\([\\s\\S]*?^}`, 'm'),
            `function ${name}() ${REFUSE}`,
          ],
        ),
        [/^const style = `[^`]*`;/m, 'const style = "";'],
        [/^\tcreateDecorationPlugin\(\) \{[\s\S]*?^\t\}/m, '\tcreateDecorationPlugin() { return null; }'],
        [
          /^const Delete = Extension\.create\(\{[\s\S]*?^\}\);/m,
          'const Delete = Extension.create({ name: "delete" });',
        ],
        [
          /^const TextDirection = Extension\.create\(\{[\s\S]*?^\}\);/m,
          'const TextDirection = Extension.create({ name: "textDirection" });',
        ],
        [/^\t\treturn new NodePos\(\$pos, this, false, node\);/m, `\t\t${REFUSE}`],
        ...COMMANDS.map((name): Part => [new RegExp(`^\\t${name}: \\(\\) => [\\w$]+,?\\n`, 'm'), '']),
      ]),
  ],
];
// The messages of these packages, in English: no screen shows them. The class of an error and where it comes from remain in
// the console. Kept: those of the classes of ProseMirror, whose text says that a step failed, and those that TipTap compares.
const READ = /^(?:not in this build$|\[tiptap error\]: Invalid )/;
const TALKATIVE =
  /[/\\]node_modules[/\\](?:prosemirror-|@tiptap[/\\]|@tanstack[/\\]|react-(?:aria|stately)|@esri[/\\]arcgis-rest)[^\0]*\.m?js$/;
type Syntax = { type: string; start: number; end: number; [key: string]: unknown };
/** The parts of a file that only tell something to a developer. */
function messagesOf(node: unknown): (readonly [start: number, end: number, by: string])[] {
  if (Array.isArray(node)) return node.flatMap(messagesOf);
  if (typeof node !== 'object' || node === null) return [];
  const { type, start, end, callee, arguments: given } = node as Syntax & Record<'callee', Syntax>;
  const args = given as Syntax[] | undefined;
  if (type === 'NewExpression' && /^(?:Range|Reference|Syntax|Type)?Error$/.test(`${callee.name}`)) {
    const [first] = args ?? [];
    return args?.length === 1 && first && !READ.test(`${first.value}`) ? [[first.start, first.end, '']] : [];
  }
  if (type === 'CallExpression' && callee.type === 'MemberExpression') {
    const { object, property } = callee as Syntax & Record<'object' | 'property', Syntax>;
    if (object.name === 'console' && /^(?:warn|error)$/.test(`${property.name}`))
      return [[start, end, 'void 0']];
  }
  return Object.values(node).flatMap(messagesOf);
}
export function withoutUnused(unused = UNUSED): Plugin {
  const left = new Set(unused);
  return {
    name: 'without-unused',
    enforce: 'pre',
    load(id) {
      const part = unused.find(([file]) => file.test(id));
      if (!part) return null;
      left.delete(part);
      try {
        return part[1](readFileSync(id, 'utf8'));
      } catch (error) {
        throw new Error(`${id}: ${(error as Error).message}`, { cause: error });
      }
    },
    transform(code, id) {
      if (!TALKATIVE.test(id)) return null;
      const parts = messagesOf(this.parse(code).body).toSorted(([a], [b]) => b - a);
      return parts.reduce((text, [start, end, by]) => text.slice(0, start) + by + text.slice(end), code);
    },
    generateBundle() {
      if (left.size > 0)
        throw new Error(`In no file of this build: ${[...left].map(([file]) => file.source).join(', ')}`);
    },
  };
}
