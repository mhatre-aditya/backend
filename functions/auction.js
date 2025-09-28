const express = require('express');
const { body, validationResult } = require('express-validator');
const { supabaseAdmin } = require('../lib/supabase');
const { authenticateToken, requireVerification } = require('./auth');
const { sendNotification } = require('../lib/auth');

const router = express.Router();

// Apply authentication middleware to all auction routes
router.use(authenticateToken);
router.use(requireVerification);

// GET /auction/active
router.get('/active', async (req, res) => {
    try {
        const { page = 1, limit = 20 } = req.query;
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
                        business_name,
                        users (
                            name
                        )
                    )
                )
            `)
            .eq('status', 'active')
            .order('start_time', { ascending: true })
            .range(offset, offset + limit - 1);

        if (error) {
            throw new Error('Failed to fetch active auctions');
        }

        // Add real-time data to each auction
        const auctionsWithRealtime = auctions.map(auction => {
            const currentTime = new Date();
            const startTime = new Date(auction.start_time);
            const endTime = new Date(auction.end_time);
            
            let timeRemaining = null;
            if (currentTime < startTime) {
                timeRemaining = Math.max(0, Math.floor((startTime - currentTime) / 1000));
            } else if (currentTime < endTime) {
                timeRemaining = Math.max(0, Math.floor((endTime - currentTime) / 1000));
            }

            const highestBid = auction.bids && auction.bids.length > 0 
                ? auction.bids.reduce((highest, bid) => 
                    bid.bid_amount > highest.bid_amount ? bid : highest
                  )
                : null;

            return {
                ...auction,
                timeRemaining,
                highestBid,
                bidCount: auction.bids ? auction.bids.length : 0,
                isActive: currentTime >= startTime && currentTime < endTime
            };
        });

        res.json({
            auctions: auctionsWithRealtime,
            pagination: {
                page: parseInt(page),
                limit: parseInt(limit),
                hasMore: auctions.length === parseInt(limit)
            }
        });

    } catch (error) {
        console.error('Get active auctions error:', error);
        res.status(500).json({ error: error.message });
    }
});

// GET /auction/:id/live
router.get('/:id/live', async (req, res) => {
    try {
        const auctionId = req.params.id;

        const { data: auction, error } = await supabaseAdmin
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
                        business_name,
                        users (
                            name
                        )
                    )
                )
            `)
            .eq('id', auctionId)
            .single();

        if (error) {
            throw new Error('Auction not found');
        }

        const currentTime = new Date();
        const startTime = new Date(auction.start_time);
        const endTime = new Date(auction.end_time);
        
        let timeRemaining = null;
        let auctionStatus = 'scheduled';
        
        if (currentTime < startTime) {
            timeRemaining = Math.max(0, Math.floor((startTime - currentTime) / 1000));
            auctionStatus = 'scheduled';
        } else if (currentTime < endTime) {
            timeRemaining = Math.max(0, Math.floor((endTime - currentTime) / 1000));
            auctionStatus = 'active';
        } else {
            auctionStatus = 'ended';
        }

        const highestBid = auction.bids && auction.bids.length > 0 
            ? auction.bids.reduce((highest, bid) => 
                bid.bid_amount > highest.bid_amount ? bid : highest
              )
            : null;

        const recentBids = auction.bids 
            ? auction.bids
                .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
                .slice(0, 10)
            : [];

        res.json({
            auction: {
                ...auction,
                timeRemaining,
                auctionStatus,
                highestBid,
                recentBids,
                bidCount: auction.bids ? auction.bids.length : 0
            }
        });

    } catch (error) {
        console.error('Get live auction error:', error);
        res.status(500).json({ error: error.message });
    }
});

// POST /auction/:id/bid
router.post('/:id/bid', [
    body('bidAmount').isNumeric().withMessage('Bid amount must be a number')
], async (req, res) => {
    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return res.status(400).json({ errors: errors.array() });
        }

        const auctionId = req.params.id;
        const { bidAmount } = req.body;
        const userId = req.user.userId;

        // Check if user is a trader
        if (req.userProfile.role !== 'trader') {
            return res.status(403).json({ error: 'Only traders can place bids' });
        }

        // Get trader profile
        const { data: trader, error: traderError } = await supabaseAdmin
            .from('traders')
            .select('id')
            .eq('user_id', userId)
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
            .select('bid_amount, trader_id')
            .eq('auction_id', auctionId)
            .order('bid_amount', { ascending: false })
            .limit(1);

        if (highestBidError && highestBidError.code !== 'PGRST116') {
            throw new Error('Failed to check current bids');
        }

        if (highestBid && highestBid.length > 0) {
            if (bidAmount <= highestBid[0].bid_amount) {
                return res.status(400).json({ 
                    error: `Bid amount must be higher than current highest bid of ₹${highestBid[0].bid_amount}` 
                });
            }
            
            // Prevent same trader from bidding consecutively
            if (highestBid[0].trader_id === trader.id) {
                return res.status(400).json({ 
                    error: 'You cannot bid consecutively. Wait for another trader to bid.' 
                });
            }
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
            .select(`
                *,
                traders (
                    business_name,
                    users (
                        name
                    )
                )
            `)
            .single();

        if (bidError) {
            throw new Error('Failed to place bid');
        }

        // Send real-time notification to all participants
        const { data: allBidders, error: biddersError } = await supabaseAdmin
            .from('bids')
            .select(`
                traders (
                    user_id
                )
            `)
            .eq('auction_id', auctionId);

        if (!biddersError && allBidders) {
            const uniqueBidders = [...new Set(allBidders.map(b => b.traders.user_id))];
            
            for (const bidderId of uniqueBidders) {
                if (bidderId !== userId) {
                    await sendNotification(
                        bidderId,
                        'New Bid Placed',
                        `A new bid of ₹${bidAmount} has been placed in the auction`,
                        'bid'
                    );
                }
            }
        }

        // Send notification to farmer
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
            bid: {
                id: bid.id,
                bidAmount: bid.bid_amount,
                trader: bid.traders.business_name,
                timestamp: bid.created_at
            }
        });

    } catch (error) {
        console.error('Place bid error:', error);
        res.status(500).json({ error: error.message });
    }
});

// GET /auction/:id/bids
router.get('/:id/bids', async (req, res) => {
    try {
        const auctionId = req.params.id;
        const { page = 1, limit = 50 } = req.query;
        const offset = (page - 1) * limit;

        const { data: bids, error } = await supabaseAdmin
            .from('bids')
            .select(`
                id,
                bid_amount,
                created_at,
                traders (
                    business_name,
                    users (
                        name
                    )
                )
            `)
            .eq('auction_id', auctionId)
            .order('created_at', { ascending: false })
            .range(offset, offset + limit - 1);

        if (error) {
            throw new Error('Failed to fetch bids');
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
        console.error('Get auction bids error:', error);
        res.status(500).json({ error: error.message });
    }
});

// GET /auction/:id/statistics
router.get('/:id/statistics', async (req, res) => {
    try {
        const auctionId = req.params.id;

        // Get auction details
        const { data: auction, error: auctionError } = await supabaseAdmin
            .from('auctions')
            .select('id, start_time, end_time, status')
            .eq('id', auctionId)
            .single();

        if (auctionError) {
            throw new Error('Auction not found');
        }

        // Get bid statistics
        const { data: bids, error: bidsError } = await supabaseAdmin
            .from('bids')
            .select('bid_amount, created_at, traders (business_name)')
            .eq('auction_id', auctionId)
            .order('bid_amount', { ascending: false });

        if (bidsError) {
            throw new Error('Failed to fetch bid statistics');
        }

        const statistics = {
            totalBids: bids.length,
            uniqueBidders: [...new Set(bids.map(bid => bid.traders.business_name))].length,
            highestBid: bids.length > 0 ? bids[0].bid_amount : 0,
            averageBid: bids.length > 0 ? 
                bids.reduce((sum, bid) => sum + bid.bid_amount, 0) / bids.length : 0,
            bidDistribution: {
                firstQuartile: bids.length > 0 ? bids[Math.floor(bids.length * 0.25)].bid_amount : 0,
                median: bids.length > 0 ? bids[Math.floor(bids.length * 0.5)].bid_amount : 0,
                thirdQuartile: bids.length > 0 ? bids[Math.floor(bids.length * 0.75)].bid_amount : 0
            },
            biddingActivity: bids.reduce((activity, bid) => {
                const hour = new Date(bid.created_at).getHours();
                activity[hour] = (activity[hour] || 0) + 1;
                return activity;
            }, {}),
            topBidders: bids.slice(0, 5).map(bid => ({
                trader: bid.traders.business_name,
                amount: bid.bid_amount,
                timestamp: bid.created_at
            }))
        };

        res.json({
            auction: {
                id: auction.id,
                status: auction.status,
                duration: Math.floor((new Date(auction.end_time) - new Date(auction.start_time)) / 1000 / 60) // minutes
            },
            statistics
        });

    } catch (error) {
        console.error('Get auction statistics error:', error);
        res.status(500).json({ error: error.message });
    }
});

// WebSocket-like endpoint for real-time updates (using polling)
// In production, implement actual WebSocket or Server-Sent Events
router.get('/:id/updates', async (req, res) => {
    try {
        const auctionId = req.params.id;
        const { lastUpdate } = req.query;

        // Get recent bids since last update
        let query = supabaseAdmin
            .from('bids')
            .select(`
                id,
                bid_amount,
                created_at,
                traders (
                    business_name,
                    users (
                        name
                    )
                )
            `)
            .eq('auction_id', auctionId)
            .order('created_at', { ascending: false })
            .limit(10);

        if (lastUpdate) {
            query = query.gt('created_at', lastUpdate);
        }

        const { data: newBids, error } = await query;

        if (error) {
            throw new Error('Failed to fetch updates');
        }

        // Get auction status
        const { data: auction, error: auctionError } = await supabaseAdmin
            .from('auctions')
            .select('status, end_time')
            .eq('id', auctionId)
            .single();

        if (auctionError) {
            throw new Error('Auction not found');
        }

        const currentTime = new Date();
        const endTime = new Date(auction.end_time);
        const timeRemaining = Math.max(0, Math.floor((endTime - currentTime) / 1000));

        res.json({
            newBids,
            auctionStatus: auction.status,
            timeRemaining,
            timestamp: new Date().toISOString()
        });

    } catch (error) {
        console.error('Get auction updates error:', error);
        res.status(500).json({ error: error.message });
    }
});

module.exports = router;
