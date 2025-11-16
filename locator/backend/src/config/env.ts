import dotenv from 'dotenv';
import path from 'path';

// Load environment variables
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

interface Config {
  env: string;
  port: number;
  apiVersion: string;
  db: {
    host: string;
    port: number;
    name: string;
    user: string;
    password: string;
    ssl: boolean;
    poolMin: number;
    poolMax: number;
  };
  redis: {
    host: string;
    port: number;
    password: string;
    db: number;
  };
  jwt: {
    accessSecret: string;
    refreshSecret: string;
    accessExpiry: string;
    refreshExpiry: string;
  };
  encryption: {
    key: string;
    algorithm: string;
  };
  twilio: {
    accountSid: string;
    authToken: string;
    phoneNumber: string;
  };
  otp: {
    expiryMinutes: number;
    maxAttempts: number;
  };
  mapbox: {
    accessToken: string;
  };
  rateLimit: {
    windowMs: number;
    maxRequests: number;
  };
  cors: {
    origin: string[];
    credentials: boolean;
  };
  location: {
    maxSpeedKmh: number;
    minAccuracyMeters: number;
    historyRetentionDays: number;
  };
  fcm: {
    serverKey: string;
    projectId: string;
  };
  security: {
    bcryptRounds: number;
    sessionSecret: string;
  };
  features: {
    enableLocationHistory: boolean;
    enableAuditLogs: boolean;
    enableMetrics: boolean;
  };
  logging: {
    level: string;
  };
}

function getEnv(key: string, defaultValue?: string): string {
  const value = process.env[key] || defaultValue;
  if (!value) {
    throw new Error(`Missing required environment variable: ${key}`);
  }
  return value;
}

function getEnvNumber(key: string, defaultValue?: number): number {
  const value = process.env[key];
  if (!value && defaultValue === undefined) {
    throw new Error(`Missing required environment variable: ${key}`);
  }
  return value ? parseInt(value, 10) : defaultValue!;
}

function getEnvBoolean(key: string, defaultValue: boolean = false): boolean {
  const value = process.env[key];
  if (!value) return defaultValue;
  return value.toLowerCase() === 'true';
}

export const config: Config = {
  env: getEnv('NODE_ENV', 'development'),
  port: getEnvNumber('PORT', 3000),
  apiVersion: getEnv('API_VERSION', 'v1'),
  
  db: {
    host: getEnv('DB_HOST', 'localhost'),
    port: getEnvNumber('DB_PORT', 5432),
    name: getEnv('DB_NAME', 'locator'),
    user: getEnv('DB_USER', 'locator_user'),
    password: getEnv('DB_PASSWORD'),
    ssl: getEnvBoolean('DB_SSL', false),
    poolMin: getEnvNumber('DB_POOL_MIN', 2),
    poolMax: getEnvNumber('DB_POOL_MAX', 10),
  },
  
  redis: {
    host: getEnv('REDIS_HOST', 'localhost'),
    port: getEnvNumber('REDIS_PORT', 6379),
    password: getEnv('REDIS_PASSWORD', ''),
    db: getEnvNumber('REDIS_DB', 0),
  },
  
  jwt: {
    accessSecret: getEnv('JWT_ACCESS_SECRET'),
    refreshSecret: getEnv('JWT_REFRESH_SECRET'),
    accessExpiry: getEnv('JWT_ACCESS_EXPIRY', '15m'),
    refreshExpiry: getEnv('JWT_REFRESH_EXPIRY', '7d'),
  },
  
  encryption: {
    key: getEnv('ENCRYPTION_KEY'),
    algorithm: getEnv('ENCRYPTION_ALGORITHM', 'aes-256-gcm'),
  },
  
  twilio: {
    accountSid: getEnv('TWILIO_ACCOUNT_SID'),
    authToken: getEnv('TWILIO_AUTH_TOKEN'),
    phoneNumber: getEnv('TWILIO_PHONE_NUMBER'),
  },
  
  otp: {
    expiryMinutes: getEnvNumber('OTP_EXPIRY_MINUTES', 5),
    maxAttempts: getEnvNumber('OTP_MAX_ATTEMPTS', 3),
  },
  
  mapbox: {
    accessToken: getEnv('MAPBOX_ACCESS_TOKEN'),
  },
  
  rateLimit: {
    windowMs: getEnvNumber('RATE_LIMIT_WINDOW_MS', 900000), // 15 minutes
    maxRequests: getEnvNumber('RATE_LIMIT_MAX_REQUESTS', 100),
  },
  
  cors: {
    origin: getEnv('CORS_ORIGIN', 'http://localhost:3001').split(','),
    credentials: getEnvBoolean('CORS_CREDENTIALS', true),
  },
  
  location: {
    maxSpeedKmh: getEnvNumber('MAX_LOCATION_SPEED_KMH', 500),
    minAccuracyMeters: getEnvNumber('MIN_LOCATION_ACCURACY_METERS', 100),
    historyRetentionDays: getEnvNumber('LOCATION_HISTORY_RETENTION_DAYS', 30),
  },
  
  fcm: {
    serverKey: getEnv('FCM_SERVER_KEY'),
    projectId: getEnv('FCM_PROJECT_ID'),
  },
  
  security: {
    bcryptRounds: getEnvNumber('BCRYPT_ROUNDS', 12),
    sessionSecret: getEnv('SESSION_SECRET'),
  },
  
  features: {
    enableLocationHistory: getEnvBoolean('ENABLE_LOCATION_HISTORY', false),
    enableAuditLogs: getEnvBoolean('ENABLE_AUDIT_LOGS', true),
    enableMetrics: getEnvBoolean('ENABLE_METRICS', true),
  },
  
  logging: {
    level: getEnv('LOG_LEVEL', 'info'),
  },
};

// Validate critical configuration
export function validateConfig(): void {
  const errors: string[] = [];
  
  if (config.jwt.accessSecret.length < 32) {
    errors.push('JWT_ACCESS_SECRET must be at least 32 characters');
  }
  
  if (config.jwt.refreshSecret.length < 32) {
    errors.push('JWT_REFRESH_SECRET must be at least 32 characters');
  }
  
  if (config.encryption.key.length < 32) {
    errors.push('ENCRYPTION_KEY must be at least 32 characters');
  }
  
  if (errors.length > 0) {
    throw new Error(`Configuration validation failed:\n${errors.join('\n')}`);
  }
}

export default config;
