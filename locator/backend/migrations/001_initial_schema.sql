-- Enable required extensions
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- Create ENUM types
CREATE TYPE platform_type AS ENUM ('ios', 'android', 'web');
CREATE TYPE share_status AS ENUM ('pending', 'accepted', 'rejected', 'expired');
CREATE TYPE permission_type AS ENUM ('instant', 'time_limited', 'recurring', 'always_on');

-- Users table
CREATE TABLE users (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    phone_number VARCHAR(20) NOT NULL UNIQUE,
    phone_number_hash VARCHAR(255) NOT NULL UNIQUE,
    phone_verified BOOLEAN DEFAULT FALSE,
    privacy_settings JSONB DEFAULT '{"shareHistory": false, "allowRecurring": true}'::jsonb,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    last_login TIMESTAMP WITH TIME ZONE,
    deleted_at TIMESTAMP WITH TIME ZONE
);

CREATE INDEX idx_users_phone_hash ON users(phone_number_hash);
CREATE INDEX idx_users_deleted_at ON users(deleted_at) WHERE deleted_at IS NULL;

-- Devices table
CREATE TABLE devices (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    device_id VARCHAR(255) NOT NULL UNIQUE,
    fcm_token TEXT,
    platform platform_type NOT NULL,
    device_name VARCHAR(255),
    active BOOLEAN DEFAULT TRUE,
    last_seen TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(user_id, device_id)
);

CREATE INDEX idx_devices_user_id ON devices(user_id);
CREATE INDEX idx_devices_active ON devices(active) WHERE active = TRUE;

-- Phone verifications table
CREATE TABLE phone_verifications (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    phone_number VARCHAR(20) NOT NULL,
    otp_hash VARCHAR(255) NOT NULL,
    expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
    verified BOOLEAN DEFAULT FALSE,
    attempts INTEGER DEFAULT 0,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    verified_at TIMESTAMP WITH TIME ZONE
);

CREATE INDEX idx_phone_verifications_phone ON phone_verifications(phone_number);
CREATE INDEX idx_phone_verifications_expires ON phone_verifications(expires_at);

-- Share requests table
CREATE TABLE share_requests (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    requester_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    owner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    status share_status DEFAULT 'pending',
    permission_type permission_type NOT NULL,
    duration_minutes INTEGER,
    recurring_schedule JSONB,
    message TEXT,
    requested_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
    responded_at TIMESTAMP WITH TIME ZONE,
    CONSTRAINT different_users CHECK (requester_id != owner_id),
    CONSTRAINT valid_duration CHECK (
        (permission_type = 'time_limited' AND duration_minutes IS NOT NULL AND duration_minutes > 0) OR
        (permission_type != 'time_limited' AND duration_minutes IS NULL)
    ),
    CONSTRAINT valid_recurring CHECK (
        (permission_type = 'recurring' AND recurring_schedule IS NOT NULL) OR
        (permission_type != 'recurring' AND recurring_schedule IS NULL)
    )
);

CREATE INDEX idx_share_requests_requester ON share_requests(requester_id);
CREATE INDEX idx_share_requests_owner ON share_requests(owner_id);
CREATE INDEX idx_share_requests_status ON share_requests(status);
CREATE INDEX idx_share_requests_expires ON share_requests(expires_at);

-- Active shares table
CREATE TABLE active_shares (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    owner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    viewer_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    request_id UUID REFERENCES share_requests(id) ON DELETE SET NULL,
    permission_type permission_type NOT NULL,
    start_time TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    end_time TIMESTAMP WITH TIME ZONE,
    recurring_schedule JSONB,
    revoked_at TIMESTAMP WITH TIME ZONE,
    revoked_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT different_users CHECK (owner_id != viewer_id),
    CONSTRAINT valid_end_time CHECK (
        (permission_type IN ('time_limited', 'instant') AND end_time IS NOT NULL) OR
        (permission_type IN ('always_on', 'recurring'))
    )
);

CREATE INDEX idx_active_shares_owner ON active_shares(owner_id);
CREATE INDEX idx_active_shares_viewer ON active_shares(viewer_id);
CREATE INDEX idx_active_shares_active ON active_shares(owner_id, viewer_id) 
    WHERE revoked_at IS NULL AND (end_time IS NULL OR end_time > CURRENT_TIMESTAMP);

-- Share history table (encrypted location data)
CREATE TABLE share_history (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    share_id UUID NOT NULL REFERENCES active_shares(id) ON DELETE CASCADE,
    encrypted_location BYTEA NOT NULL,
    encryption_iv BYTEA NOT NULL,
    encryption_tag BYTEA NOT NULL,
    accuracy FLOAT,
    timestamp TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX idx_share_history_share_id ON share_history(share_id);
CREATE INDEX idx_share_history_timestamp ON share_history(timestamp);

-- Audit logs table
CREATE TABLE audit_logs (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    action VARCHAR(100) NOT NULL,
    resource_type VARCHAR(50),
    resource_id UUID,
    metadata JSONB,
    ip_address INET,
    user_agent TEXT,
    timestamp TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX idx_audit_logs_user_id ON audit_logs(user_id);
CREATE INDEX idx_audit_logs_action ON audit_logs(action);
CREATE INDEX idx_audit_logs_timestamp ON audit_logs(timestamp);
CREATE INDEX idx_audit_logs_resource ON audit_logs(resource_type, resource_id);

-- Refresh tokens table
CREATE TABLE refresh_tokens (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    device_id UUID REFERENCES devices(id) ON DELETE CASCADE,
    token_hash VARCHAR(255) NOT NULL UNIQUE,
    expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
    revoked BOOLEAN DEFAULT FALSE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    last_used TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX idx_refresh_tokens_user_id ON refresh_tokens(user_id);
CREATE INDEX idx_refresh_tokens_token_hash ON refresh_tokens(token_hash);
CREATE INDEX idx_refresh_tokens_expires ON refresh_tokens(expires_at);

-- Function to update updated_at timestamp
CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = CURRENT_TIMESTAMP;
    RETURN NEW;
END;
$$ language 'plpgsql';

-- Trigger for users table
CREATE TRIGGER update_users_updated_at BEFORE UPDATE ON users
    FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- Function to expire old share requests
CREATE OR REPLACE FUNCTION expire_share_requests()
RETURNS void AS $$
BEGIN
    UPDATE share_requests
    SET status = 'expired'
    WHERE status = 'pending' 
    AND expires_at < CURRENT_TIMESTAMP;
END;
$$ LANGUAGE plpgsql;

-- Function to check if share is currently active (for recurring shares)
CREATE OR REPLACE FUNCTION is_share_active(
    p_share_id UUID,
    p_check_time TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
)
RETURNS BOOLEAN AS $$
DECLARE
    v_share RECORD;
    v_schedule JSONB;
    v_day_of_week INTEGER;
    v_current_time TIME;
BEGIN
    SELECT * INTO v_share FROM active_shares WHERE id = p_share_id;
    
    IF NOT FOUND OR v_share.revoked_at IS NOT NULL THEN
        RETURN FALSE;
    END IF;
    
    -- Check time-limited shares
    IF v_share.permission_type = 'time_limited' THEN
        RETURN p_check_time BETWEEN v_share.start_time AND v_share.end_time;
    END IF;
    
    -- Check instant shares
    IF v_share.permission_type = 'instant' THEN
        RETURN p_check_time <= v_share.end_time;
    END IF;
    
    -- Check always-on shares
    IF v_share.permission_type = 'always_on' THEN
        RETURN TRUE;
    END IF;
    
    -- Check recurring shares
    IF v_share.permission_type = 'recurring' AND v_share.recurring_schedule IS NOT NULL THEN
        v_day_of_week := EXTRACT(DOW FROM p_check_time);
        v_current_time := p_check_time::TIME;
        v_schedule := v_share.recurring_schedule;
        
        -- Check if current day and time match schedule
        -- Schedule format: {"days": [0,1,2], "startTime": "08:00", "endTime": "20:00"}
        IF v_schedule ? 'days' AND v_schedule->'days' @> to_jsonb(v_day_of_week) THEN
            IF v_current_time BETWEEN 
                (v_schedule->>'startTime')::TIME AND 
                (v_schedule->>'endTime')::TIME THEN
                RETURN TRUE;
            END IF;
        END IF;
    END IF;
    
    RETURN FALSE;
END;
$$ LANGUAGE plpgsql;

-- Function to clean up old data
CREATE OR REPLACE FUNCTION cleanup_old_data()
RETURNS void AS $$
BEGIN
    -- Delete old phone verifications (older than 24 hours)
    DELETE FROM phone_verifications 
    WHERE created_at < CURRENT_TIMESTAMP - INTERVAL '24 hours';
    
    -- Delete old expired share requests (older than 30 days)
    DELETE FROM share_requests 
    WHERE status = 'expired' 
    AND expires_at < CURRENT_TIMESTAMP - INTERVAL '30 days';
    
    -- Delete old revoked refresh tokens (older than 30 days)
    DELETE FROM refresh_tokens 
    WHERE revoked = TRUE 
    AND created_at < CURRENT_TIMESTAMP - INTERVAL '30 days';
    
    -- Delete expired refresh tokens
    DELETE FROM refresh_tokens 
    WHERE expires_at < CURRENT_TIMESTAMP;
END;
$$ LANGUAGE plpgsql;

-- Create views for common queries
CREATE VIEW active_shares_view AS
SELECT 
    s.id,
    s.owner_id,
    s.viewer_id,
    s.permission_type,
    s.start_time,
    s.end_time,
    s.recurring_schedule,
    s.revoked_at,
    u_owner.phone_number as owner_phone,
    u_viewer.phone_number as viewer_phone,
    is_share_active(s.id) as is_currently_active
FROM active_shares s
JOIN users u_owner ON s.owner_id = u_owner.id
JOIN users u_viewer ON s.viewer_id = u_viewer.id
WHERE s.revoked_at IS NULL;

-- Grant permissions (adjust as needed for your user)
-- GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO locator_user;
-- GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO locator_user;
-- GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO locator_user;

-- Insert initial data (optional)
COMMENT ON TABLE users IS 'Stores user account information with encrypted phone numbers';
COMMENT ON TABLE devices IS 'Tracks user devices for push notifications and multi-device support';
COMMENT ON TABLE share_requests IS 'Pending location sharing requests awaiting owner consent';
COMMENT ON TABLE active_shares IS 'Currently active location sharing permissions';
COMMENT ON TABLE share_history IS 'Encrypted historical location data (opt-in only)';
COMMENT ON TABLE audit_logs IS 'Audit trail for compliance and security monitoring';
