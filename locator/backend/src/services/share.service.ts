import { query, transaction } from '../config/database';
import { RedisCache, getRedisClient } from '../config/redis';
import logger from '../utils/logger';
import { sendPushNotification } from './notification.service';

const cache = new RedisCache(getRedisClient());

export interface ShareRequest {
  id: string;
  requesterId: string;
  ownerId: string;
  status: 'pending' | 'accepted' | 'rejected' | 'expired';
  permissionType: 'instant' | 'time_limited' | 'recurring' | 'always_on';
  durationMinutes?: number;
  recurringSchedule?: {
    days: number[]; // 0-6 (Sunday-Saturday)
    startTime: string; // HH:MM
    endTime: string; // HH:MM
  };
  message?: string;
  requestedAt: Date;
  expiresAt: Date;
  respondedAt?: Date;
}

export interface ActiveShare {
  id: string;
  ownerId: string;
  viewerId: string;
  permissionType: string;
  startTime: Date;
  endTime?: Date;
  recurringSchedule?: any;
  revokedAt?: Date;
}

/**
 * Request location sharing from another user
 */
export async function requestLocationShare(
  requesterId: string,
  ownerPhoneNumber: string,
  permissionType: 'instant' | 'time_limited' | 'recurring' | 'always_on',
  options: {
    durationMinutes?: number;
    recurringSchedule?: { days: number[]; startTime: string; endTime: string };
    message?: string;
  } = {}
): Promise<{ success: boolean; message: string; requestId?: string }> {
  try {
    // Find owner by phone number
    const ownerResult = await query(
      `SELECT id, phone_number FROM users WHERE phone_number = $1 AND deleted_at IS NULL`,
      [ownerPhoneNumber]
    );
    
    if (ownerResult.rows.length === 0) {
      return { success: false, message: 'User not found' };
    }
    
    const ownerId = ownerResult.rows[0].id;
    
    // Check if requester is trying to request from themselves
    if (requesterId === ownerId) {
      return { success: false, message: 'Cannot request location from yourself' };
    }
    
    // Check for existing pending request
    const existingRequest = await query(
      `SELECT id FROM share_requests
       WHERE requester_id = $1 AND owner_id = $2 AND status = 'pending'`,
      [requesterId, ownerId]
    );
    
    if (existingRequest.rows.length > 0) {
      return { success: false, message: 'You already have a pending request with this user' };
    }
    
    // Check for existing active share
    const existingShare = await query(
      `SELECT id FROM active_shares
       WHERE owner_id = $1 AND viewer_id = $2 AND revoked_at IS NULL
       AND (end_time IS NULL OR end_time > NOW())`,
      [ownerId, requesterId]
    );
    
    if (existingShare.rows.length > 0) {
      return { success: false, message: 'You already have an active share with this user' };
    }
    
    // Validate permission type specific requirements
    if (permissionType === 'time_limited' && !options.durationMinutes) {
      return { success: false, message: 'Duration is required for time-limited shares' };
    }
    
    if (permissionType === 'recurring' && !options.recurringSchedule) {
      return { success: false, message: 'Schedule is required for recurring shares' };
    }
    
    // Create share request
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000); // 24 hours
    
    const result = await query(
      `INSERT INTO share_requests 
       (requester_id, owner_id, status, permission_type, duration_minutes, recurring_schedule, message, expires_at)
       VALUES ($1, $2, 'pending', $3, $4, $5, $6, $7)
       RETURNING id`,
      [
        requesterId,
        ownerId,
        permissionType,
        options.durationMinutes || null,
        options.recurringSchedule ? JSON.stringify(options.recurringSchedule) : null,
        options.message || null,
        expiresAt,
      ]
    );
    
    const requestId = result.rows[0].id;
    
    // Get requester info for notification
    const requesterResult = await query(
      `SELECT phone_number FROM users WHERE id = $1`,
      [requesterId]
    );
    
    // Send push notification to owner
    await sendPushNotification(ownerId, {
      title: 'Location Share Request',
      body: `${requesterResult.rows[0].phone_number} wants to see your location`,
      data: {
        type: 'share_request',
        requestId,
        requesterId,
        permissionType,
      },
    });
    
    // Log audit
    await logAudit(requesterId, 'share_request_sent', 'share_request', requestId, {
      ownerId,
      permissionType,
    });
    
    logger.info('Share request created', { requestId, requesterId, ownerId, permissionType });
    
    return {
      success: true,
      message: 'Share request sent successfully',
      requestId,
    };
  } catch (error) {
    logger.error('Failed to create share request', { requesterId, ownerPhoneNumber, error });
    return { success: false, message: 'Failed to send share request' };
  }
}

/**
 * Accept a share request
 */
export async function acceptShareRequest(
  requestId: string,
  ownerId: string
): Promise<{ success: boolean; message: string; shareId?: string }> {
  try {
    const result = await transaction(async (client) => {
      // Get request details
      const requestResult = await client.query(
        `SELECT * FROM share_requests WHERE id = $1 AND owner_id = $2 AND status = 'pending'`,
        [requestId, ownerId]
      );
      
      if (requestResult.rows.length === 0) {
        throw new Error('Request not found or already processed');
      }
      
      const request = requestResult.rows[0];
      
      // Check if expired
      if (new Date() > new Date(request.expires_at)) {
        await client.query(
          `UPDATE share_requests SET status = 'expired' WHERE id = $1`,
          [requestId]
        );
        throw new Error('Request has expired');
      }
      
      // Update request status
      await client.query(
        `UPDATE share_requests SET status = 'accepted', responded_at = NOW() WHERE id = $1`,
        [requestId]
      );
      
      // Calculate end time for time-limited shares
      let endTime = null;
      if (request.permission_type === 'time_limited') {
        endTime = new Date(Date.now() + request.duration_minutes * 60 * 1000);
      } else if (request.permission_type === 'instant') {
        endTime = new Date(Date.now() + 5 * 60 * 1000); // 5 minutes for instant
      }
      
      // Create active share
      const shareResult = await client.query(
        `INSERT INTO active_shares 
         (owner_id, viewer_id, request_id, permission_type, end_time, recurring_schedule)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id`,
        [
          ownerId,
          request.requester_id,
          requestId,
          request.permission_type,
          endTime,
          request.recurring_schedule,
        ]
      );
      
      return { shareId: shareResult.rows[0].id, viewerId: request.requester_id };
    });
    
    // Send notification to requester
    await sendPushNotification(result.viewerId, {
      title: 'Share Request Accepted',
      body: 'Your location share request has been accepted',
      data: {
        type: 'share_accepted',
        shareId: result.shareId,
        ownerId,
      },
    });
    
    // Cache active share for quick lookup
    await cache.set(`share:${result.shareId}:active`, true, 3600);
    
    // Log audit
    await logAudit(ownerId, 'share_request_accepted', 'share_request', requestId, {
      shareId: result.shareId,
      viewerId: result.viewerId,
    });
    
    logger.info('Share request accepted', { requestId, ownerId, shareId: result.shareId });
    
    return {
      success: true,
      message: 'Share request accepted',
      shareId: result.shareId,
    };
  } catch (error) {
    logger.error('Failed to accept share request', { requestId, ownerId, error });
    return { 
      success: false, 
      message: error instanceof Error ? error.message : 'Failed to accept share request' 
    };
  }
}

/**
 * Reject a share request
 */
export async function rejectShareRequest(
  requestId: string,
  ownerId: string
): Promise<{ success: boolean; message: string }> {
  try {
    const result = await query(
      `UPDATE share_requests 
       SET status = 'rejected', responded_at = NOW()
       WHERE id = $1 AND owner_id = $2 AND status = 'pending'
       RETURNING requester_id`,
      [requestId, ownerId]
    );
    
    if (result.rows.length === 0) {
      return { success: false, message: 'Request not found or already processed' };
    }
    
    const requesterId = result.rows[0].requester_id;
    
    // Send notification to requester
    await sendPushNotification(requesterId, {
      title: 'Share Request Declined',
      body: 'Your location share request was declined',
      data: {
        type: 'share_rejected',
        requestId,
      },
    });
    
    // Log audit
    await logAudit(ownerId, 'share_request_rejected', 'share_request', requestId, {
      requesterId,
    });
    
    logger.info('Share request rejected', { requestId, ownerId });
    
    return { success: true, message: 'Share request rejected' };
  } catch (error) {
    logger.error('Failed to reject share request', { requestId, ownerId, error });
    return { success: false, message: 'Failed to reject share request' };
  }
}

/**
 * Revoke an active share
 */
export async function revokeShare(
  shareId: string,
  userId: string
): Promise<{ success: boolean; message: string }> {
  try {
    const result = await query(
      `UPDATE active_shares 
       SET revoked_at = NOW(), revoked_by = $2
       WHERE id = $1 AND (owner_id = $2 OR viewer_id = $2) AND revoked_at IS NULL
       RETURNING owner_id, viewer_id`,
      [shareId, userId]
    );
    
    if (result.rows.length === 0) {
      return { success: false, message: 'Share not found or already revoked' };
    }
    
    const share = result.rows[0];
    const otherUserId = share.owner_id === userId ? share.viewer_id : share.owner_id;
    
    // Invalidate cache
    await cache.del(`share:${shareId}:active`);
    
    // Send notification to other party
    await sendPushNotification(otherUserId, {
      title: 'Location Share Ended',
      body: 'A location share has been revoked',
      data: {
        type: 'share_revoked',
        shareId,
      },
    });
    
    // Log audit
    await logAudit(userId, 'share_revoked', 'active_share', shareId, {
      otherUserId,
    });
    
    logger.info('Share revoked', { shareId, userId });
    
    return { success: true, message: 'Share revoked successfully' };
  } catch (error) {
    logger.error('Failed to revoke share', { shareId, userId, error });
    return { success: false, message: 'Failed to revoke share' };
  }
}

/**
 * Get pending share requests for a user
 */
export async function getPendingRequests(userId: string): Promise<ShareRequest[]> {
  try {
    const result = await query(
      `SELECT 
        sr.*,
        u.phone_number as requester_phone
       FROM share_requests sr
       JOIN users u ON sr.requester_id = u.id
       WHERE sr.owner_id = $1 AND sr.status = 'pending' AND sr.expires_at > NOW()
       ORDER BY sr.requested_at DESC`,
      [userId]
    );
    
    return result.rows;
  } catch (error) {
    logger.error('Failed to get pending requests', { userId, error });
    return [];
  }
}

/**
 * Get active shares for a user (as owner or viewer)
 */
export async function getActiveShares(userId: string): Promise<ActiveShare[]> {
  try {
    const result = await query(
      `SELECT 
        s.*,
        u_owner.phone_number as owner_phone,
        u_viewer.phone_number as viewer_phone
       FROM active_shares s
       JOIN users u_owner ON s.owner_id = u_owner.id
       JOIN users u_viewer ON s.viewer_id = u_viewer.id
       WHERE (s.owner_id = $1 OR s.viewer_id = $1)
       AND s.revoked_at IS NULL
       AND (s.end_time IS NULL OR s.end_time > NOW())
       ORDER BY s.start_time DESC`,
      [userId]
    );
    
    return result.rows;
  } catch (error) {
    logger.error('Failed to get active shares', { userId, error });
    return [];
  }
}

/**
 * Check if user has permission to view another user's location
 */
export async function hasLocationPermission(
  viewerId: string,
  ownerId: string
): Promise<boolean> {
  try {
    // Check cache first
    const cacheKey = `permission:${viewerId}:${ownerId}`;
    const cached = await cache.get<boolean>(cacheKey);
    if (cached !== null) {
      return cached;
    }
    
    // Check database
    const result = await query(
      `SELECT is_share_active(id) as is_active
       FROM active_shares
       WHERE owner_id = $1 AND viewer_id = $2 AND revoked_at IS NULL
       LIMIT 1`,
      [ownerId, viewerId]
    );
    
    const hasPermission = result.rows.length > 0 && result.rows[0].is_active;
    
    // Cache result for 5 minutes
    await cache.set(cacheKey, hasPermission, 300);
    
    return hasPermission;
  } catch (error) {
    logger.error('Failed to check location permission', { viewerId, ownerId, error });
    return false;
  }
}

/**
 * Log audit event
 */
async function logAudit(
  userId: string,
  action: string,
  resourceType: string,
  resourceId: string,
  metadata: any
): Promise<void> {
  try {
    await query(
      `INSERT INTO audit_logs (user_id, action, resource_type, resource_id, metadata)
       VALUES ($1, $2, $3, $4, $5)`,
      [userId, action, resourceType, resourceId, JSON.stringify(metadata)]
    );
  } catch (error) {
    logger.error('Failed to log audit', { userId, action, error });
  }
}

export default {
  requestLocationShare,
  acceptShareRequest,
  rejectShareRequest,
  revokeShare,
  getPendingRequests,
  getActiveShares,
  hasLocationPermission,
};
