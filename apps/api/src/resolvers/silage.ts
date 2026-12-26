import { requireUser, type GraphQLContext } from '../auth/context';
import type { SilageCutRequest, SilageService } from '../services/silageService';

export interface SilageResolverDeps {
  silageService: SilageService;
}

/** v4.3: when the weather allows grass to be cut and wilted to target dry matter. */
export function createSilageResolvers({ silageService }: SilageResolverDeps) {
  return {
    Query: {
      silagePlan: (
        _: unknown,
        args: { farmId: string; fieldId?: string | null; input: SilageCutRequest },
        ctx: GraphQLContext,
      ) => silageService.plan(requireUser(ctx).id, args.farmId, args.fieldId ?? null, args.input),
    },
  };
}
