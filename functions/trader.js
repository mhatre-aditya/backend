const express = require('express');
const { body, validationResult } = require('express-validator');
const { supabaseAdmin } = require('../lib/supabase');
const { authenticateToken, requireVerification } = require('./auth');
const { sendNotification } = require('../lib/auth');

const router = express.Router();

// Apply authentication middleware to all trader routes
router.use(authenticateToken);
router.use(requireVerification);

// Middleware to ensure user is a trader
const requireTrader = async (req, res, next) => {
    if (req.userProfile.role !== 'trader') {
        return res.status(403).json({ error: 'Access denied. Trader role required.' });
    }
    next();
};

router.use(requireTrader);

// GET /trader/dashboard
router.get('/dashboard', async (req, res) => {
    try {
        const traderId = req.user.userId;

        // Get trader profile
        const { data: trader, error: traderError } = await supabaseAdmin
            .from('traders')
            .select('*')
            .eq('user_id', traderId)
            .single();

        if (traderError) {
            throw new Error('Trader profile not found');
        }

        // Get available lots for auction
        const { data: availableLots, error: lotsError } = await supabaseAdmin
            .from('farmer_lots')
            .select(`
                *,
                farmers (
                    user_id,
                    users (
                        name,
                        mobile
                    )
                ),
                warehouses (
                    warehouse_name,
                    location
                )
            `)
            .eq('status', 'approved')
            .order('created_at', { ascending: false });

        if (lotsError) {
            throw new Error('Failed to fetch available lots');
        }

        // Get ongoing auctions
        const { data: ongoingAuctions, error: auctionsError } = await supabaseAdmin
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
                            name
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
                )
            `)
            .eq('status', 'active')
            .order('start_time', { ascending: true });

        if (auctionsError) {
            throw new Error('Failed to fetch ongoing auctions');
        }

        // Get trader's bid history
        const { data: bidHistory, error: bidHistoryError } = await supabaseAdmin
            .from('bids')
            .select(`
                *,
                auctions (
                    mandi_name,
                    start_time,
                    end_time,
                    status,
                    farmer_lots (
                        crop_name,
                        quantity,
                        unit
                    )
                ),
                auction_results (
                    final_price,
                    winning_trader_id
                )
            `)
            .eq('trader_id', trader.id)
            .order('created_at', { ascending: false })
            .limit(10);

        if (bidHistoryError) {
            throw new Error('Failed to fetch bid history');
        }

        // Get notifications
        const { data: notifications, error: notificationsError } = await supabaseAdmin
            .from('notifications')
            .select('*')
            .eq('user_id', traderId)
            .order('created_at', { ascending: false })
            .limit(10);

        if (notificationsError) {
            throw new Error('Failed to fetch notifications');
        }

        // Calculate dashboard statistics
        const stats = {
            totalBids: bidHistory.length,
            activeBids: ongoingAuctions.length,
            wonAuctions: bidHistory.filter(bid => 
                bid.auction_results && bid.auction_results.winning_trader_id === trader.id
            ).length,
            totalSpent: bidHistory
                .filter(bid => bid.auction_results && bid.auction_results.winning_trader_id === trader.id)
                .reduce((sum, bid) => sum + (bid.auction_results.final_price || 0), 0)
        };

        res.json({
            trader,
            availableLots,
            ongoingAuctions,
            bidHistory,
            notifications,
            stats
        });

    } catch (error) {
        console.error('Trader dashboard error:', error);
        res.status(500).json({ error: error.message });
    }
});

// GET /trader/auctions
router.get('/auctions', async (req, res) => {
    try {
        const { status = 'active', page = 1, limit = 20 } = req.query;
        const offset = (page - 1) * limit;

        const { data: auctions, error } = await supabaseAdmin
            .from('auctions')
            .select(`
                *,
                farmer_lots (
                    crop_name,
                    quantity,
                    unit,
                    base_price,
                    ai_quality_rating,
                    spoilage_days,
                    farmers (
                        users (
                            name,
                            mobile
                        )
                    ),
                    warehouses (
                        warehouse_name,
                        location
                    )
                ),
                bids (
                    id,
                    bid_amount,
                    created_at,
                    traders (
                        business_name
                    )
                )
            `)
            .eq('status', status)
            .order('start_time', { ascending: true })
            .range(offset, offset + limit - 1);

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

// GET /trader/auctions/:id
router.get('/auctions/:id', async (req, res) => {
    try {
        const auctionId = req.params.id;

        const { data: auction, error } = await supabaseAdmin
            .from('auctions')
            .select(`
                *,
                farmer_lots (
                    *,
                    farmers (
                        users (
                            name,
                            mobile
                        )
                    ),
                    warehouses (
                        warehouse_name,
                        location
                    )
                ),
                bids (
                    *,
                    traders (
                        business_name,
                        users (
                            name
                        )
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
            .eq('id', auctionId)
            .single();

        if (error) {
            throw new Error('Auction not found');
        }

        res.json({ auction });

    } catch (error) {
        console.error('Get auction details error:', error);
        res.status(500).json({ error: error.message });
    }
});

// POST /trader/auctions/:id/join
router.post('/auctions/:id/join', async (req, res) => {
    try {
        const auctionId = req.params.id;
        const traderId = req.user.userId;

        // Get trader profile
        const { data: trader, error: traderError } = await supabaseAdmin
            .from('traders')
            .select('id')
            .eq('user_id', traderId)
            .single();

        if (traderError) {
            throw new Error('Trader profile not found');
        }

        // Check if auction exists and is active
        const { data: auction, error: auctionError } = await supabaseAdmin
            .from('auctions')
            .select('id, status, start_time, end_time')
            .eq('id', auctionId)
            .single();

        if (auctionError) {
            throw new Error('Auction not found');
        }

        if (auction.status !== 'active') {
            return res.status(400).json({ 
                error: 'Auction is not active' 
            });
        }

        const now = new Date();
        if (now < new Date(auction.start_time) || now > new Date(auction.end_time)) {
            return res.status(400).json({ 
                error: 'Auction is not currently running' 
            });
        }

        res.json({
            message: 'Successfully joined auction'
        });

    } catch (error) {
        console.error('Join auction error:', error);
        res.status(500).json({ error: error.message });
    }
});

// POST /trader/auctions/:id/bid
router.post('/auctions/:id/bid', [
    body('bidAmount').isNumeric().withMessage('Bid amount must be a number')
], async (req, res) => {
    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return res.status(400).json({ errors: errors.array() });
        }

        const auctionId = req.params.id;
        const traderId = req.user.userId;
        const { bidAmount } = req.body;

        // Get trader profile
        const { data: trader, error: traderError } = await supabaseAdmin
            .from('traders')
            .select('id')
            .eq('user_id', traderId)
            .single();

        if (traderError) {
            throw new Error('Trader profile not found');
        }

        // Check if auction exists and is active
        const { data: auction, error: auctionError } = await supabaseAdmin
            .from('auctions')
            .select('id, status, start_time, end_time, lot_id, min_bid_amount')
            .eq('id', auctionId)
            .single();

        if (auctionError) {
            throw new Error('Auction not found');
        }

        if (auction.status !== 'active') {
            return res.status(400).json({ 
                error: 'Auction is not active' 
            });
        }

        const now = new Date();
        if (now < new Date(auction.start_time) || now > new Date(auction.end_time)) {
            return res.status(400).json({ 
                error: 'Auction is not currently running' 
            });
        }

        // Check minimum bid amount
        if (bidAmount < (auction.min_bid_amount || 0)) {
            return res.status(400).json({ 
                error: `Bid amount must be at least ₹${auction.min_bid_amount}` 
            });
        }

        // Get current highest bid
        const { data: highestBid, error: highestBidError } = await supabaseAdmin
            .from('bids')
            .select('bid_amount')
            .eq('auction_id', auctionId)
            .order('bid_amount', { ascending: false })
            .limit(1);

        if (highestBidError && highestBidError.code !== 'PGRST116') {
            throw new Error('Failed to check current bids');
        }

        if (highestBid && highestBid.length > 0 && bidAmount <= highestBid[0].bid_amount) {
            return res.status(400).json({ 
                error: `Bid amount must be higher than current highest bid of ₹${highestBid[0].bid_amount}` 
            });
        }

        // Create bid
        const { data: bid, error: bidError } = await supabaseAdmin
            .from('bids')
            .insert({
                trader_id: trader.id,
                auction_id: auctionId,
                lot_id: auction.lot_id,
                bid_amount: bidAmount
            })
            .select()
            .single();

        if (bidError) {
            throw new Error('Failed to place bid');
        }

        // Send notification to farmer about new bid
        const { data: lot, error: lotError } = await supabaseAdmin
            .from('farmer_lots')
            .select(`
                farmers (
                    user_id
                )
            `)
            .eq('id', auction.lot_id)
            .single();

        if (!lotError && lot.farmers) {
            await sendNotification(
                lot.farmers.user_id,
                'New Bid Placed',
                `A trader placed a bid of ₹${bidAmount} on your lot`,
                'bid'
            );
        }

        res.status(201).json({
            message: 'Bid placed successfully',
            bid
        });

    } catch (error) {
        console.error('Place bid error:', error);
        res.status(500).json({ error: error.message });
    }
});

// GET /trader/bid-history
router.get('/bid-history', async (req, res) => {
    try {
        const traderId = req.user.userId;
        const { page = 1, limit = 20 } = req.query;
        const offset = (page - 1) * limit;

        // Get trader profile
        const { data: trader, error: traderError } = await supabaseAdmin
            .from('traders')
            .select('id')
            .eq('user_id', traderId)
            .single();

        if (traderError) {
            throw new Error('Trader profile not found');
        }

        const { data: bids, error } = await supabaseAdmin
            .from('bids')
            .select(`
                *,
                auctions (
                    mandi_name,
                    start_time,
                    end_time,
                    status,
                    farmer_lots (
                        crop_name,
                        quantity,
                        unit,
                        farmers (
                            users (
                                name
                            )
                        )
                    )
                ),
                auction_results (
                    final_price,
                    winning_trader_id
                )
            `)
            .eq('trader_id', trader.id)
            .order('created_at', { ascending: false })
            .range(offset, offset + limit - 1);

        if (error) {
            throw new Error('Failed to fetch bid history');
        }

        res.json({
            bids,
            pagination: {
                page: parseInt(page),
                limit: parseInt(limit),
                hasMore: bids.length === parseInt(limit)
            }
        });

    } catch (error) {
        console.error('Get bid history error:', error);
        res.status(500).json({ error: error.message });
    }
});

// GET /trader/notifications
router.get('/notifications', async (req, res) => {
    try {
        const traderId = req.user.userId;
        const { page = 1, limit = 20 } = req.query;

        const offset = (page - 1) * limit;

        const { data: notifications, error } = await supabaseAdmin
            .from('notifications')
            .select('*')
            .eq('user_id', traderId)
            .order('created_at', { ascending: false })
            .range(offset, offset + limit - 1);

        if (error) {
            throw new Error('Failed to fetch notifications');
        }

        res.json({
            notifications,
            pagination: {
                page: parseInt(page),
                limit: parseInt(limit),
                hasMore: notifications.length === parseInt(limit)
            }
        });

    } catch (error) {
        console.error('Get notifications error:', error);
        res.status(500).json({ error: error.message });
    }
});

// PUT /trader/notifications/:id/read
router.put('/notifications/:id/read', async (req, res) => {
    try {
        const notificationId = req.params.id;
        const traderId = req.user.userId;

        const { error } = await supabaseAdmin
            .from('notifications')
            .update({ read: true })
            .eq('id', notificationId)
            .eq('user_id', traderId);

        if (error) {
            throw new Error('Failed to mark notification as read');
        }

        res.json({
            message: 'Notification marked as read'
        });

    } catch (error) {
        console.error('Mark notification as read error:', error);
        res.status(500).json({ error: error.message });
    }
});

module.exports = router;
