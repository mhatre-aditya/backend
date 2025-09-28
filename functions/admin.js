const express = require('express');
const { body, validationResult } = require('express-validator');
const { supabaseAdmin } = require('../lib/supabase');
const { authenticateToken, requireVerification } = require('./auth');
const { sendNotification } = require('../lib/auth');

const router = express.Router();

// Apply authentication middleware to all admin routes
router.use(authenticateToken);
router.use(requireVerification);

// Middleware to ensure user is an admin
const requireAdmin = async (req, res, next) => {
    if (req.userProfile.role !== 'admin') {
        return res.status(403).json({ error: 'Access denied. Admin role required.' });
    }
    next();
};

router.use(requireAdmin);

// GET /admin/users
router.get('/users', async (req, res) => {
    try {
        const { page = 1, limit = 20, role, verified } = req.query;
        const offset = (page - 1) * limit;

        let query = supabaseAdmin
            .from('users')
            .select(`
                *,
                farmers (
                    aadhaar_number,
                    land_area,
                    location
                ),
                traders (
                    trade_license,
                    business_name,
                    location
                ),
                warehouses (
                    warehouse_name,
                    capacity,
                    location,
                    license_number
                )
            `)
            .order('created_at', { ascending: false })
            .range(offset, offset + limit - 1);

        if (role) {
            query = query.eq('role', role);
        }

        if (verified !== undefined) {
            query = query.eq('is_verified', verified === 'true');
        }

        const { data: users, error } = await query;

        if (error) {
            throw new Error('Failed to fetch users');
        }

        res.json({
            users,
            pagination: {
                page: parseInt(page),
                limit: parseInt(limit),
                hasMore: users.length === parseInt(limit)
            }
        });

    } catch (error) {
        console.error('Get users error:', error);
        res.status(500).json({ error: error.message });
    }
});

// GET /admin/users/:id
router.get('/users/:id', async (req, res) => {
    try {
        const userId = req.params.id;

        const { data: user, error } = await supabaseAdmin
            .from('users')
            .select(`
                *,
                farmers (
                    aadhaar_number,
                    land_area,
                    location
                ),
                traders (
                    trade_license,
                    business_name,
                    location
                ),
                warehouses (
                    warehouse_name,
                    capacity,
                    location,
                    license_number
                )
            `)
            .eq('id', userId)
            .single();

        if (error) {
            throw new Error('User not found');
        }

        res.json({ user });

    } catch (error) {
        console.error('Get user details error:', error);
        res.status(500).json({ error: error.message });
    }
});

// POST /admin/users/verify/:id
router.post('/users/verify/:id', [
    body('isVerified').isBoolean().withMessage('Verification status must be boolean'),
    body('reason').optional().trim()
], async (req, res) => {
    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return res.status(400).json({ errors: errors.array() });
        }

        const userId = req.params.id;
        const { isVerified, reason } = req.body;

        // Get user details
        const { data: user, error: userError } = await supabaseAdmin
            .from('users')
            .select('*')
            .eq('id', userId)
            .single();

        if (userError) {
            throw new Error('User not found');
        }

        // Update user verification status
        const { data: updatedUser, error: updateError } = await supabaseAdmin
            .from('users')
            .update({ is_verified: isVerified })
            .eq('id', userId)
            .select()
            .single();

        if (updateError) {
            throw new Error('Failed to update user verification');
        }

        // Send notification to user
        const notificationTitle = isVerified ? 'Account Verified' : 'Account Rejected';
        const notificationMessage = isVerified 
            ? 'Your account has been verified. You can now access all features.'
            : `Your account verification was rejected. ${reason || 'Please contact support for more information.'}`;

        await sendNotification(
            userId,
            notificationTitle,
            notificationMessage,
            isVerified ? 'success' : 'error'
        );

        res.json({
            message: `User ${isVerified ? 'verified' : 'rejected'} successfully`,
            user: updatedUser
        });

    } catch (error) {
        console.error('Verify user error:', error);
        res.status(500).json({ error: error.message });
    }
});

// GET /admin/lots
router.get('/lots', async (req, res) => {
    try {
        const { page = 1, limit = 20, status, farmerId } = req.query;
        const offset = (page - 1) * limit;

        let query = supabaseAdmin
            .from('farmer_lots')
            .select(`
                *,
                farmers (
                    users (
                        name,
                        mobile,
                        email
                    )
                ),
                warehouses (
                    warehouse_name,
                    location
                )
            `)
            .order('created_at', { ascending: false })
            .range(offset, offset + limit - 1);

        if (status) {
            query = query.eq('status', status);
        }

        if (farmerId) {
            query = query.eq('farmer_id', farmerId);
        }

        const { data: lots, error } = await query;

        if (error) {
            throw new Error('Failed to fetch lots');
        }

        res.json({
            lots,
            pagination: {
                page: parseInt(page),
                limit: parseInt(limit),
                hasMore: lots.length === parseInt(limit)
            }
        });

    } catch (error) {
        console.error('Get lots error:', error);
        res.status(500).json({ error: error.message });
    }
});

// PUT /admin/lots/:id/status
router.put('/lots/:id/status', [
    body('status').isIn(['pending', 'approved', 'rejected', 'in_auction', 'sold', 'expired']).withMessage('Invalid status'),
    body('reason').optional().trim()
], async (req, res) => {
    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return res.status(400).json({ errors: errors.array() });
        }

        const lotId = req.params.id;
        const { status, reason } = req.body;

        // Update lot status
        const { data: updatedLot, error: updateError } = await supabaseAdmin
            .from('farmer_lots')
            .update({ status })
            .eq('id', lotId)
            .select(`
                *,
                farmers (
                    user_id
                )
            `)
            .single();

        if (updateError) {
            throw new Error('Failed to update lot status');
        }

        // Send notification to farmer
        const notificationTitle = `Lot ${status.charAt(0).toUpperCase() + status.slice(1)}`;
        const notificationMessage = reason || `Your lot has been ${status}`;

        await sendNotification(
            updatedLot.farmers.user_id,
            notificationTitle,
            notificationMessage,
            status === 'approved' ? 'success' : 'info'
        );

        res.json({
            message: 'Lot status updated successfully',
            lot: updatedLot
        });

    } catch (error) {
        console.error('Update lot status error:', error);
        res.status(500).json({ error: error.message });
    }
});

// POST /admin/auctions/create
router.post('/auctions/create', [
    body('mandiName').trim().notEmpty().withMessage('Mandi name is required'),
    body('lotId').isUUID().withMessage('Valid lot ID required'),
    body('startTime').isISO8601().withMessage('Valid start time required'),
    body('endTime').isISO8601().withMessage('Valid end time required'),
    body('minBidAmount').optional().isNumeric().withMessage('Minimum bid amount must be a number')
], async (req, res) => {
    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return res.status(400).json({ errors: errors.array() });
        }

        const { mandiName, lotId, startTime, endTime, minBidAmount } = req.body;

        // Validate time range
        if (new Date(startTime) >= new Date(endTime)) {
            return res.status(400).json({ 
                error: 'End time must be after start time' 
            });
        }

        if (new Date(startTime) <= new Date()) {
            return res.status(400).json({ 
                error: 'Start time must be in the future' 
            });
        }

        // Check if lot exists and is approved
        const { data: lot, error: lotError } = await supabaseAdmin
            .from('farmer_lots')
            .select('id, status, base_price')
            .eq('id', lotId)
            .single();

        if (lotError) {
            throw new Error('Lot not found');
        }

        if (lot.status !== 'approved') {
            return res.status(400).json({ 
                error: 'Lot must be approved before creating auction' 
            });
        }

        // Create auction
        const { data: auction, error: auctionError } = await supabaseAdmin
            .from('auctions')
            .insert({
                mandi_name: mandiName,
                lot_id: lotId,
                start_time: startTime,
                end_time: endTime,
                min_bid_amount: minBidAmount || lot.base_price || 0,
                status: 'scheduled'
            })
            .select()
            .single();

        if (auctionError) {
            throw new Error('Failed to create auction');
        }

        // Update lot status to in_auction
        const { error: updateLotError } = await supabaseAdmin
            .from('farmer_lots')
            .update({ status: 'in_auction' })
            .eq('id', lotId);

        if (updateLotError) {
            console.error('Failed to update lot status:', updateLotError);
        }

        res.status(201).json({
            message: 'Auction created successfully',
            auction
        });

    } catch (error) {
        console.error('Create auction error:', error);
        res.status(500).json({ error: error.message });
    }
});

// GET /admin/auctions
router.get('/auctions', async (req, res) => {
    try {
        const { page = 1, limit = 20, status } = req.query;
        const offset = (page - 1) * limit;

        let query = supabaseAdmin
            .from('auctions')
            .select(`
                *,
                farmer_lots (
                    crop_name,
                    quantity,
                    unit,
                    base_price,
                    farmers (
                        users (
                            name,
                            mobile
                        )
                    )
                ),
                bids (
                    id,
                    bid_amount,
                    created_at,
                    traders (
                        business_name
                    )
                ),
                auction_results (
                    final_price,
                    winning_trader_id,
                    traders (
                        business_name
                    )
                )
            `)
            .order('created_at', { ascending: false })
            .range(offset, offset + limit - 1);

        if (status) {
            query = query.eq('status', status);
        }

        const { data: auctions, error } = await query;

        if (error) {
            throw new Error('Failed to fetch auctions');
        }

        res.json({
            auctions,
            pagination: {
                page: parseInt(page),
                limit: parseInt(limit),
                hasMore: auctions.length === parseInt(limit)
            }
        });

    } catch (error) {
        console.error('Get auctions error:', error);
        res.status(500).json({ error: error.message });
    }
});

// PUT /admin/auctions/:id/start
router.put('/auctions/:id/start', async (req, res) => {
    try {
        const auctionId = req.params.id;

        // Check if auction exists
        const { data: auction, error: auctionError } = await supabaseAdmin
            .from('auctions')
            .select('id, status, start_time')
            .eq('id', auctionId)
            .single();

        if (auctionError) {
            throw new Error('Auction not found');
        }

        if (auction.status !== 'scheduled') {
            return res.status(400).json({ 
                error: 'Auction must be scheduled to start' 
            });
        }

        // Update auction status to active
        const { data: updatedAuction, error: updateError } = await supabaseAdmin
            .from('auctions')
            .update({ status: 'active' })
            .eq('id', auctionId)
            .select()
            .single();

        if (updateError) {
            throw new Error('Failed to start auction');
        }

        res.json({
            message: 'Auction started successfully',
            auction: updatedAuction
        });

    } catch (error) {
        console.error('Start auction error:', error);
        res.status(500).json({ error: error.message });
    }
});

// POST /admin/auctions/close/:id
router.post('/auctions/close/:id', async (req, res) => {
    try {
        const auctionId = req.params.id;

        // Get auction with bids
        const { data: auction, error: auctionError } = await supabaseAdmin
            .from('auctions')
            .select(`
                *,
                farmer_lots (
                    farmer_id,
                    farmers (
                        user_id
                    )
                ),
                bids (
                    id,
                    trader_id,
                    bid_amount,
                    created_at,
                    traders (
                        business_name
                    )
                )
            `)
            .eq('id', auctionId)
            .single();

        if (auctionError) {
            throw new Error('Auction not found');
        }

        if (auction.status !== 'active') {
            return res.status(400).json({ 
                error: 'Auction must be active to close' 
            });
        }

        // Find winning bid
        let winningBid = null;
        if (auction.bids && auction.bids.length > 0) {
            winningBid = auction.bids.reduce((highest, bid) => 
                bid.bid_amount > highest.bid_amount ? bid : highest
            );
        }

        // Update auction status
        const { error: updateAuctionError } = await supabaseAdmin
            .from('auctions')
            .update({ status: 'completed' })
            .eq('id', auctionId);

        if (updateAuctionError) {
            throw new Error('Failed to close auction');
        }

        // Create auction result
        let auctionResult = null;
        if (winningBid) {
            const { data: result, error: resultError } = await supabaseAdmin
                .from('auction_results')
                .insert({
                    auction_id: auctionId,
                    winning_trader_id: winningBid.trader_id,
                    final_price: winningBid.bid_amount
                })
                .select()
                .single();

            if (resultError) {
                console.error('Failed to create auction result:', resultError);
            } else {
                auctionResult = result;
            }

            // Update lot status to sold
            const { error: updateLotError } = await supabaseAdmin
                .from('farmer_lots')
                .update({ 
                    status: 'sold',
                    base_price: winningBid.bid_amount
                })
                .eq('id', auction.lot_id);

            if (updateLotError) {
                console.error('Failed to update lot status:', updateLotError);
            }

            // Send notifications
            if (auction.farmer_lots && auction.farmer_lots.farmers) {
                await sendNotification(
                    auction.farmer_lots.farmers.user_id,
                    'Auction Completed',
                    `Your lot was sold for ₹${winningBid.bid_amount} to ${winningBid.traders.business_name}`,
                    'success'
                );
            }

            // Notify winning trader
            const { data: trader, error: traderError } = await supabaseAdmin
                .from('traders')
                .select('user_id')
                .eq('id', winningBid.trader_id)
                .single();

            if (!traderError) {
                await sendNotification(
                    trader.user_id,
                    'Auction Won',
                    `You won the auction for ₹${winningBid.bid_amount}`,
                    'success'
                );
            }
        } else {
            // No bids - update lot status back to approved
            const { error: updateLotError } = await supabaseAdmin
                .from('farmer_lots')
                .update({ status: 'approved' })
                .eq('id', auction.lot_id);

            if (updateLotError) {
                console.error('Failed to update lot status:', updateLotError);
            }
        }

        res.json({
            message: 'Auction closed successfully',
            auctionResult,
            winningBid: winningBid ? {
                trader: winningBid.traders.business_name,
                amount: winningBid.bid_amount
            } : null
        });

    } catch (error) {
        console.error('Close auction error:', error);
        res.status(500).json({ error: error.message });
    }
});

// GET /admin/dashboard
router.get('/dashboard', async (req, res) => {
    try {
        // Get user statistics
        const { data: users, error: usersError } = await supabaseAdmin
            .from('users')
            .select('role, is_verified, created_at');

        if (usersError) {
            throw new Error('Failed to fetch user statistics');
        }

        // Get lot statistics
        const { data: lots, error: lotsError } = await supabaseAdmin
            .from('farmer_lots')
            .select('status, created_at');

        if (lotsError) {
            throw new Error('Failed to fetch lot statistics');
        }

        // Get auction statistics
        const { data: auctions, error: auctionsError } = await supabaseAdmin
            .from('auctions')
            .select('status, created_at');

        if (auctionsError) {
            throw new Error('Failed to fetch auction statistics');
        }

        // Calculate statistics
        const stats = {
            users: {
                total: users.length,
                farmers: users.filter(u => u.role === 'farmer').length,
                traders: users.filter(u => u.role === 'trader').length,
                warehouses: users.filter(u => u.role === 'warehouse').length,
                verified: users.filter(u => u.is_verified).length,
                pending: users.filter(u => !u.is_verified).length
            },
            lots: {
                total: lots.length,
                pending: lots.filter(l => l.status === 'pending').length,
                approved: lots.filter(l => l.status === 'approved').length,
                inAuction: lots.filter(l => l.status === 'in_auction').length,
                sold: lots.filter(l => l.status === 'sold').length
            },
            auctions: {
                total: auctions.length,
                scheduled: auctions.filter(a => a.status === 'scheduled').length,
                active: auctions.filter(a => a.status === 'active').length,
                completed: auctions.filter(a => a.status === 'completed').length
            }
        };

        // Get recent activities
        const { data: recentUsers, error: recentUsersError } = await supabaseAdmin
            .from('users')
            .select('name, role, created_at')
            .order('created_at', { ascending: false })
            .limit(5);

        const { data: recentLots, error: recentLotsError } = await supabaseAdmin
            .from('farmer_lots')
            .select(`
                crop_name,
                quantity,
                unit,
                status,
                created_at,
                farmers (
                    users (
                        name
                    )
                )
            `)
            .order('created_at', { ascending: false })
            .limit(5);

        res.json({
            stats,
            recentUsers: recentUsersError ? [] : recentUsers,
            recentLots: recentLotsError ? [] : recentLots
        });

    } catch (error) {
        console.error('Admin dashboard error:', error);
        res.status(500).json({ error: error.message });
    }
});

module.exports = router;
