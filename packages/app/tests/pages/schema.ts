import { DefinitionError, newDefinition, parseDefinition } from '@mapstudio/core';

// Reads a definition that is valid, then one that is not.
const { pages } = parseDefinition(newDefinition('page-1'));
let refused = '';
try {
  parseDefinition({ ...newDefinition('page-1'), pages: 1 });
} catch (error) {
  if (error instanceof DefinitionError) refused = `definition ${error.code}`;
}
document.querySelector('main')?.append(`valid: ${pages[0]?.id}; refused: ${refused}`);
