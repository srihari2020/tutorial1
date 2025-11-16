# Locator - Consent-Based Real-Time Location Sharing

A production-ready application for secure, consent-based location sharing between users with phone number authentication.

## 🔒 Privacy-First Design

- **Explicit Consent Required**: Location is NEVER shared without explicit user approval
- **Granular Permissions**: Instant, time-limited, recurring, or always-on sharing options
- **Instant Revocation**: Users can revoke access immediately from any device
- **Audit Logs**: Complete transparency of who requested access and when
- **Encrypted Storage**: All location data encrypted at rest (AES-256)
- **Minimal Retention**: Relay-only model by default, optional encrypted history

## 🏗️ Architecture

### Tech Stack
- **Backend**: Node.js 22 + Express + TypeScript
- **Database**: PostgreSQL 15+ with pgcrypto extension
- **Real-time**: Socket.IO with Redis adapter
- **Cache/Sessions**: Redis 7+
- **Mobile**: React Native + TypeScript
- **Web Dashboard**: React + TypeScript + Tailwind CSS
- **Maps**: Mapbox GL JS
- **Authentication**: JWT + Twilio (OTP)
- **Deployment**: Docker + Docker Compose

### Project Structure
```
locator/
├── backend/           # Node.js Express API server
│   ├── src/
│   │   ├── config/    # Configuration files
│   │   ├── controllers/ # Route controllers
│   │   ├── middleware/  # Express middleware
│   │   ├── models/      # Database models
│   │   ├── services/    # Business logic
│   │   ├── utils/       # Utilities
│   │   ├── websocket/   # Socket.IO handlers
│   │   └── server.ts    # Entry point
│   ├── migrations/      # Database migrations
│   ├── tests/          # Test suites
│   └── package.json
├── mobile/            # React Native app
│   ├── src/
│   │   ├── components/  # Reusable components
│   │   ├── screens/     # App screens
│   │   ├── services/    # API & location services
│   │   ├── navigation/  # Navigation config
│   │   └── App.tsx
│   └── package.json
├── web/               # React web dashboard
│   ├── src/
│   │   ├── components/
│   │   ├── pages/
│   │   └── App.tsx
│   └── package.json
├── docs/              # Documentation
│   ├── API.md         # API documentation
│   ├── SECURITY.md    # Security guidelines
│   ├── PRIVACY.md     # Privacy compliance
│   └── DEPLOYMENT.md  # Deployment guide
├── docker-compose.yml
└── README.md
```

## 🚀 Quick Start

### Prerequisites
- Node.js 22+
- Docker & Docker Compose
- PostgreSQL 15+ (or use Docker)
- Redis 7+ (or use Docker)
- Twilio account (for OTP)
- Mapbox account (for maps)

### Environment Setup

1. **Clone and install dependencies**:
```bash
cd locator/backend
npm install

cd ../mobile
npm install

cd ../web
npm install
```

2. **Configure environment variables**:
```bash
# backend/.env
cp backend/.env.example backend/.env
# Edit with your credentials
```

3. **Start services with Docker**:
```bash
docker-compose up -d
```

4. **Run database migrations**:
```bash
cd backend
npm run migrate
```

5. **Start development servers**:
```bash
# Terminal 1 - Backend
cd backend
npm run dev

# Terminal 2 - Mobile (iOS)
cd mobile
npm run ios

# Terminal 3 - Mobile (Android)
cd mobile
npm run android

# Terminal 4 - Web
cd web
npm run dev
```

## 📱 Features

### Authentication & Verification
- ✅ Phone number sign-up with OTP verification (Twilio)
- ✅ JWT-based session management (15min access, 7-day refresh)
- ✅ Device registration and multi-device support
- ✅ Two-factor authentication option
- ✅ Secure token storage (Keychain/Keystore)

### Consent Flow & Access Control
- ✅ Explicit consent required for every tracking request
- ✅ Push notification + in-app prompt for requests
- ✅ Granular permission types:
  - **Instant Share**: One-time location share
  - **Time-Limited**: Share for X minutes/hours
  - **Recurring**: Daily/weekly time windows
  - **Always-On**: Trusted contacts only
- ✅ Instant revocation from any device
- ✅ Complete audit logs with timestamps

### Real-Time Location Updates
- ✅ Efficient background location tracking
- ✅ Configurable update frequency (distance/time-based)
- ✅ Battery optimization strategies
- ✅ WebSocket-based real-time updates
- ✅ Automatic reconnection with exponential backoff
- ✅ Presence detection (online/offline status)
- ✅ Fallback polling for unreliable connections

### Maps & UI
- ✅ Mapbox integration with custom markers
- ✅ Real-time location updates on map
- ✅ Accuracy circles and path history
- ✅ Mobile-first responsive design
- ✅ Request management interface
- ✅ Active shares dashboard
- ✅ Privacy-focused UX copy

### Security & Privacy
- ✅ TLS/HTTPS everywhere
- ✅ Location data encrypted at rest (AES-256-GCM)
- ✅ Minimal data retention policy
- ✅ Rate limiting (100 req/15min per IP)
- ✅ Input validation and sanitization
- ✅ SQL injection prevention
- ✅ XSS protection (Helmet.js)
- ✅ CSRF protection
- ✅ Anti-spoofing measures:
  - Velocity checks (max speed validation)
  - Accuracy threshold validation
  - Device attestation
- ✅ GDPR/CCPA compliance features:
  - Data export
  - Right to deletion
  - Consent management
  - Privacy policy acceptance

## 📊 Database Schema

### Core Tables

**users**
- `id` (UUID, PK)
- `phone_number` (VARCHAR, unique, encrypted)
- `phone_verified` (BOOLEAN)
- `created_at` (TIMESTAMP)
- `last_login` (TIMESTAMP)
- `privacy_settings` (JSONB)

**devices**
- `id` (UUID, PK)
- `user_id` (UUID, FK)
- `device_id` (VARCHAR, unique)
- `fcm_token` (TEXT)
- `platform` (ENUM: ios, android, web)
- `active` (BOOLEAN)
- `last_seen` (TIMESTAMP)

**phone_verifications**
- `id` (UUID, PK)
- `phone_number` (VARCHAR)
- `otp_hash` (VARCHAR)
- `expires_at` (TIMESTAMP)
- `verified` (BOOLEAN)
- `attempts` (INTEGER)

**share_requests**
- `id` (UUID, PK)
- `requester_id` (UUID, FK)
- `owner_id` (UUID, FK)
- `status` (ENUM: pending, accepted, rejected, expired)
- `permission_type` (ENUM: instant, time_limited, recurring, always_on)
- `duration_minutes` (INTEGER, nullable)
- `recurring_schedule` (JSONB, nullable)
- `requested_at` (TIMESTAMP)
- `expires_at` (TIMESTAMP)
- `responded_at` (TIMESTAMP, nullable)

**active_shares**
- `id` (UUID, PK)
- `owner_id` (UUID, FK)
- `viewer_id` (UUID, FK)
- `permission_type` (ENUM)
- `start_time` (TIMESTAMP)
- `end_time` (TIMESTAMP, nullable)
- `revoked_at` (TIMESTAMP, nullable)
- `revoked_by` (UUID, nullable)

**share_history** (optional, encrypted)
- `id` (UUID, PK)
- `share_id` (UUID, FK)
- `encrypted_location` (BYTEA)
- `encryption_iv` (BYTEA)
- `timestamp` (TIMESTAMP)

**audit_logs**
- `id` (UUID, PK)
- `user_id` (UUID, FK)
- `action` (VARCHAR)
- `metadata` (JSONB)
- `ip_address` (INET)
- `user_agent` (TEXT)
- `timestamp` (TIMESTAMP)

## 🔌 API Endpoints

### Authentication
- `POST /api/auth/send-otp` - Send OTP to phone number
- `POST /api/auth/verify-otp` - Verify OTP and issue JWT tokens
- `POST /api/auth/refresh` - Refresh access token
- `POST /api/auth/logout` - Invalidate refresh token
- `POST /api/auth/register-device` - Register device for push notifications

### Share Management
- `POST /api/share/request` - Request location access from user
- `POST /api/share/accept` - Accept pending share request
- `POST /api/share/reject` - Reject share request
- `POST /api/share/revoke` - Revoke active share
- `GET /api/share/active` - List active shares (as owner or viewer)
- `GET /api/share/pending` - List pending requests
- `GET /api/share/history` - Get share history (if enabled)

### Location
- `POST /api/location/update` - Update current location (owner)
- `GET /api/location/:userId` - Get user's location (if permitted)
- `WS /realtime` - WebSocket for real-time location updates

### User Management
- `GET /api/user/profile` - Get user profile
- `PUT /api/user/profile` - Update profile
- `GET /api/user/audit-logs` - View audit history
- `POST /api/user/export-data` - Request GDPR data export
- `DELETE /api/user/account` - Delete account and all data

### Health & Monitoring
- `GET /health` - Health check endpoint
- `GET /metrics` - Prometheus metrics (admin only)

## 🧪 Testing

### Run Tests
```bash
# Backend unit tests
cd backend
npm test

# Backend integration tests
npm run test:integration

# Backend E2E tests
npm run test:e2e

# Mobile tests
cd mobile
npm test

# Web tests
cd web
npm test
```

### Test Coverage
```bash
cd backend
npm run test:coverage
```

### Load Testing
```bash
cd backend
npm run test:load
```

## 🔐 Security Checklist

- [ ] TLS/HTTPS configured with valid certificates
- [ ] Environment variables secured (never commit .env)
- [ ] Database credentials rotated regularly
- [ ] JWT secrets are cryptographically random (32+ bytes)
- [ ] Rate limiting enabled on all endpoints
- [ ] Input validation on all user inputs
- [ ] SQL injection prevention (parameterized queries)
- [ ] XSS protection headers configured
- [ ] CSRF tokens for web sessions
- [ ] Location data encrypted at rest
- [ ] Audit logging enabled for all sensitive actions
- [ ] Regular security audits scheduled
- [ ] Dependency vulnerability scanning (npm audit)
- [ ] Penetration testing completed
- [ ] Incident response plan documented

## 📜 Privacy & Legal Compliance

### GDPR Compliance
- ✅ Explicit consent for location tracking
- ✅ Right to access (data export)
- ✅ Right to deletion (account deletion)
- ✅ Right to rectification (profile updates)
- ✅ Data portability (JSON export)
- ✅ Privacy policy and terms acceptance
- ✅ Audit logs for compliance verification

### CCPA Compliance
- ✅ Disclosure of data collection
- ✅ Opt-out mechanism
- ✅ Data deletion on request
- ✅ No sale of personal information

### Best Practices
- Minimal data collection (only what's necessary)
- Short data retention periods
- Transparent privacy policy
- User-friendly consent flows
- Regular privacy impact assessments

## 🚢 Deployment

### Docker Deployment
```bash
# Build images
docker-compose build

# Start services
docker-compose up -d

# View logs
docker-compose logs -f

# Stop services
docker-compose down
```

### Production Deployment
See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) for detailed instructions on:
- AWS/GCP/Azure deployment
- Kubernetes configuration
- CI/CD pipeline setup
- Monitoring and alerting
- Backup and disaster recovery

## 📈 Monitoring

### Metrics
- API response times
- WebSocket connection count
- Active shares count
- Location update frequency
- Error rates
- Database query performance

### Alerts
- High error rate (>5%)
- WebSocket disconnections (>10%)
- Database connection failures
- Suspicious activity (rapid location changes)
- Rate limit violations

### Logging
- Structured JSON logs
- Log levels: ERROR, WARN, INFO, DEBUG
- Centralized logging (ELK stack or CloudWatch)
- Log retention: 90 days

## 🤝 Contributing

1. Fork the repository
2. Create a feature branch
3. Commit your changes
4. Push to the branch
5. Create a Pull Request

## 📄 License

MIT License - see LICENSE file for details

## 🆘 Support

- Documentation: [docs/](docs/)
- Issues: GitHub Issues
- Email: support@locator.app

## 🙏 Acknowledgments

- Twilio for OTP services
- Mapbox for mapping
- Socket.IO for real-time communication
- PostgreSQL and Redis communities

---

**⚠️ Important**: This application handles sensitive location data. Always prioritize user privacy and security. Never deploy without proper security audits and legal review.
