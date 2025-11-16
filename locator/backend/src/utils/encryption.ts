import crypto from 'crypto';
import { config } from '../config/env';

const ALGORITHM = config.encryption.algorithm as string;
const KEY = Buffer.from(config.encryption.key, 'hex');

export interface EncryptedData {
  encrypted: string;
  iv: string;
  tag: string;
}

/**
 * Encrypt data using AES-256-GCM
 */
export function encrypt(data: string): EncryptedData {
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv(ALGORITHM, KEY, iv);
  
  let encrypted = cipher.update(data, 'utf8', 'hex');
  encrypted += cipher.final('hex');
  
  const tag = cipher.getAuthTag();
  
  return {
    encrypted,
    iv: iv.toString('hex'),
    tag: tag.toString('hex'),
  };
}

/**
 * Decrypt data using AES-256-GCM
 */
export function decrypt(encryptedData: EncryptedData): string {
  const decipher = crypto.createDecipheriv(
    ALGORITHM,
    KEY,
    Buffer.from(encryptedData.iv, 'hex')
  );
  
  decipher.setAuthTag(Buffer.from(encryptedData.tag, 'hex'));
  
  let decrypted = decipher.update(encryptedData.encrypted, 'hex', 'utf8');
  decrypted += decipher.final('utf8');
  
  return decrypted;
}

/**
 * Encrypt location data for storage
 */
export function encryptLocation(location: {
  latitude: number;
  longitude: number;
  accuracy?: number;
  timestamp?: Date;
}): EncryptedData {
  const data = JSON.stringify(location);
  return encrypt(data);
}

/**
 * Decrypt location data from storage
 */
export function decryptLocation(encryptedData: EncryptedData): {
  latitude: number;
  longitude: number;
  accuracy?: number;
  timestamp?: Date;
} {
  const data = decrypt(encryptedData);
  return JSON.parse(data);
}

/**
 * Hash sensitive data (one-way)
 */
export function hash(data: string): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

/**
 * Generate random token
 */
export function generateToken(length: number = 32): string {
  return crypto.randomBytes(length).toString('hex');
}

/**
 * Generate OTP
 */
export function generateOTP(length: number = 6): string {
  const digits = '0123456789';
  let otp = '';
  for (let i = 0; i < length; i++) {
    otp += digits[Math.floor(Math.random() * 10)];
  }
  return otp;
}

/**
 * Hash OTP for storage
 */
export function hashOTP(otp: string): string {
  return hash(otp);
}

/**
 * Verify OTP
 */
export function verifyOTP(otp: string, hashedOTP: string): boolean {
  return hash(otp) === hashedOTP;
}

export default {
  encrypt,
  decrypt,
  encryptLocation,
  decryptLocation,
  hash,
  generateToken,
  generateOTP,
  hashOTP,
  verifyOTP,
};
