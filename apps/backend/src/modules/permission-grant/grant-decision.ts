export type PermissionGrantDecision = 'allow' | 'deny' | 'no-grant';

/** Same membership as buildPrefixChain, without materializing all slug prefixes. */
export const matchesGrantTarget = (target: string, slug: string): boolean =>
  target === '*' ||
  target === slug ||
  (target.endsWith('.*') && slug.startsWith(target.slice(0, -1)));

function getSpecificity(target: string): number {
  if (target === '*') {
    return 0;
  }

  if (target.endsWith('.*')) {
    return target.split('.').length * 2;
  }

  return target.split('.').length * 2 + 1;
}

export function evaluateAgainstGrants(
  grants: Array<{ target: string; effect: 'ALLOW' | 'DENY' }>,
  slug: string,
): PermissionGrantDecision {
  if (grants.length === 0) {
    return 'no-grant';
  }

  const matches = grants.filter((grant) =>
    matchesGrantTarget(grant.target, slug),
  );

  if (matches.length === 0) {
    return 'no-grant';
  }

  const highestSpecificity = Math.max(
    ...matches.map((grant) => getSpecificity(grant.target)),
  );
  const mostSpecificMatches = matches.filter(
    (grant) => getSpecificity(grant.target) === highestSpecificity,
  );

  if (mostSpecificMatches.some((grant) => grant.effect === 'DENY')) {
    return 'deny';
  }

  return 'allow';
}

/** Deliberately narrower than the normal client editor. A preview of a single
 * read-only target requires an explicit allow and never lifts sensitivity. */
export function previewReadOnly(
  policy: {
    capabilities: readonly string[];
    targets: readonly string[];
    allowSensitive: boolean;
  },
  grants: readonly {
    target: string;
    effect: 'ALLOW' | 'DENY';
    action: string;
  }[],
  field: { slug: string; isSensitive: boolean; archivedAt: number | null },
): boolean {
  return (
    policy.capabilities.length === 1 &&
    policy.capabilities[0] === 'preferences:read' &&
    policy.targets.length === 1 &&
    policy.targets[0] === field.slug &&
    policy.allowSensitive === false &&
    field.isSensitive === false &&
    field.archivedAt === null &&
    evaluateAgainstGrants(
      grants.filter((rule) => rule.action === 'READ'),
      field.slug,
    ) === 'allow'
  );
}
