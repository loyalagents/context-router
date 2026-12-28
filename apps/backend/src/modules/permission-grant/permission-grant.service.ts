import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import {
  GrantAction,
  GrantEffect,
} from '@/domains/shared/storage/storage-types';
import { PermissionGrantRepository } from './permission-grant.repository';
import { MANAGED_MCP_CLIENT_KEYS } from './permission-grant.constants';

import { evaluateAgainstGrants, type PermissionGrantDecision } from './grant-decision';
export { matchesGrantTarget, type PermissionGrantDecision } from './grant-decision';
export interface PermissionGrantReader {
  findMatchingGrantsForSlug?(
    userId: string,
    clientKey: string,
    action: GrantAction,
    slug: string,
  ): Promise<Array<{ target: string; effect: GrantEffect }>>;
  findMatchingGrants(
    userId: string,
    clientKey: string,
    action: GrantAction,
    prefixChain: string[],
  ): Promise<Array<{ target: string; effect: GrantEffect }>>;
  findByUserClientAction(
    userId: string,
    clientKey: string,
    action: GrantAction,
  ): Promise<Array<{ target: string; effect: GrantEffect }>>;
}
type PermissionGrantActionInput =
  | GrantAction
  | 'read'
  | 'suggest'
  | 'write'
  | 'define';
export const PERMISSION_GRANT_TARGET_PATTERN =
  /^\*$|^[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)*(?:\.\*)$|^[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)+$/;

@Injectable()
export class PermissionGrantService {
  constructor(
    @Inject(PermissionGrantRepository)
    private readonly repository: PermissionGrantReader,
  ) {}

  buildPrefixChain(slug: string): string[] {
    const segments = slug.split('.');
    const chain = [slug];

    for (let i = segments.length - 1; i >= 1; i -= 1) {
      chain.push(`${segments.slice(0, i).join('.')}.*`);
    }

    chain.push('*');
    return chain;
  }

  async evaluateAccess(
    userId: string,
    clientKey: string,
    action: PermissionGrantActionInput,
    slug: string,
  ): Promise<PermissionGrantDecision> {
    const grants = this.repository.findMatchingGrantsForSlug
      ? await this.repository.findMatchingGrantsForSlug(
          userId,
          clientKey,
          this.normalizeAction(action),
          slug,
        )
      : await this.repository.findMatchingGrants(
          userId,
          clientKey,
          this.normalizeAction(action),
          this.buildPrefixChain(slug),
        );

    return evaluateAgainstGrants(grants, slug);
  }

  async filterSlugsByAccess(
    userId: string,
    clientKey: string,
    action: PermissionGrantActionInput,
    slugs: string[],
  ): Promise<string[]> {
    const grants = await this.repository.findByUserClientAction(
      userId,
      clientKey,
      this.normalizeAction(action),
    );

    return slugs.filter(
      (slug) => evaluateAgainstGrants(grants, slug) !== 'deny',
    );
  }

  private normalizeAction(action: PermissionGrantActionInput): GrantAction {
    return action.toUpperCase() as GrantAction;
  }

  assertValidTarget(target: string): void {
    if (PERMISSION_GRANT_TARGET_PATTERN.test(target)) {
      return;
    }

    throw new BadRequestException(
      `Invalid permission grant target: "${target}". Expected "*", "<category>.*", "<nested.prefix>.*", or an exact slug.`,
    );
  }

  assertManagedClientKey(clientKey: string): void {
    if ((MANAGED_MCP_CLIENT_KEYS as readonly string[]).includes(clientKey)) {
      return;
    }

    throw new BadRequestException(
      `Invalid permission grant clientKey: "${clientKey}". Expected one of: ${MANAGED_MCP_CLIENT_KEYS.join(', ')}`,
    );
  }
}
