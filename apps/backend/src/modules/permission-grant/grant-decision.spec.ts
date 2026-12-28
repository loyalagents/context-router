import {
  previewPermissions,
  type EditableAuthority,
} from '../../local-ui/local-ui-mcp-permissions';
import { previewReadOnly, evaluateAgainstGrants } from './grant-decision';

describe('detached read-only preview', () => {
  const slug = 'response.format';
  const policy = {
    capabilities: ['preferences:read'] as ['preferences:read'],
    allowSensitive: false,
    targets: [slug],
  };
  it.each([
    ['ALLOW', false, true],
    ['DENY', false, false],
    ['ALLOW', true, false],
  ] as const)(
    'matches the CR editor with %s, sensitive=%s',
    async (effect, isSensitive, expected) => {
      const field = {
        id: 'field',
        namespace: 'demo',
        ownerUserId: 'example',
        slug,
        displayName: null,
        displayNameTruncated: false,
        isSensitive,
        archivedAt: null,
      };
      const snapshot: EditableAuthority = {
        client: {
          id: 'test',
          label: 'Example',
          generation: 1,
          revoked: false,
          policy,
        },
        status: 'AVAILABLE',
        catalogStatus: 'AVAILABLE',
        catalogRevision: '1',
        adminRevision: '1',
        revision: '1',
        catalog: [field],
        definitions: [field],
        grants: [
          {
            id: '1',
            target: '*',
            effect: 'DENY',
            action: 'READ',
            createdAt: 0,
            updatedAt: 0,
          },
          {
            id: '2',
            target: slug,
            effect,
            action: 'READ',
            createdAt: 0,
            updatedAt: 0,
          },
        ],
      };
      // Preview evaluates the supplied snapshot only. No login or store is needed.
      const editor = await previewPermissions(
        snapshot,
        policy,
        [],
        null!,
        'example',
      );
      expect(editor.after.counts.read).toBe(Number(expected));
      expect(previewReadOnly(policy, snapshot.grants, field)).toBe(expected);
      expect(
        previewReadOnly(policy, snapshot.grants, {
          ...field,
          slug: 'work.project',
        }),
      ).toBe(false);
      expect(
        previewReadOnly(policy, snapshot.grants, { ...field, archivedAt: 1 }),
      ).toBe(false);
      expect(previewReadOnly(policy, [], field)).toBe(false);
    },
  );
  it('retains ordinary no-grant semantics, specificity and deny precedence', () => {
    expect(evaluateAgainstGrants([], slug)).toBe('no-grant');
    expect(
      evaluateAgainstGrants(
        [
          { target: 'response.*', effect: 'DENY' },
          { target: slug, effect: 'ALLOW' },
        ],
        slug,
      ),
    ).toBe('allow');
    expect(
      evaluateAgainstGrants(
        [
          { target: slug, effect: 'DENY' },
          { target: slug, effect: 'ALLOW' },
        ],
        slug,
      ),
    ).toBe('deny');
  });
});
