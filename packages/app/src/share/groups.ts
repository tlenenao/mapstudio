import type { PortalClient, PortalGroup } from '@mapstudio/data';

const LONGEST = 15_000;
/** Those of the person, by name. Null: the Portal does not say them. */
export async function groupsOf(client: PortalClient): Promise<PortalGroup[] | null> {
  try {
    const { groups } = await client.person(AbortSignal.timeout(LONGEST));
    if (!Array.isArray(groups)) return [];
    return groups
      .filter((group) => typeof group?.id === 'string')
      .map(({ id, title }) => ({ id, title: typeof title === 'string' ? title.trim() : '' }))
      .sort((a, b) => a.title.localeCompare(b.title, 'fr'));
  } catch {
    return null;
  }
}
