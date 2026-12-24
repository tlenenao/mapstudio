import type { SvgNode } from '@mapstudio/core';
import { createElement, type ReactNode } from 'react';

const camel = (name: string) => name.replace(/-(.)/g, (_, letter: string) => letter.toUpperCase());
const nodeOf = ({ tag, attributes, children }: SvgNode, key: number, named: object = {}): ReactNode =>
  createElement(
    tag,
    {
      key,
      ...Object.fromEntries(Object.entries(attributes).map(([name, value]) => [camel(name), value])),
      ...named,
    },
    ...children.map((child, i) => (typeof child === 'string' ? child : nodeOf(child, i))),
  );

// Null: decorative. The root carries the font, the size and the colour of its labels.
export const Drawing = ({ node, alt }: { node: SvgNode; alt: string | null }): ReactNode =>
  nodeOf(node, 0, alt === null ? { 'aria-hidden': true } : { role: 'img', 'aria-label': alt });
