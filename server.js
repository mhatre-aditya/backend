const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
require('dotenv').config();

// Import route modules
const authRoutes = require('./functions/auth');
const farmerRoutes = require('./functions/farmer');
const traderRoutes = require('./functions/trader');
const warehouseRoutes = require('./functions/warehouse');
const adminRoutes = require('./functions/admin');
const aiRoutes = require('./functions/ai');
const auctionRoutes = require('./functions/auction');

const app = express();
const PORT = process.env.PORT || 3001;

// Security middleware
app.use(helmet());

// CORS configuration
app.use(cors({
    origin: process.env.NODE_ENV === 'production' 
        ? ['https://your-frontend-domain.com'] 
        : ['http://localhost:3000', 'http://localhost:5173'],
    credentials: true
}));

// Rate limiting
const generalLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: 100, // limit each IP to 100 requests per windowMs
    message: 'Too many requests from this IP, please try again later.'
});

app.use(generalLimiter);

// Body parsing middleware
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// Request logging middleware
app.use((req, res, next) => {
    console.log(`${new Date().toISOString()} - ${req.method} ${req.path} - ${req.ip}`);
    next();
});

// Health check endpoint
app.get('/health', (req, res) => {
    res.json({
        status: 'OK',
        timestamp: new Date().toISOString(),
        uptime: process.uptime(),
        environment: process.env.NODE_ENV || 'development'
    });
});

// API routes
app.use('/api/auth', authRoutes.router);
app.use('/api/farmer', farmerRoutes);
app.use('/api/trader', traderRoutes);
app.use('/api/warehouse', warehouseRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/ai', aiRoutes);
app.use('/api/auction', auctionRoutes);

// Root endpoint
app.get('/', (req, res) => {
    res.json({
        message: 'KISANsetu Backend API',
        version: '1.0.0',
        status: 'active',
        endpoints: {
            auth: '/api/auth',
            farmer: '/api/farmer',
            trader: '/api/trader',
            warehouse: '/api/warehouse',
            admin: '/api/admin',
            ai: '/api/ai',
            auction: '/api/auction'
        },
        documentation: 'https://github.com/your-repo/kisansetu-backend'
    });
});

// API documentation endpoint
app.get('/api/docs', (req, res) => {
    res.json({
        title: 'KISANsetu Backend API Documentation',
        version: '1.0.0',
        description: 'Backend API for KISANsetu agricultural platform',
        endpoints: {
            auth: {
                'POST /register': 'Register new user (farmer/trader/warehouse)',
                'POST /login': 'User login with email/mobile and password',
                'POST /admin-login': 'Admin login with static credentials',
                'POST /send-otp': 'Send OTP to mobile number',
                'POST /verify-otp': 'Verify OTP',
                'GET /status': 'Get user authentication status',
                'POST /logout': 'User logout'
            },
            farmer: {
                'GET /dashboard': 'Get farmer dashboard with lots and statistics',
                'GET /lots/:id': 'Get specific lot details',
                'POST /lots': 'Create new lot',
                'PUT /lots/:id': 'Update lot details',
                'DELETE /lots/:id': 'Delete lot',
                'POST /sell-direct': 'Request direct sale to trader',
                'GET /notifications': 'Get farmer notifications',
                'PUT /notifications/:id/read': 'Mark notification as read'
            },
            trader: {
                'GET /dashboard': 'Get trader dashboard with auctions and bids',
                'GET /auctions': 'Get available auctions',
                'GET /auctions/:id': 'Get specific auction details',
                'POST /auctions/:id/join': 'Join auction',
                'POST /auctions/:id/bid': 'Place bid in auction',
                'GET /bid-history': 'Get trader bid history',
                'GET /notifications': 'Get trader notifications',
                'PUT /notifications/:id/read': 'Mark notification as read'
            },
            warehouse: {
                'GET /dashboard': 'Get warehouse dashboard with crops and capacity',
                'POST /register-crop': 'Register crop in warehouse',
                'GET /crops': 'Get warehouse crops',
                'GET /crops/:id': 'Get specific crop details',
                'PUT /crops/:id': 'Update crop details',
                'DELETE /crops/:id': 'Delete crop',
                'GET /reports': 'Get warehouse reports and statistics',
                'GET /notifications': 'Get warehouse notifications',
                'PUT /notifications/:id/read': 'Mark notification as read'
            },
            admin: {
                'GET /dashboard': 'Get admin dashboard with statistics',
                'GET /users': 'Get all users with filtering',
                'GET /users/:id': 'Get specific user details',
                'POST /users/verify/:id': 'Verify or reject user',
                'GET /lots': 'Get all lots with filtering',
                'PUT /lots/:id/status': 'Update lot status',
                'POST /auctions/create': 'Create new auction',
                'GET /auctions': 'Get all auctions',
                'PUT /auctions/:id/start': 'Start auction',
                'POST /auctions/close/:id': 'Close auction and determine winner'
            },
            ai: {
                'POST /crop-quality': 'Analyze crop quality using AI',
                'POST /spoilage': 'Predict crop spoilage using AI',
                'POST /crop-health': 'Analyze crop health using AI',
                'POST /market-price-prediction': 'Predict market prices',
                'POST /yield-prediction': 'Predict crop yield',
                'GET /models/status': 'Get AI models status'
            },
            auction: {
                'GET /active': 'Get all active auctions',
                'GET /:id/live': 'Get live auction details',
                'POST /:id/bid': 'Place bid in auction',
                'GET /:id/bids': 'Get auction bid history',
                'GET /:id/statistics': 'Get auction statistics',
                'GET /:id/updates': 'Get real-time auction updates'
            }
        },
        authentication: {
            type: 'JWT Bearer Token',
            header: 'Authorization: Bearer <token>',
            note: 'All endpoints except auth require authentication'
        },
        roles: {
            farmer: 'Can manage lots, view auctions, request direct sales',
            trader: 'Can participate in auctions, place bids, view bid history',
            warehouse: 'Can register crops, manage storage, generate reports',
            admin: 'Can verify users, manage auctions, view all data'
        }
    });
});

// Error handling middleware
app.use((err, req, res, next) => {
    console.error('Error:', err);
    
    if (err.type === 'entity.parse.failed') {
        return res.status(400).json({ 
            error: 'Invalid JSON in request body' 
        });
    }
    
    if (err.type === 'entity.too.large') {
        return res.status(413).json({ 
            error: 'Request entity too large' 
        });
    }
    
    res.status(500).json({ 
        error: process.env.NODE_ENV === 'production' 
            ? 'Internal server error' 
            : err.message 
    });
});

// 404 handler
app.use('*', (req, res) => {
    res.status(404).json({
        error: 'Endpoint not found',
        path: req.originalUrl,
        method: req.method,
        availableEndpoints: [
            'GET /',
            'GET /health',
            'GET /api/docs',
            'POST /api/auth/register',
            'POST /api/auth/login',
            'POST /api/auth/admin-login',
            'POST /api/auth/send-otp',
            'POST /api/auth/verify-otp',
            'GET /api/auth/status',
            'POST /api/auth/logout'
        ]
    });
});

// Graceful shutdown
process.on('SIGTERM', () => {
    console.log('SIGTERM received, shutting down gracefully');
    process.exit(0);
});

process.on('SIGINT', () => {
    console.log('SIGINT received, shutting down gracefully');
    process.exit(0);
});

// Start server
app.listen(PORT, () => {
    console.log(`🚀 KISANsetu Backend Server running on port ${PORT}`);
    console.log(`📚 API Documentation: http://localhost:${PORT}/api/docs`);
    console.log(`🏥 Health Check: http://localhost:${PORT}/health`);
    console.log(`🌍 Environment: ${process.env.NODE_ENV || 'development'}`);
});

module.exports = app;
