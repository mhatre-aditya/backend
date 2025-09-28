const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { supabase, supabaseAdmin } = require('../lib/supabase');

const JWT_SECRET = process.env.JWT_SECRET || 'your-secret-key';

// Generate JWT token
const generateToken = (userId, role) => {
    return jwt.sign(
        { userId, role },
        JWT_SECRET,
        { expiresIn: '24h' }
    );
};

// Verify JWT token
const verifyToken = (token) => {
    try {
        return jwt.verify(token, JWT_SECRET);
    } catch (error) {
        throw new Error('Invalid token');
    }
};

// Hash password
const hashPassword = async (password) => {
    return await bcrypt.hash(password, 12);
};

// Compare password
const comparePassword = async (password, hash) => {
    return await bcrypt.compare(password, hash);
};

// Generate OTP
const generateOTP = () => {
    return Math.floor(100000 + Math.random() * 900000).toString();
};

// Store OTP in database
const storeOTP = async (mobile, otp) => {
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000); // 10 minutes
    
    const { error } = await supabaseAdmin
        .from('otp_verifications')
        .insert({
            mobile,
            otp,
            expires_at: expiresAt.toISOString()
        });

    if (error) {
        throw new Error('Failed to store OTP');
    }
};

// Verify OTP
const verifyOTP = async (mobile, otp) => {
    const { data, error } = await supabaseAdmin
        .from('otp_verifications')
        .select('*')
        .eq('mobile', mobile)
        .eq('otp', otp)
        .eq('verified', false)
        .gte('expires_at', new Date().toISOString())
        .order('created_at', { ascending: false })
        .limit(1);

    if (error) {
        throw new Error('Failed to verify OTP');
    }

    if (!data || data.length === 0) {
        throw new Error('Invalid or expired OTP');
    }

    // Mark OTP as verified
    await supabaseAdmin
        .from('otp_verifications')
        .update({ verified: true })
        .eq('id', data[0].id);

    return true;
};

// Check if user exists
const checkUserExists = async (email, mobile) => {
    const { data, error } = await supabaseAdmin
        .from('users')
        .select('id, email, mobile')
        .or(`email.eq.${email},mobile.eq.${mobile}`);

    if (error) {
        throw new Error('Failed to check user existence');
    }

    return data && data.length > 0;
};

// Create user
const createUser = async (userData) => {
    const { data, error } = await supabaseAdmin
        .from('users')
        .insert(userData)
        .select()
        .single();

    if (error) {
        throw new Error('Failed to create user');
    }

    return data;
};

// Get user by credentials
const getUserByCredentials = async (emailOrMobile, password) => {
    const { data, error } = await supabaseAdmin
        .from('users')
        .select('*')
        .or(`email.eq.${emailOrMobile},mobile.eq.${emailOrMobile}`)
        .single();

    if (error) {
        throw new Error('User not found');
    }

    const isValidPassword = await comparePassword(password, data.password_hash);
    if (!isValidPassword) {
        throw new Error('Invalid credentials');
    }

    return data;
};

// Get user by ID
const getUserById = async (userId) => {
    const { data, error } = await supabaseAdmin
        .from('users')
        .select('*')
        .eq('id', userId)
        .single();

    if (error) {
        throw new Error('User not found');
    }

    return data;
};

// Update user verification status
const updateUserVerification = async (userId, isVerified) => {
    const { data, error } = await supabaseAdmin
        .from('users')
        .update({ is_verified: isVerified })
        .eq('id', userId)
        .select()
        .single();

    if (error) {
        throw new Error('Failed to update user verification');
    }

    return data;
};

// Create role-specific profile
const createRoleProfile = async (role, userId, profileData) => {
    let tableName;
    switch (role) {
        case 'farmer':
            tableName = 'farmers';
            break;
        case 'trader':
            tableName = 'traders';
            break;
        case 'warehouse':
            tableName = 'warehouses';
            break;
        default:
            throw new Error('Invalid role');
    }

    const { data, error } = await supabaseAdmin
        .from(tableName)
        .insert({ user_id: userId, ...profileData })
        .select()
        .single();

    if (error) {
        throw new Error(`Failed to create ${role} profile`);
    }

    return data;
};

// Get role-specific profile
const getRoleProfile = async (role, userId) => {
    let tableName;
    switch (role) {
        case 'farmer':
            tableName = 'farmers';
            break;
        case 'trader':
            tableName = 'traders';
            break;
        case 'warehouse':
            tableName = 'warehouses';
            break;
        default:
            throw new Error('Invalid role');
    }

    const { data, error } = await supabaseAdmin
        .from(tableName)
        .select('*')
        .eq('user_id', userId)
        .single();

    if (error) {
        throw new Error(`Failed to get ${role} profile`);
    }

    return data;
};

// Send notification
const sendNotification = async (userId, title, message, type = 'info') => {
    const { data, error } = await supabaseAdmin
        .from('notifications')
        .insert({
            user_id: userId,
            title,
            message,
            type
        })
        .select()
        .single();

    if (error) {
        throw new Error('Failed to send notification');
    }

    return data;
};

module.exports = {
    generateToken,
    verifyToken,
    hashPassword,
    comparePassword,
    generateOTP,
    storeOTP,
    verifyOTP,
    checkUserExists,
    createUser,
    getUserByCredentials,
    getUserById,
    updateUserVerification,
    createRoleProfile,
    getRoleProfile,
    sendNotification
};
