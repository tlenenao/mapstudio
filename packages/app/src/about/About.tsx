import { type ReactNode, useEffect } from 'react';
import { Link } from 'wouter';
import { texts } from '../texts/about.ts';
import { texts as common } from '../texts.ts';
import styles from './about.module.css';

const { accessibility, data, licences } = texts;
const PARTS = [
  ['accessibilite', accessibility.title],
  ['donnees', data.title],
  ['licences', licences.title],
] as const;

type PartProps = { id: string; title: string; todo: string; children: ReactNode };
function Part({ id, title, todo, children }: PartProps) {
  return (
    <section aria-labelledby={id}>
      <h2 id={id} tabIndex={-1}>
        {title}
      </h2>
      <p className={styles.todo}>
        <strong>{texts.todo}</strong> {todo}
      </p>
      {children}
    </section>
  );
}

/** Before the sign-in: it asks nothing of the Portal nor of the service. */
export default function About(): ReactNode {
  // The browser looked for the part before this page was there.
  useEffect(() => document.getElementById(location.hash.slice(1))?.focus(), []);
  return (
    <main className={styles.about}>
      <Link href="/">{common.notFound.home}</Link>
      <h1>{texts.title}</h1>
      <p>{texts.intro}</p>
      <nav aria-label={texts.parts}>
        <ul>
          {PARTS.map(([id, title]) => (
            <li key={id}>
              <a href={`#${id}`}>{title}</a>
            </li>
          ))}
        </ul>
      </nav>
      <p>{texts.contact}</p>
      <Part id="accessibilite" title={accessibility.title} todo={accessibility.todo}>
        {accessibility.paragraphs.map((text) => (
          <p key={text}>{text}</p>
        ))}
      </Part>
      <Part id="donnees" title={data.title} todo={data.todo}>
        <p>{data.intro}</p>
        {[data.kept, data.read, data.device, data.time].map(({ title, items }) => (
          <div key={title}>
            <h3>{title}</h3>
            <ul>
              {items.map((text) => (
                <li key={text}>{text}</li>
              ))}
            </ul>
          </div>
        ))}
      </Part>
      <Part id="licences" title={licences.title} todo={licences.todo}>
        <p>{licences.intro}</p>
        <dl>
          {licences.items.map(([name, licence]) => (
            <div key={name}>
              <dt>{name}</dt>
              <dd>{licence}</dd>
            </div>
          ))}
        </dl>
        {licences.paragraphs.map((text) => (
          <p key={text}>{text}</p>
        ))}
      </Part>
    </main>
  );
}
