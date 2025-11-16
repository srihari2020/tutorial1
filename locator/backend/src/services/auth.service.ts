import { query, transaction } from '../config/database';
import { RedisCache, getRedisClient } from '../config/redis';
import { config } from '../config/env';
import { generateOTP, hashOTP, verifyOTP, hash } from '../utils/encryption';
import { generateTokenPair, TokenPayload } from '../utils/jwt';
import logger from '../utils/logger';
import twilio from 'twilio';

const twilioClient = twilio(config.twilio.accountSid, config.twilio.authToken);
const cache = new RedisCache(getRedisClient());

export interface SendOTPResult {
  success: boolean;
  message: string;
  expiresAt?: Date;
}

export interface VerifyOTPResult {
  success: boolean;
  message: string;
  tokens?: {
    accessToken: string;
    refreshToken: string;
  };
  user?: {
    id: string;
    phoneNumber: string;
    phoneVerified: boolean;
  };
}

/**
 * Send OTP to phone number
 */
export async function sendOTP(phoneNumber: string): Promise<SendOTPResult> {
  try {
    // Normalize phone number
    const normalizedPhone = normalizePhoneNumber(phoneNumber);
    
    // Check rate limiting
    const rateLimitKey = `otp:ratelimit:${normalizedPhone}`;
    const attempts = await cache.increment(rateLimitKey, 3600); // 1 hour window
    
    if (attempts > 5) {
      logger.warn('OTP rate limit exceeded', { phoneNumber: normalizedPhone });
      return {
        success: false,
        message: 'Too many OTP requests. Please try again later.',
      };
    }
    
    // Generate OTP
    const otp = generateOTP(6);
    const otpHash = hashOTP(otp);
    const expiresAt = new Date(Date.now() + config.otp.expiryMinutes * 60 * 1000);
    
    // Store OTP in database
    await query(
      `INSERT INTO phone_verifications (phone_number, otp_hash, expires_at)
       VALUES ($1, $2, $3)`,
      [normalizedPhone, otpHash, expiresAt]
    );
    
    // Send OTP via Twilio
    if (config.env === 'production') {
      await twilioClient.messages.create({
        body: `Your Locator verification code is: ${otp}. Valid for ${config.otp.expiryMinutes} minutes.`,
        from: config.twilio.phoneNumber,
        to: normalizedPhone,
      });
    } else {
      // In development, log OTP instead of sending
      logger.info('OTP generated (dev mode)', { phoneNumber: normalizedPhone, otp });
    }
    
    logger.info('OTP sent successfully', { phoneNumber: normalizedPhone });
    
    return {
      success: true,
      message: 'OTP sent successfully',
      expiresAt,
    };
  } catch (error) {
    logger.error('Failed to send OTP', { phoneNumber, error });
    return {
      success: false,
      message: 'Failed to send OTP. Please try again.',
    };
  }
}

/**
 * Verify OTP and create/login user
 */
export async function verifyOTPAndLogin(
  phoneNumber: string,
  otp: string,
  deviceId: string,
  devicePlatform: 'ios' | 'android' | 'web',
  fcmToken?: string
): Promise<VerifyOTPResult> {
  try {
    const normalizedPhone = normalizePhoneNumber(phoneNumber);
    
    // Get latest OTP verification
    const verificationResult = await query(
      `SELECT id, otp_hash, expires_at, attempts, verified
       FROM phone_verifications
       WHERE phone_number = $1
       AND verified = FALSE
       ORDER BY created_at DESC
       LIMIT 1`,
      [normalizedPhone]
    );
    
    if (verificationResult.rows.length === 0) {
      return {
        success: false,
        message: 'No pending verification found. Please request a new OTP.',
      };
    }
    
    const verification = verificationResult.rows[0];
    
    // Check if expired
    if (new Date() > new Date(verification.expires_at)) {
      return {
        success: false,
        message: 'OTP has expired. Please request a new one.',
      };
    }
    
    // Check attempts
    if (verification.attempts >= config.otp.maxAttempts) {
      return {
        success: false,
        message: 'Maximum verification attempts exceeded. Please request a new OTP.',
      };
    }
    
    // Verify OTP
    if (!verifyOTP(otp, verification.otp_hash)) {
      // Increment attempts
      await query(
        `UPDATE phone_verifications SET attempts = attempts + 1 WHERE id = $1`,
        [verification.id]
      );
      
      return {
        success: false,
        message: 'Invalid OTP. Please try again.',
      };
    }
    
    // OTP is valid - proceed with user creation/login
    const result = await transaction(async (client) => {
      // Mark verification as complete
      await client.query(
        `UPDATE phone_verifications SET verified = TRUE, verified_at = NOW() WHERE id = $1`,
        [verification.id]
      );
      
      // Check if user exists
      const phoneHash = hash(normalizedPhone);
      let userResult = await client.query(
        `SELECT id, phone_number, phone_verified FROM users WHERE phone_number_hash = $1`,
        [phoneHash]
      );
      
      let user;
      if (userResult.rows.length === 0) {
        // Create new user
        const newUserResult = await client.query(
          `INSERT INTO users (phone_number, phone_number_hash, phone_verified, last_login)
           VALUES ($1, $2, TRUE, NOW())
           RETURNING id, phone_number, phone_verified`,
          [normalizedPhone, phoneHash]
        );
        user = newUserResult.rows[0];
        
        logger.info('New user created', { userId: user.id, phoneNumber: normalizedPhone });
      } else {
        // Update existing user
        user = userResult.rows[0];
        await client.query(
          `UPDATE users SET phone_verified = TRUE, last_login = NOW() WHERE id = $1`,
          [user.id]
        );
        
        logger.info('User logged in', { userId: user.id, phoneNumber: normalizedPhone });
      }
      
      // Register/update device
      await client.query(
        `INSERT INTO devices (user_id, device_id, platform, fcm_token, active, last_seen)
         VALUES ($1, $2, $3, $4, TRUE, NOW())
         ON CONFLICT (user_id, device_id)
         DO UPDATE SET fcm_token = $4, active = TRUE, last_seen = NOW()`,
        [user.id, deviceId, devicePlatform, fcmToken]
      );
      
      return user;
    });
    
    // Generate JWT tokens
    const tokenPayload: TokenPayload = {
      userId: result.id,
      phoneNumber: normalizedPhone,
      deviceId,
    };
    
    const tokens = generateTokenPair(tokenPayload);
    
    // Store refresh token hash in database
    const refreshTokenHash = hash(tokens.refreshToken);
    const refreshExpiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000); // 7 days
    
    await query(
      `INSERT INTO refresh_tokens (user_id, token_hash, expires_at)
       VALUES ($1, $2, $3)`,
      [result.id, refreshTokenHash, refreshExpiresAt]
    );
    
    // Cache user session
    await cache.set(`user:${result.id}:session`, {
      userId: result.id,
      phoneNumber: normalizedPhone,
      deviceId,
    }, 900); // 15 minutes
    
    return {
      success: true,
      message: 'Login successful',
      tokens: {
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
      },
      user: {
        id: result.id,
        phoneNumber: normalizedPhone,
        phoneVerified: result.phone_verified,
      },
    };
  } catch (error) {
    logger.error('Failed to verify OTP', { phoneNumber, error });
    return {
      success: false,
      message: 'Verification failed. Please try again.',
    };
  }
}

/**
 * Refresh access token
 */
export async function refreshAccessToken(refreshToken: string): Promise<{
  success: boolean;
  accessToken?: string;
  message?: string;
}> {
  try {
    const tokenHash = hash(refreshToken);
    
    // Check if refresh token exists and is valid
    const result = await query(
      `SELECT rt.user_id, rt.expires_at, rt.revoked, u.phone_number
       FROM refresh_tokens rt
       JOIN users u ON rt.user_id = u.id
       WHERE rt.token_hash = $1`,
      [tokenHash]
    );
    
    if (result.rows.length === 0) {
      return { success: false, message: 'Invalid refresh token' };
    }
    
    const tokenData = result.rows[0];
    
    if (tokenData.revoked) {
      return { success: false, message: 'Refresh token has been revoked' };
    }
    
    if (new Date() > new Date(tokenData.expires_at)) {
      return { success: false, message: 'Refresh token has expired' };
    }
    
    // Update last used timestamp
    await query(
      `UPDATE refresh_tokens SET last_used = NOW() WHERE token_hash = $1`,
      [tokenHash]
    );
    
    // Generate new access token
    const payload: TokenPayload = {
      userId: tokenData.user_id,
      phoneNumber: tokenData.phone_number,
    };
    
    const accessToken = generateTokenPair(payload).accessToken;
    
    return { success: true, accessToken };
  } catch (error) {
    logger.error('Failed to refresh token', { error });
    return { success: false, message: 'Token refresh failed' };
  }
}

/**
 * Logout user (revoke refresh token)
 */
export async function logout(refreshToken: string): Promise<boolean> {
  try {
    const tokenHash = hash(refreshToken);
    await query(
      `UPDATE refresh_tokens SET revoked = TRUE WHERE token_hash = $1`,
      [tokenHash]
    );
    return true;
  } catch (error) {
    logger.error('Failed to logout', { error });
    return false;
  }
}

/**
 * Normalize phone number to E.164 format
 */
function normalizePhoneNumber(phoneNumber: string): string {
  // Remove all non-digit characters
  let normalized = phoneNumber.replace(/\D/g, '');
  
  // Add + prefix if not present
  if (!normalized.startsWith('+')) {
    normalized = '+' + normalized;
  }
  
  return normalized;
}

export default {
  sendOTP,
  verifyOTPAndLogin,
  refreshAccessToken,
  logout,
};
