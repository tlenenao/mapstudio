import { charterOfTheme } from '@mapstudio/core';

// Of the import of a theme, once an application is chosen. On demand.
export { charterOfTheme };
export type Read = NonNullable<ReturnType<typeof charterOfTheme>>;
