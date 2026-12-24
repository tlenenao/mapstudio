import type { SvgNode } from '@mapstudio/core';
import { createElement, type ReactNode } from 'react';

const camel = (name: string) => name.replace(/-(.)/g, (_, letter: string) => letter.toUpperCase());
const nodeOf = ({ tag, attributes, children }: SvgNode, key: number): ReactNode =>
  createElement(
    tag,
    { key, ...Object.fromEntries(Object.entries(attributes).map(([name, value]) => [camel(name), value])) },
    ...children.map((child, i) => (typeof child === 'string' ? child : nodeOf(child, i))),
  );

// Null: decorative.
export function Drawing({ node, alt }: { node: SvgNode; alt: string | null }): ReactNode {
  const { viewBox } = node.attributes;
  return (
    <svg
      viewBox={viewBox}
      role={alt === null ? undefined : 'img'}
      aria-label={alt ?? undefined}
      aria-hidden={alt === null || undefined}
    >
      {node.children.map((child, i) => (typeof child === 'string' ? child : nodeOf(child, i)))}
    </svg>
  );
}
