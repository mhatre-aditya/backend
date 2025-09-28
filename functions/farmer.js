const express = require('express');
const { body, validationResult } = require('express-validator');
const { supabaseAdmin } = require('../lib/supabase');
const { authenticateToken, requireVerification } = require('./auth');
const { sendNotification } = require('../lib/auth');

const router = express.Router();

// Apply authentication middleware to all farmer routes
router.use(authenticateToken);
router.use(requireVerification);

// Middleware to ensure user is a farmer
const requireFarmer = async (req, res, next) => {
    if (req.userProfile.role !== 'farmer') {
        return res.status(403).json({ error: 'Access denied. Farmer role required.' });
    }
    next();
};

router.use(requireFarmer);

// GET /farmer/dashboard
router.get('/dashboard', async (req, res) => {
    try {
        const farmerId = req.user.userId;

        // Get farmer profile
        const { data: farmer, error: farmerError } = await supabaseAdmin
            .from('farmers')
            .select('*')
            .eq('user_id', farmerId)
            .single();

        if (farmerError) {
            throw new Error('Farmer profile not found');
        }

        // Get farmer's lots
        const { data: lots, error: lotsError } = await supabaseAdmin
            .from('farmer_lots')
            .select(`
                *,
                warehouses (
                    warehouse_name,
                    location
                )
            `)
            .eq('farmer_id', farmer.id)
            .order('created_at', { ascending: false });

        if (lotsError) {
            throw new Error('Failed to fetch lots');
        }

        // Get notifications
        const { data: notifications, error: notificationsError } = await supabaseAdmin
            .from('notifications')
            .select('*')
            .eq('user_id', farmerId)
            .order('created_at', { ascending: false })
            .limit(10);

        if (notificationsError) {
            throw new Error('Failed to fetch notifications');
        }

        // Get auction data for farmer's lots
        const lotIds = lots.map(lot => lot.id);
        const { data: auctions, error: auctionsError } = await supabaseAdmin
            .from('auctions')
            .select(`
                *,
                auction_results (
                    final_price,
                    winning_trader_id
                )
            `)
            .in('lot_id', lotIds);

        if (auctionsError) {
            throw new Error('Failed to fetch auction data');
        }

        // Calculate dashboard statistics
        const stats = {
            totalLots: lots.length,
            pendingLots: lots.filter(lot => lot.status === 'pending').length,
            approvedLots: lots.filter(lot => lot.status === 'approved').length,
            soldLots: lots.filter(lot => lot.status === 'sold').length,
            totalRevenue: lots
                .filter(lot => lot.status === 'sold')
                .reduce((sum, lot) => sum + (lot.base_price || 0), 0),
            activeAuctions: auctions.filter(auction => auction.status === 'active').length
        };

        res.json({
            farmer,
            lots,
            notifications,
            auctions,
            stats
        });

    } catch (error) {
        console.error('Farmer dashboard error:', error);
        res.status(500).json({ error: error.message });
    }
});

// GET /farmer/lots/:id
router.get('/lots/:id', async (req, res) => {
    try {
        const lotId = req.params.id;
        const farmerId = req.user.userId;

        // Get farmer profile
        const { data: farmer, error: farmerError } = await supabaseAdmin
            .from('farmers')
            .select('id')
            .eq('user_id', farmerId)
            .single();

        if (farmerError) {
            throw new Error('Farmer profile not found');
        }

        // Get lot details
        const { data: lot, error: lotError } = await supabaseAdmin
            .from('farmer_lots')
            .select(`
                *,
                warehouses (
                    warehouse_name,
                    location,
                    capacity
                )
            `)
            .eq('id', lotId)
            .eq('farmer_id', farmer.id)
            .single();

        if (lotError) {
            throw new Error('Lot not found');
        }

        // Get auction data if lot is in auction
        let auctionData = null;
        if (lot.status === 'in_auction') {
            const { data: auction, error: auctionError } = await supabaseAdmin
                .from('auctions')
                .select(`
                    *,
                    bids (
                        id,
                        bid_amount,
                        created_at,
                        traders (
                            business_name
                        )
                    )
                `)
                .eq('lot_id', lotId)
                .single();

            if (!auctionError) {
                auctionData = auction;
            }
        }

        res.json({
            lot,
            auction: auctionData
        });

    } catch (error) {
        console.error('Get lot details error:', error);
        res.status(500).json({ error: error.message });
    }
});

// POST /farmer/lots
router.post('/lots', [
    body('cropName').trim().notEmpty().withMessage('Crop name is required'),
    body('quantity').isNumeric().withMessage('Quantity must be a number'),
    body('unit').optional().isIn(['kg', 'quintal', 'ton']).withMessage('Invalid unit'),
    body('basePrice').optional().isNumeric().withMessage('Base price must be a number'),
    body('warehouseId').optional().isUUID().withMessage('Invalid warehouse ID')
], async (req, res) => {
    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return res.status(400).json({ errors: errors.array() });
        }

        const farmerId = req.user.userId;
        const { cropName, quantity, unit = 'kg', basePrice, warehouseId } = req.body;

        // Get farmer profile
        const { data: farmer, error: farmerError } = await supabaseAdmin
            .from('farmers')
            .select('id')
            .eq('user_id', farmerId)
            .single();

        if (farmerError) {
            throw new Error('Farmer profile not found');
        }

        // Generate lot number
        const { data: lotNumber, error: lotNumberError } = await supabaseAdmin
            .rpc('generate_lot_number');

        if (lotNumberError) {
            throw new Error('Failed to generate lot number');
        }

        // Create lot
        const { data: lot, error: lotError } = await supabaseAdmin
            .from('farmer_lots')
            .insert({
                farmer_id: farmer.id,
                crop_name: cropName,
                quantity: quantity,
                unit: unit,
                warehouse_id: warehouseId,
                lot_no: lotNumber,
                base_price: basePrice,
                status: 'pending'
            })
            .select()
            .single();

        if (lotError) {
            throw new Error('Failed to create lot');
        }

        // Send notification to admin
        await sendNotification(
            null, // Will be handled by admin notification system
            'New Lot Created',
            `Farmer ${req.userProfile.name} created a new lot: ${cropName} (${quantity} ${unit})`,
            'info'
        );

        res.status(201).json({
            message: 'Lot created successfully',
            lot
        });

    } catch (error) {
        console.error('Create lot error:', error);
        res.status(500).json({ error: error.message });
    }
});

// PUT /farmer/lots/:id
router.put('/lots/:id', [
    body('cropName').optional().trim().notEmpty().withMessage('Crop name cannot be empty'),
    body('quantity').optional().isNumeric().withMessage('Quantity must be a number'),
    body('unit').optional().isIn(['kg', 'quintal', 'ton']).withMessage('Invalid unit'),
    body('basePrice').optional().isNumeric().withMessage('Base price must be a number'),
    body('warehouseId').optional().isUUID().withMessage('Invalid warehouse ID')
], async (req, res) => {
    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return res.status(400).json({ errors: errors.array() });
        }

        const lotId = req.params.id;
        const farmerId = req.user.userId;
        const updates = req.body;

        // Get farmer profile
        const { data: farmer, error: farmerError } = await supabaseAdmin
            .from('farmers')
            .select('id')
            .eq('user_id', farmerId)
            .single();

        if (farmerError) {
            throw new Error('Farmer profile not found');
        }

        // Check if lot belongs to farmer
        const { data: existingLot, error: existingLotError } = await supabaseAdmin
            .from('farmer_lots')
            .select('id, status')
            .eq('id', lotId)
            .eq('farmer_id', farmer.id)
            .single();

        if (existingLotError) {
            throw new Error('Lot not found or access denied');
        }

        // Only allow updates if lot is pending
        if (existingLot.status !== 'pending') {
            return res.status(400).json({ 
                error: 'Cannot update lot. Status must be pending.' 
            });
        }

        // Update lot
        const { data: updatedLot, error: updateError } = await supabaseAdmin
            .from('farmer_lots')
            .update(updates)
            .eq('id', lotId)
            .eq('farmer_id', farmer.id)
            .select()
            .single();

        if (updateError) {
            throw new Error('Failed to update lot');
        }

        res.json({
            message: 'Lot updated successfully',
            lot: updatedLot
        });

    } catch (error) {
        console.error('Update lot error:', error);
        res.status(500).json({ error: error.message });
    }
});

// DELETE /farmer/lots/:id
router.delete('/lots/:id', async (req, res) => {
    try {
        const lotId = req.params.id;
        const farmerId = req.user.userId;

        // Get farmer profile
        const { data: farmer, error: farmerError } = await supabaseAdmin
            .from('farmers')
            .select('id')
            .eq('user_id', farmerId)
            .single();

        if (farmerError) {
            throw new Error('Farmer profile not found');
        }

        // Check if lot belongs to farmer and can be deleted
        const { data: existingLot, error: existingLotError } = await supabaseAdmin
            .from('farmer_lots')
            .select('id, status')
            .eq('id', lotId)
            .eq('farmer_id', farmer.id)
            .single();

        if (existingLotError) {
            throw new Error('Lot not found or access denied');
        }

        // Only allow deletion if lot is pending
        if (existingLot.status !== 'pending') {
            return res.status(400).json({ 
                error: 'Cannot delete lot. Status must be pending.' 
            });
        }

        // Delete lot
        const { error: deleteError } = await supabaseAdmin
            .from('farmer_lots')
            .delete()
            .eq('id', lotId)
            .eq('farmer_id', farmer.id);

        if (deleteError) {
            throw new Error('Failed to delete lot');
        }

        res.json({
            message: 'Lot deleted successfully'
        });

    } catch (error) {
        console.error('Delete lot error:', error);
        res.status(500).json({ error: error.message });
    }
});

// POST /farmer/sell-direct
router.post('/sell-direct', [
    body('lotId').isUUID().withMessage('Valid lot ID required'),
    body('traderId').isUUID().withMessage('Valid trader ID required'),
    body('price').isNumeric().withMessage('Price must be a number'),
    body('message').optional().trim()
], async (req, res) => {
    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return res.status(400).json({ errors: errors.array() });
        }

        const farmerId = req.user.userId;
        const { lotId, traderId, price, message } = req.body;

        // Get farmer profile
        const { data: farmer, error: farmerError } = await supabaseAdmin
            .from('farmers')
            .select('id')
            .eq('user_id', farmerId)
            .single();

        if (farmerError) {
            throw new Error('Farmer profile not found');
        }

        // Check if lot belongs to farmer
        const { data: lot, error: lotError } = await supabaseAdmin
            .from('farmer_lots')
            .select('id, status, crop_name, quantity')
            .eq('id', lotId)
            .eq('farmer_id', farmer.id)
            .single();

        if (lotError) {
            throw new Error('Lot not found or access denied');
        }

        // Check if lot can be sold directly
        if (lot.status !== 'approved') {
            return res.status(400).json({ 
                error: 'Lot must be approved before direct sale' 
            });
        }

        // Update lot status to sold
        const { error: updateError } = await supabaseAdmin
            .from('farmer_lots')
            .update({ 
                status: 'sold',
                base_price: price
            })
            .eq('id', lotId);

        if (updateError) {
            throw new Error('Failed to update lot status');
        }

        // Send notification to trader
        await sendNotification(
            traderId,
            'Direct Sale Offer',
            `Farmer ${req.userProfile.name} is offering ${lot.crop_name} (${lot.quantity} kg) for ₹${price}. ${message || ''}`,
            'offer'
        );

        res.json({
            message: 'Direct sale offer sent successfully'
        });

    } catch (error) {
        console.error('Direct sale error:', error);
        res.status(500).json({ error: error.message });
    }
});

// GET /farmer/notifications
router.get('/notifications', async (req, res) => {
    try {
        const farmerId = req.user.userId;
        const { page = 1, limit = 20 } = req.query;

        const offset = (page - 1) * limit;

        const { data: notifications, error } = await supabaseAdmin
            .from('notifications')
            .select('*')
            .eq('user_id', farmerId)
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

// PUT /farmer/notifications/:id/read
router.put('/notifications/:id/read', async (req, res) => {
    try {
        const notificationId = req.params.id;
        const farmerId = req.user.userId;

        const { error } = await supabaseAdmin
            .from('notifications')
            .update({ read: true })
            .eq('id', notificationId)
            .eq('user_id', farmerId);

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
