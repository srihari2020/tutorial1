import { query } from '../config/database';
import { RedisCache, getRedisClient } from '../config/redis';
import { encryptLocation, decryptLocation } from '../utils/encryption';
import { config } from '../config/env';
import logger from '../utils/logger';
import { getDistance, isPointWithinRadius } from 'geolib';

const cache = new RedisCache(getRedisClient());

export interface Location {
  latitude: number;
  longitude: number;
  accuracy?: number;
  timestamp: Date;
}

export interface LocationUpdate extends Location {
  userId: string;
  speed?: number;
  heading?: number;
  altitude?: number;
}

/**
 * Update user's current location
 */
export async function updateLocation(
  userId: string,
  location: Location
): Promise<{ success: boolean; message: string }> {
  try {
    // Validate location data
    if (!isValidLocation(location)) {
      return { success: false, message: 'Invalid location data' };
    }
    
    // Check for location spoofing
    const lastLocation = await getLastLocation(userId);
    if (lastLocation && isSuspiciousMovement(lastLocation, location)) {
      logger.warn('Suspicious location movement detected', { 
        userId, 
        lastLocation, 
        newLocation: location 
      });
      // Still update but flag for review
      await logAudit(userId, 'suspicious_location', 'location', userId, {
        lastLocation,
        newLocation: location,
      });
    }
    
    // Store in Redis for real-time access (TTL: 1 hour)
    await cache.set(`location:${userId}:current`, location, 3600);
    
    // Store in database if history is enabled
    if (config.features.enableLocationHistory) {
      await storeLocationHistory(userId, location);
    }
    
    // Update last seen timestamp
    await query(
      `UPDATE users SET last_login = NOW() WHERE id = $1`,
      [userId]
    );
    
    logger.debug('Location updated', { userId, accuracy: location.accuracy });
    
    return { success: true, message: 'Location updated successfully' };
  } catch (error) {
    logger.error('Failed to update location', { userId, error });
    return { success: false, message: 'Failed to update location' };
  }
}

/**
 * Get user's current location (if permitted)
 */
export async function getLocation(
  viewerId: string,
  ownerId: string
): Promise<{ success: boolean; location?: Location; message?: string }> {
  try {
    // Check permission (this should be done by middleware, but double-check)
    const hasPermission = await checkPermission(viewerId, ownerId);
    if (!hasPermission) {
      return { success: false, message: 'Permission denied' };
    }
    
    // Get from cache first
    const location = await cache.get<Location>(`location:${ownerId}:current`);
    
    if (!location) {
      return { success: false, message: 'Location not available' };
    }
    
    // Check if location is stale (older than 15 minutes)
    const locationAge = Date.now() - new Date(location.timestamp).getTime();
    if (locationAge > 15 * 60 * 1000) {
      return { success: false, message: 'Location data is stale' };
    }
    
    // Log access
    await logAudit(viewerId, 'location_accessed', 'location', ownerId, {
      timestamp: new Date(),
    });
    
    return { success: true, location };
  } catch (error) {
    logger.error('Failed to get location', { viewerId, ownerId, error });
    return { success: false, message: 'Failed to retrieve location' };
  }
}

/**
 * Get location history for a user (if enabled and permitted)
 */
export async function getLocationHistory(
  viewerId: string,
  ownerId: string,
  startTime: Date,
  endTime: Date
): Promise<{ success: boolean; locations?: Location[]; message?: string }> {
  try {
    if (!config.features.enableLocationHistory) {
      return { success: false, message: 'Location history is not enabled' };
    }
    
    // Check permission
    const hasPermission = await checkPermission(viewerId, ownerId);
    if (!hasPermission) {
      return { success: false, message: 'Permission denied' };
    }
    
    // Get encrypted location history
    const result = await query(
      `SELECT sh.encrypted_location, sh.encryption_iv, sh.encryption_tag, sh.accuracy, sh.timestamp
       FROM share_history sh
       JOIN active_shares s ON sh.share_id = s.id
       WHERE s.owner_id = $1 AND s.viewer_id = $2
       AND sh.timestamp BETWEEN $3 AND $4
       ORDER BY sh.timestamp ASC`,
      [ownerId, viewerId, startTime, endTime]
    );
    
    // Decrypt locations
    const locations: Location[] = result.rows.map((row) => {
      const decrypted = decryptLocation({
        encrypted: row.encrypted_location.toString('hex'),
        iv: row.encryption_iv.toString('hex'),
        tag: row.encryption_tag.toString('hex'),
      });
      return {
        ...decrypted,
        accuracy: row.accuracy,
        timestamp: row.timestamp,
      };
    });
    
    return { success: true, locations };
  } catch (error) {
    logger.error('Failed to get location history', { viewerId, ownerId, error });
    return { success: false, message: 'Failed to retrieve location history' };
  }
}

/**
 * Store location in history (encrypted)
 */
async function storeLocationHistory(userId: string, location: Location): Promise<void> {
  try {
    // Get active shares where user is owner
    const sharesResult = await query(
      `SELECT id FROM active_shares 
       WHERE owner_id = $1 AND revoked_at IS NULL
       AND (end_time IS NULL OR end_time > NOW())`,
      [userId]
    );
    
    if (sharesResult.rows.length === 0) {
      return; // No active shares, don't store history
    }
    
    // Encrypt location
    const encrypted = encryptLocation(location);
    
    // Store for each active share
    for (const share of sharesResult.rows) {
      await query(
        `INSERT INTO share_history (share_id, encrypted_location, encryption_iv, encryption_tag, accuracy)
         VALUES ($1, $2, $3, $4, $5)`,
        [
          share.id,
          Buffer.from(encrypted.encrypted, 'hex'),
          Buffer.from(encrypted.iv, 'hex'),
          Buffer.from(encrypted.tag, 'hex'),
          location.accuracy || null,
        ]
      );
    }
  } catch (error) {
    logger.error('Failed to store location history', { userId, error });
  }
}

/**
 * Get last known location from cache
 */
async function getLastLocation(userId: string): Promise<Location | null> {
  return await cache.get<Location>(`location:${userId}:current`);
}

/**
 * Validate location data
 */
function isValidLocation(location: Location): boolean {
  const { latitude, longitude, accuracy } = location;
  
  // Check latitude range
  if (latitude < -90 || latitude > 90) {
    return false;
  }
  
  // Check longitude range
  if (longitude < -180 || longitude > 180) {
    return false;
  }
  
  // Check accuracy if provided
  if (accuracy !== undefined) {
    if (accuracy < 0 || accuracy > config.location.minAccuracyMeters) {
      logger.warn('Location accuracy out of acceptable range', { accuracy });
    }
  }
  
  return true;
}

/**
 * Detect suspicious movement (potential spoofing)
 */
function isSuspiciousMovement(lastLocation: Location, newLocation: Location): boolean {
  const timeDiff = (new Date(newLocation.timestamp).getTime() - 
                   new Date(lastLocation.timestamp).getTime()) / 1000; // seconds
  
  if (timeDiff <= 0) {
    return true; // Timestamp in the past
  }
  
  // Calculate distance in meters
  const distance = getDistance(
    { latitude: lastLocation.latitude, longitude: lastLocation.longitude },
    { latitude: newLocation.latitude, longitude: newLocation.longitude }
  );
  
  // Calculate speed in km/h
  const speedKmh = (distance / 1000) / (timeDiff / 3600);
  
  // Check if speed exceeds maximum (e.g., 500 km/h for airplane)
  if (speedKmh > config.location.maxSpeedKmh) {
    logger.warn('Suspicious speed detected', { 
      speedKmh, 
      maxSpeed: config.location.maxSpeedKmh,
      distance,
      timeDiff 
    });
    return true;
  }
  
  return false;
}

/**
 * Check if viewer has permission to access owner's location
 */
async function checkPermission(viewerId: string, ownerId: string): Promise<boolean> {
  try {
    const cacheKey = `permission:${viewerId}:${ownerId}`;
    const cached = await cache.get<boolean>(cacheKey);
    if (cached !== null) {
      return cached;
    }
    
    const result = await query(
      `SELECT is_share_active(id) as is_active
       FROM active_shares
       WHERE owner_id = $1 AND viewer_id = $2 AND revoked_at IS NULL
       LIMIT 1`,
      [ownerId, viewerId]
    );
    
    const hasPermission = result.rows.length > 0 && result.rows[0].is_active;
    await cache.set(cacheKey, hasPermission, 300); // Cache for 5 minutes
    
    return hasPermission;
  } catch (error) {
    logger.error('Failed to check permission', { viewerId, ownerId, error });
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
  if (!config.features.enableAuditLogs) return;
  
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

/**
 * Clean up old location history
 */
export async function cleanupOldHistory(): Promise<void> {
  try {
    const cutoffDate = new Date();
    cutoffDate.setDate(cutoffDate.getDate() - config.location.historyRetentionDays);
    
    const result = await query(
      `DELETE FROM share_history WHERE timestamp < $1`,
      [cutoffDate]
    );
    
    logger.info('Cleaned up old location history', { deletedRows: result.rowCount });
  } catch (error) {
    logger.error('Failed to cleanup old history', { error });
  }
}

export default {
  updateLocation,
  getLocation,
  getLocationHistory,
  cleanupOldHistory,
};
