const express = require('express');
const { body, validationResult } = require('express-validator');
const rateLimit = require('express-rate-limit');
const {
    generateToken,
    verifyToken,
    hashPassword,
    generateOTP,
    storeOTP,
    verifyOTP,
    checkUserExists,
    createUser,
    getUserByCredentials,
    getUserById,
    updateUserVerification,
    createRoleProfile,
    sendNotification
} = require('../lib/auth');

const router = express.Router();

// Rate limiting for auth endpoints
const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: 5, // limit each IP to 5 requests per windowMs
    message: 'Too many authentication attempts, please try again later.'
});

const otpLimiter = rateLimit({
    windowMs: 1 * 60 * 1000, // 1 minute
    max: 3, // limit each IP to 3 OTP requests per minute
    message: 'Too many OTP requests, please try again later.'
});

// Middleware to verify JWT token
const authenticateToken = (req, res, next) => {
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1];

    if (!token) {
        return res.status(401).json({ error: 'Access token required' });
    }

    try {
        const decoded = verifyToken(token);
        req.user = decoded;
        next();
    } catch (error) {
        return res.status(403).json({ error: 'Invalid or expired token' });
    }
};

// Middleware to check if user is verified
const requireVerification = async (req, res, next) => {
    try {
        const user = await getUserById(req.user.userId);
        if (!user.is_verified) {
            return res.status(403).json({ 
                error: 'Account not verified. Please wait for admin approval.' 
            });
        }
        req.userProfile = user;
        next();
    } catch (error) {
        return res.status(500).json({ error: error.message });
    }
};

// POST /auth/register
router.post('/register', authLimiter, [
    body('name').trim().isLength({ min: 2 }).withMessage('Name must be at least 2 characters'),
    body('mobile').isMobilePhone('any').withMessage('Valid mobile number required'),
    body('email').isEmail().withMessage('Valid email required'),
    body('password').isLength({ min: 6 }).withMessage('Password must be at least 6 characters'),
    body('role').isIn(['farmer', 'trader', 'warehouse']).withMessage('Valid role required'),
    body('documentNo').optional().trim(),
    body('profileData').optional().isObject()
], async (req, res) => {
    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return res.status(400).json({ errors: errors.array() });
        }

        const { name, mobile, email, password, role, documentNo, profileData } = req.body;

        // Check if user already exists
        const userExists = await checkUserExists(email, mobile);
        if (userExists) {
            return res.status(400).json({ error: 'User already exists with this email or mobile' });
        }

        // Hash password
        const passwordHash = await hashPassword(password);

        // Create user
        const userData = {
            name,
            mobile,
            email,
            role,
            password_hash: passwordHash,
            document_no: documentNo,
            is_verified: false
        };

        const user = await createUser(userData);

        // Create role-specific profile if profileData is provided
        if (profileData) {
            await createRoleProfile(role, user.id, profileData);
        }

        // Send notification to admin
        await sendNotification(
            null, // Will be handled by admin notification system
            'New User Registration',
            `New ${role} registered: ${name} (${email})`,
            'info'
        );

        res.status(201).json({
            message: 'Registration successful. Please wait for admin approval.',
            userId: user.id
        });

    } catch (error) {
        console.error('Registration error:', error);
        res.status(500).json({ error: error.message });
    }
});

// POST /auth/login
router.post('/login', authLimiter, [
    body('emailOrMobile').notEmpty().withMessage('Email or mobile required'),
    body('password').notEmpty().withMessage('Password required')
], async (req, res) => {
    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return res.status(400).json({ errors: errors.array() });
        }

        const { emailOrMobile, password } = req.body;

        const user = await getUserByCredentials(emailOrMobile, password);

        if (!user.is_verified) {
            return res.status(403).json({ 
                error: 'Account not verified. Please wait for admin approval.' 
            });
        }

        const token = generateToken(user.id, user.role);

        res.json({
            message: 'Login successful',
            token,
            user: {
                id: user.id,
                name: user.name,
                email: user.email,
                mobile: user.mobile,
                role: user.role
            }
        });

    } catch (error) {
        console.error('Login error:', error);
        res.status(401).json({ error: error.message });
    }
});

// POST /auth/admin-login
router.post('/admin-login', authLimiter, [
    body('email').isEmail().withMessage('Valid email required'),
    body('password').notEmpty().withMessage('Password required')
], async (req, res) => {
    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return res.status(400).json({ errors: errors.array() });
        }

        const { email, password } = req.body;

        // Check if it's admin credentials
        if (email !== process.env.ADMIN_EMAIL || password !== process.env.ADMIN_PASSWORD) {
            return res.status(401).json({ error: 'Invalid admin credentials' });
        }

        // Get admin user
        const user = await getUserByCredentials(email, password);
        
        if (user.role !== 'admin') {
            return res.status(403).json({ error: 'Access denied' });
        }

        const token = generateToken(user.id, user.role);

        res.json({
            message: 'Admin login successful',
            token,
            user: {
                id: user.id,
                name: user.name,
                email: user.email,
                role: user.role
            }
        });

    } catch (error) {
        console.error('Admin login error:', error);
        res.status(401).json({ error: error.message });
    }
});

// POST /auth/send-otp
router.post('/send-otp', otpLimiter, [
    body('mobile').isMobilePhone('any').withMessage('Valid mobile number required')
], async (req, res) => {
    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return res.status(400).json({ errors: errors.array() });
        }

        const { mobile } = req.body;
        const otp = generateOTP();

        // Store OTP in database
        await storeOTP(mobile, otp);

        // In production, you would send SMS via Twilio or similar service
        console.log(`OTP for ${mobile}: ${otp}`);

        res.json({
            message: 'OTP sent successfully',
            // Remove this in production
            otp: process.env.NODE_ENV === 'development' ? otp : undefined
        });

    } catch (error) {
        console.error('Send OTP error:', error);
        res.status(500).json({ error: error.message });
    }
});

// POST /auth/verify-otp
router.post('/verify-otp', [
    body('mobile').isMobilePhone('any').withMessage('Valid mobile number required'),
    body('otp').isLength({ min: 6, max: 6 }).withMessage('OTP must be 6 digits')
], async (req, res) => {
    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return res.status(400).json({ errors: errors.array() });
        }

        const { mobile, otp } = req.body;

        await verifyOTP(mobile, otp);

        res.json({
            message: 'OTP verified successfully'
        });

    } catch (error) {
        console.error('Verify OTP error:', error);
        res.status(400).json({ error: error.message });
    }
});

// GET /auth/status
router.get('/status', authenticateToken, async (req, res) => {
    try {
        const user = await getUserById(req.user.userId);
        
        res.json({
            user: {
                id: user.id,
                name: user.name,
                email: user.email,
                mobile: user.mobile,
                role: user.role,
                is_verified: user.is_verified
            }
        });

    } catch (error) {
        console.error('Status check error:', error);
        res.status(500).json({ error: error.message });
    }
});

// POST /auth/logout
router.post('/logout', authenticateToken, (req, res) => {
    // In a stateless JWT system, logout is handled client-side
    // You could implement a token blacklist here if needed
    res.json({ message: 'Logout successful' });
});

module.exports = { router, authenticateToken, requireVerification };
