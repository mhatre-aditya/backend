-- KISANsetu Database Schema
-- This file contains all the database tables, functions, and RLS policies

-- Enable necessary extensions
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- Create custom types
CREATE TYPE user_role AS ENUM ('farmer', 'trader', 'warehouse', 'admin');
CREATE TYPE lot_status AS ENUM ('pending', 'approved', 'rejected', 'in_auction', 'sold', 'expired');
CREATE TYPE auction_status AS ENUM ('scheduled', 'active', 'completed', 'cancelled');

-- Users table
CREATE TABLE users (
    id UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
    name VARCHAR(255) NOT NULL,
    mobile VARCHAR(15) UNIQUE NOT NULL,
    email VARCHAR(255) UNIQUE NOT NULL,
    role user_role NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    document_no VARCHAR(50),
    document_url TEXT,
    is_verified BOOLEAN DEFAULT FALSE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Farmers table (extends users)
CREATE TABLE farmers (
    id UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
    user_id UUID REFERENCES users(id) ON DELETE CASCADE,
    aadhaar_number VARCHAR(12),
    land_area DECIMAL(10,2),
    location VARCHAR(255),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Traders table (extends users)
CREATE TABLE traders (
    id UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
    user_id UUID REFERENCES users(id) ON DELETE CASCADE,
    trade_license VARCHAR(50),
    business_name VARCHAR(255),
    location VARCHAR(255),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Warehouses table (extends users)
CREATE TABLE warehouses (
    id UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
    user_id UUID REFERENCES users(id) ON DELETE CASCADE,
    warehouse_name VARCHAR(255),
    capacity DECIMAL(10,2),
    location VARCHAR(255),
    license_number VARCHAR(50),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Farmer lots table
CREATE TABLE farmer_lots (
    id UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
    farmer_id UUID REFERENCES farmers(id) ON DELETE CASCADE,
    crop_name VARCHAR(255) NOT NULL,
    crop_img TEXT,
    quantity DECIMAL(10,2) NOT NULL,
    unit VARCHAR(20) DEFAULT 'kg',
    warehouse_id UUID REFERENCES warehouses(id),
    lot_no VARCHAR(50) UNIQUE NOT NULL,
    ai_quality_rating INTEGER CHECK (ai_quality_rating >= 1 AND ai_quality_rating <= 10),
    spoilage_days INTEGER,
    status lot_status DEFAULT 'pending',
    base_price DECIMAL(10,2),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Warehouse crops table
CREATE TABLE warehouse_crops (
    id UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
    warehouse_id UUID REFERENCES warehouses(id) ON DELETE CASCADE,
    farmer_id UUID REFERENCES farmers(id) ON DELETE CASCADE,
    lot_id UUID REFERENCES farmer_lots(id) ON DELETE CASCADE,
    crop_name VARCHAR(255) NOT NULL,
    crop_img TEXT,
    lot_no VARCHAR(50) NOT NULL,
    ai_quality INTEGER CHECK (ai_quality >= 1 AND ai_quality <= 10),
    spoilage_prediction INTEGER,
    quantity DECIMAL(10,2) NOT NULL,
    unit VARCHAR(20) DEFAULT 'kg',
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Auctions table
CREATE TABLE auctions (
    id UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
    mandi_name VARCHAR(255) NOT NULL,
    lot_id UUID REFERENCES farmer_lots(id) ON DELETE CASCADE,
    start_time TIMESTAMP WITH TIME ZONE NOT NULL,
    end_time TIMESTAMP WITH TIME ZONE NOT NULL,
    status auction_status DEFAULT 'scheduled',
    min_bid_amount DECIMAL(10,2),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Bids table
CREATE TABLE bids (
    id UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
    trader_id UUID REFERENCES traders(id) ON DELETE CASCADE,
    auction_id UUID REFERENCES auctions(id) ON DELETE CASCADE,
    lot_id UUID REFERENCES farmer_lots(id) ON DELETE CASCADE,
    bid_amount DECIMAL(10,2) NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Auction results table
CREATE TABLE auction_results (
    id UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
    auction_id UUID REFERENCES auctions(id) ON DELETE CASCADE,
    winning_trader_id UUID REFERENCES traders(id),
    final_price DECIMAL(10,2) NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- OTP verification table
CREATE TABLE otp_verifications (
    id UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
    mobile VARCHAR(15) NOT NULL,
    otp VARCHAR(6) NOT NULL,
    expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
    verified BOOLEAN DEFAULT FALSE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Notifications table
CREATE TABLE notifications (
    id UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
    user_id UUID REFERENCES users(id) ON DELETE CASCADE,
    title VARCHAR(255) NOT NULL,
    message TEXT NOT NULL,
    type VARCHAR(50) DEFAULT 'info',
    read BOOLEAN DEFAULT FALSE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Create indexes for better performance
CREATE INDEX idx_users_role ON users(role);
CREATE INDEX idx_users_mobile ON users(mobile);
CREATE INDEX idx_users_email ON users(email);
CREATE INDEX idx_farmer_lots_farmer_id ON farmer_lots(farmer_id);
CREATE INDEX idx_farmer_lots_status ON farmer_lots(status);
CREATE INDEX idx_bids_auction_id ON bids(auction_id);
CREATE INDEX idx_bids_trader_id ON bids(trader_id);
CREATE INDEX idx_auctions_status ON auctions(status);
CREATE INDEX idx_auctions_lot_id ON auctions(lot_id);
CREATE INDEX idx_notifications_user_id ON notifications(user_id);

-- Create updated_at trigger function
CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ language 'plpgsql';

-- Create triggers for updated_at
CREATE TRIGGER update_users_updated_at BEFORE UPDATE ON users
    FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

CREATE TRIGGER update_farmer_lots_updated_at BEFORE UPDATE ON farmer_lots
    FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- Row Level Security (RLS) Policies

-- Enable RLS on all tables
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE farmers ENABLE ROW LEVEL SECURITY;
ALTER TABLE traders ENABLE ROW LEVEL SECURITY;
ALTER TABLE warehouses ENABLE ROW LEVEL SECURITY;
ALTER TABLE farmer_lots ENABLE ROW LEVEL SECURITY;
ALTER TABLE warehouse_crops ENABLE ROW LEVEL SECURITY;
ALTER TABLE auctions ENABLE ROW LEVEL SECURITY;
ALTER TABLE bids ENABLE ROW LEVEL SECURITY;
ALTER TABLE auction_results ENABLE ROW LEVEL SECURITY;
ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;

-- Users table policies
CREATE POLICY "Users can view their own profile" ON users
    FOR SELECT USING (auth.uid()::text = id::text);

CREATE POLICY "Users can update their own profile" ON users
    FOR UPDATE USING (auth.uid()::text = id::text);

CREATE POLICY "Admins can view all users" ON users
    FOR SELECT USING (
        EXISTS (
            SELECT 1 FROM users 
            WHERE id::text = auth.uid()::text 
            AND role = 'admin'
        )
    );

CREATE POLICY "Admins can update all users" ON users
    FOR UPDATE USING (
        EXISTS (
            SELECT 1 FROM users 
            WHERE id::text = auth.uid()::text 
            AND role = 'admin'
        )
    );

-- Farmers table policies
CREATE POLICY "Farmers can view their own data" ON farmers
    FOR SELECT USING (
        EXISTS (
            SELECT 1 FROM users 
            WHERE id = farmers.user_id 
            AND id::text = auth.uid()::text
        )
    );

CREATE POLICY "Farmers can update their own data" ON farmers
    FOR UPDATE USING (
        EXISTS (
            SELECT 1 FROM users 
            WHERE id = farmers.user_id 
            AND id::text = auth.uid()::text
        )
    );

-- Traders table policies
CREATE POLICY "Traders can view their own data" ON traders
    FOR SELECT USING (
        EXISTS (
            SELECT 1 FROM users 
            WHERE id = traders.user_id 
            AND id::text = auth.uid()::text
        )
    );

CREATE POLICY "Traders can update their own data" ON traders
    FOR UPDATE USING (
        EXISTS (
            SELECT 1 FROM users 
            WHERE id = traders.user_id 
            AND id::text = auth.uid()::text
        )
    );

-- Warehouses table policies
CREATE POLICY "Warehouses can view their own data" ON warehouses
    FOR SELECT USING (
        EXISTS (
            SELECT 1 FROM users 
            WHERE id = warehouses.user_id 
            AND id::text = auth.uid()::text
        )
    );

CREATE POLICY "Warehouses can update their own data" ON warehouses
    FOR UPDATE USING (
        EXISTS (
            SELECT 1 FROM users 
            WHERE id = warehouses.user_id 
            AND id::text = auth.uid()::text
        )
    );

-- Farmer lots policies
CREATE POLICY "Farmers can view their own lots" ON farmer_lots
    FOR SELECT USING (
        EXISTS (
            SELECT 1 FROM farmers f
            JOIN users u ON f.user_id = u.id
            WHERE f.id = farmer_lots.farmer_id 
            AND u.id::text = auth.uid()::text
        )
    );

CREATE POLICY "Farmers can insert their own lots" ON farmer_lots
    FOR INSERT WITH CHECK (
        EXISTS (
            SELECT 1 FROM farmers f
            JOIN users u ON f.user_id = u.id
            WHERE f.id = farmer_lots.farmer_id 
            AND u.id::text = auth.uid()::text
        )
    );

CREATE POLICY "Farmers can update their own lots" ON farmer_lots
    FOR UPDATE USING (
        EXISTS (
            SELECT 1 FROM farmers f
            JOIN users u ON f.user_id = u.id
            WHERE f.id = farmer_lots.farmer_id 
            AND u.id::text = auth.uid()::text
        )
    );

CREATE POLICY "Traders can view all lots" ON farmer_lots
    FOR SELECT USING (
        EXISTS (
            SELECT 1 FROM users 
            WHERE id::text = auth.uid()::text 
            AND role = 'trader'
        )
    );

CREATE POLICY "Warehouses can view lots assigned to them" ON farmer_lots
    FOR SELECT USING (
        EXISTS (
            SELECT 1 FROM warehouses w
            JOIN users u ON w.user_id = u.id
            WHERE w.id = farmer_lots.warehouse_id 
            AND u.id::text = auth.uid()::text
        )
    );

CREATE POLICY "Admins can view all lots" ON farmer_lots
    FOR ALL USING (
        EXISTS (
            SELECT 1 FROM users 
            WHERE id::text = auth.uid()::text 
            AND role = 'admin'
        )
    );

-- Auctions policies
CREATE POLICY "Everyone can view active auctions" ON auctions
    FOR SELECT USING (true);

CREATE POLICY "Admins can manage auctions" ON auctions
    FOR ALL USING (
        EXISTS (
            SELECT 1 FROM users 
            WHERE id::text = auth.uid()::text 
            AND role = 'admin'
        )
    );

-- Bids policies
CREATE POLICY "Traders can view their own bids" ON bids
    FOR SELECT USING (
        EXISTS (
            SELECT 1 FROM traders t
            JOIN users u ON t.user_id = u.id
            WHERE t.id = bids.trader_id 
            AND u.id::text = auth.uid()::text
        )
    );

CREATE POLICY "Traders can insert their own bids" ON bids
    FOR INSERT WITH CHECK (
        EXISTS (
            SELECT 1 FROM traders t
            JOIN users u ON t.user_id = u.id
            WHERE t.id = bids.trader_id 
            AND u.id::text = auth.uid()::text
        )
    );

CREATE POLICY "Everyone can view bids for auctions" ON bids
    FOR SELECT USING (true);

-- Auction results policies
CREATE POLICY "Everyone can view auction results" ON auction_results
    FOR SELECT USING (true);

CREATE POLICY "Admins can manage auction results" ON auction_results
    FOR ALL USING (
        EXISTS (
            SELECT 1 FROM users 
            WHERE id::text = auth.uid()::text 
            AND role = 'admin'
        )
    );

-- Notifications policies
CREATE POLICY "Users can view their own notifications" ON notifications
    FOR SELECT USING (
        user_id::text = auth.uid()::text
    );

CREATE POLICY "Users can update their own notifications" ON notifications
    FOR UPDATE USING (
        user_id::text = auth.uid()::text
    );

CREATE POLICY "System can insert notifications" ON notifications
    FOR INSERT WITH CHECK (true);

-- Create functions for common operations

-- Function to generate lot number
CREATE OR REPLACE FUNCTION generate_lot_number()
RETURNS TEXT AS $$
DECLARE
    lot_no TEXT;
BEGIN
    lot_no := 'LOT-' || TO_CHAR(NOW(), 'YYYYMMDD') || '-' || LPAD(nextval('lot_sequence')::text, 4, '0');
    RETURN lot_no;
END;
$$ LANGUAGE plpgsql;

-- Create sequence for lot numbers
CREATE SEQUENCE IF NOT EXISTS lot_sequence START 1;

-- Function to check if user is admin
CREATE OR REPLACE FUNCTION is_admin(user_id UUID)
RETURNS BOOLEAN AS $$
BEGIN
    RETURN EXISTS (
        SELECT 1 FROM users 
        WHERE id = user_id AND role = 'admin'
    );
END;
$$ LANGUAGE plpgsql;

-- Function to get user role
CREATE OR REPLACE FUNCTION get_user_role(user_id UUID)
RETURNS user_role AS $$
DECLARE
    user_role_val user_role;
BEGIN
    SELECT role INTO user_role_val FROM users WHERE id = user_id;
    RETURN user_role_val;
END;
$$ LANGUAGE plpgsql;

-- Insert default admin user
INSERT INTO users (name, mobile, email, role, password_hash, is_verified) 
VALUES (
    'Admin User', 
    '9999999999', 
    'admin@kisansetu.com', 
    'admin', 
    crypt('Admin@123', gen_salt('bf')), 
    true
) ON CONFLICT (email) DO NOTHING;
