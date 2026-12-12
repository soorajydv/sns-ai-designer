import type { FilterQuery } from 'mongoose';
import { Types } from 'mongoose';
import { logger } from '../../utils/logger';
import type { ActivityAction } from './garmentDesign.constants';
import type { GarmentDesignActivityFields } from './garmentDesignActivity.model';
import { GarmentDesignActivity } from './garmentDesignActivity.model';
import type { Scope } from './garmentDesign.helpers';
import { dateRange, escapeRegex } from './garmentDesign.helpers';
import type { ActivityListQuery } from './garmentDesign.validation';

export type Actor =
  | { type: 'user'; id: string; role: string }
  | { type: 'system'; id: string }
  | { type: 'share-link'; id: string };

export const systemActor: Actor = { type: 'system', id: 'worker' };
export const userActor = (scope: Scope): Actor => ({
  type: 'user',
  id: scope.userId,
  role: scope.role,
});

interface DesignRef {
  id: string;
  organizationId: string;
  customerId: string;
  title: string;
}

export class ActivityService {
  /** Recording never breaks the action being recorded; failures are logged instead. */
  async record(
    design: DesignRef,
    action: ActivityAction,
    actor: Actor,
    message: string,
    metadata?: Record<string, unknown>,
  ): Promise<void> {
    try {
      await GarmentDesignActivity.create({
        organizationId: design.organizationId,
        customerId: design.customerId,
        designId: design.id,
        designTitle: design.title,
        action,
        actorType: actor.type,
        actorId: actor.id,
        actorRole: actor.type === 'user' ? actor.role : undefined,
        message: message.slice(0, 1000),
        metadata,
      });
    } catch (error) {
      logger.error(
        `Could not record activity ${action} for design ${design.id}: ${error instanceof Error ? error.message : 'unknown error'}`,
      );
    }
  }

  private filter(scope: Scope, query: ActivityListQuery) {
    const filter: FilterQuery<GarmentDesignActivityFields> = {
      organizationId: scope.organizationId,
    };
    if (scope.role === 'customer') filter.customerId = scope.customerId;
    if (query.designId) {
      if (!Types.ObjectId.isValid(query.designId)) return null;
      filter.designId = new Types.ObjectId(query.designId);
    }
    if (query.action?.length) filter.action = { $in: query.action };
    if (query.actorType?.length) filter.actorType = { $in: query.actorType };
    if (query.actorId) filter.actorId = query.actorId;
    const createdAt = dateRange(query.from, query.to);
    if (createdAt) filter.createdAt = createdAt;
    if (query.q) {
      const pattern = new RegExp(escapeRegex(query.q), 'i');
      filter.$or = [{ designTitle: pattern }, { message: pattern }, { actorId: pattern }];
    }
    return filter;
  }

  async list(scope: Scope, query: ActivityListQuery) {
    const filter = this.filter(scope, query);
    if (!filter) {
      return {
        items: [],
        page: 1,
        pageSize: query.pageSize,
        total: 0,
        totalPages: 0,
        actionCounts: {},
      };
    }
    const sort =
      query.sort === 'createdAt' ? { createdAt: 1 as const } : { createdAt: -1 as const };
    const { action: _ignored, ...withoutAction } = filter;
    void _ignored;
    const [items, total, counts] = await Promise.all([
      GarmentDesignActivity.find(filter)
        .sort(sort)
        .skip((query.page - 1) * query.pageSize)
        .limit(query.pageSize)
        .lean(),
      GarmentDesignActivity.countDocuments(filter),
      GarmentDesignActivity.aggregate<{ _id: string; count: number }>([
        { $match: withoutAction },
        { $group: { _id: '$action', count: { $sum: 1 } } },
      ]),
    ]);
    return {
      items,
      page: query.page,
      pageSize: query.pageSize,
      total,
      totalPages: Math.ceil(total / query.pageSize),
      actionCounts: Object.fromEntries(counts.map((c) => [c._id, c.count])),
    };
  }

  async exportRows(scope: Scope, query: ActivityListQuery, limit = 5000) {
    const filter = this.filter(scope, query);
    if (!filter) return [];
    return GarmentDesignActivity.find(filter)
      .sort(query.sort === 'createdAt' ? { createdAt: 1 } : { createdAt: -1 })
      .limit(limit)
      .lean();
  }
}

export const activityService = new ActivityService();
