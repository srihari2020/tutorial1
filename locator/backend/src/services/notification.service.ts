import { query } from '../config/database';
import { config } from '../config/env';
import logger from '../utils/logger';

// Note: In production, use Firebase Admin SDK
// This is a simplified version for demonstration

export interface PushNotification {
  title: string;
  body: string;
  data?: Record<string, any>;
  priority?: 'high' | 'normal';
  sound?: string;
}

/**
 * Send push notification to user's devices
 */
export async function sendPushNotification(
  userId: string,
  notification: PushNotification
): Promise<{ success: boolean; sentCount: number }> {
  try {
    // Get user's active devices with FCM tokens
    const devicesResult = await query(
      `SELECT id, device_id, fcm_token, platform
       FROM devices
       WHERE user_id = $1 AND active = TRUE AND fcm_token IS NOT NULL`,
      [userId]
    );
    
    if (devicesResult.rows.length === 0) {
      logger.debug('No active devices found for push notification', { userId });
      return { success: false, sentCount: 0 };
    }
    
    let sentCount = 0;
    
    // Send to each device
    for (const device of devicesResult.rows) {
      try {
        await sendToDevice(device.fcm_token, notification, device.platform);
        sentCount++;
      } catch (error) {
        logger.error('Failed to send push notification to device', {
          userId,
          deviceId: device.device_id,
          error,
        });
        
        // If token is invalid, mark device as inactive
        if (isInvalidTokenError(error)) {
          await query(
            `UPDATE devices SET fcm_token = NULL, active = FALSE WHERE id = $1`,
            [device.id]
          );
        }
      }
    }
    
    logger.info('Push notifications sent', { userId, sentCount, totalDevices: devicesResult.rows.length });
    
    return { success: sentCount > 0, sentCount };
  } catch (error) {
    logger.error('Failed to send push notifications', { userId, error });
    return { success: false, sentCount: 0 };
  }
}

/**
 * Send notification to specific device
 */
async function sendToDevice(
  fcmToken: string,
  notification: PushNotification,
  platform: string
): Promise<void> {
  // In production, use Firebase Admin SDK:
  // 
  // import admin from 'firebase-admin';
  // 
  // const message = {
  //   notification: {
  //     title: notification.title,
  //     body: notification.body,
  //   },
  //   data: notification.data || {},
  //   token: fcmToken,
  //   android: {
  //     priority: notification.priority || 'high',
  //     notification: {
  //       sound: notification.sound || 'default',
  //       channelId: 'location_updates',
  //     },
  //   },
  //   apns: {
  //     payload: {
  //       aps: {
  //         sound: notification.sound || 'default',
  //         badge: 1,
  //       },
  //     },
  //   },
  // };
  // 
  // await admin.messaging().send(message);
  
  // For development/demo, just log
  if (config.env !== 'production') {
    logger.info('Push notification (dev mode)', {
      fcmToken: fcmToken.substring(0, 20) + '...',
      platform,
      notification,
    });
    return;
  }
  
  // TODO: Implement actual FCM sending in production
  throw new Error('FCM not configured for production');
}

/**
 * Check if error is due to invalid FCM token
 */
function isInvalidTokenError(error: any): boolean {
  const invalidTokenErrors = [
    'invalid-registration-token',
    'registration-token-not-registered',
    'invalid-argument',
  ];
  
  return invalidTokenErrors.some((err) => 
    error?.message?.toLowerCase().includes(err) ||
    error?.code?.toLowerCase().includes(err)
  );
}

/**
 * Register device for push notifications
 */
export async function registerDevice(
  userId: string,
  deviceId: string,
  fcmToken: string,
  platform: 'ios' | 'android' | 'web',
  deviceName?: string
): Promise<{ success: boolean; message: string }> {
  try {
    await query(
      `INSERT INTO devices (user_id, device_id, fcm_token, platform, device_name, active)
       VALUES ($1, $2, $3, $4, $5, TRUE)
       ON CONFLICT (user_id, device_id)
       DO UPDATE SET fcm_token = $3, active = TRUE, last_seen = NOW()`,
      [userId, deviceId, fcmToken, platform, deviceName || null]
    );
    
    logger.info('Device registered for push notifications', { userId, deviceId, platform });
    
    return { success: true, message: 'Device registered successfully' };
  } catch (error) {
    logger.error('Failed to register device', { userId, deviceId, error });
    return { success: false, message: 'Failed to register device' };
  }
}

/**
 * Unregister device from push notifications
 */
export async function unregisterDevice(
  userId: string,
  deviceId: string
): Promise<{ success: boolean; message: string }> {
  try {
    await query(
      `UPDATE devices SET fcm_token = NULL, active = FALSE WHERE user_id = $1 AND device_id = $2`,
      [userId, deviceId]
    );
    
    logger.info('Device unregistered from push notifications', { userId, deviceId });
    
    return { success: true, message: 'Device unregistered successfully' };
  } catch (error) {
    logger.error('Failed to unregister device', { userId, deviceId, error });
    return { success: false, message: 'Failed to unregister device' };
  }
}

/**
 * Send notification to multiple users
 */
export async function sendBulkNotifications(
  userIds: string[],
  notification: PushNotification
): Promise<{ success: boolean; sentCount: number }> {
  let totalSent = 0;
  
  for (const userId of userIds) {
    const result = await sendPushNotification(userId, notification);
    totalSent += result.sentCount;
  }
  
  return { success: totalSent > 0, sentCount: totalSent };
}

export default {
  sendPushNotification,
  registerDevice,
  unregisterDevice,
  sendBulkNotifications,
};
