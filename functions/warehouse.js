const express = require('express');
const { body, validationResult } = require('express-validator');
const { supabaseAdmin } = require('../lib/supabase');
const { authenticateToken, requireVerification } = require('./auth');
const { sendNotification } = require('../lib/auth');

const router = express.Router();

// Apply authentication middleware to all warehouse routes
router.use(authenticateToken);
router.use(requireVerification);

// Middleware to ensure user is a warehouse
const requireWarehouse = async (req, res, next) => {
    if (req.userProfile.role !== 'warehouse') {
        return res.status(403).json({ error: 'Access denied. Warehouse role required.' });
    }
    next();
};

router.use(requireWarehouse);

// GET /warehouse/dashboard
router.get('/dashboard', async (req, res) => {
    try {
        const warehouseId = req.user.userId;

        // Get warehouse profile
        const { data: warehouse, error: warehouseError } = await supabaseAdmin
            .from('warehouses')
            .select('*')
            .eq('user_id', warehouseId)
            .single();

        if (warehouseError) {
            throw new Error('Warehouse profile not found');
        }

        // Get crops stored in this warehouse
        const { data: crops, error: cropsError } = await supabaseAdmin
            .from('warehouse_crops')
            .select(`
                *,
                farmers (
                    users (
                        name,
                        mobile
                    )
                ),
                farmer_lots (
                    crop_name,
                    quantity,
                    unit,
                    status,
                    ai_quality_rating,
                    spoilage_days
                )
            `)
            .eq('warehouse_id', warehouse.id)
            .order('created_at', { ascending: false });

        if (cropsError) {
            throw new Error('Failed to fetch crops');
        }

        // Get lots assigned to this warehouse
        const { data: assignedLots, error: lotsError } = await supabaseAdmin
            .from('farmer_lots')
            .select(`
                *,
                farmers (
                    users (
                        name,
                        mobile
                    )
                )
            `)
            .eq('warehouse_id', warehouse.id)
            .order('created_at', { ascending: false });

        if (lotsError) {
            throw new Error('Failed to fetch assigned lots');
        }

        // Get notifications
        const { data: notifications, error: notificationsError } = await supabaseAdmin
            .from('notifications')
            .select('*')
            .eq('user_id', warehouseId)
            .order('created_at', { ascending: false })
            .limit(10);

        if (notificationsError) {
            throw new Error('Failed to fetch notifications');
        }

        // Calculate dashboard statistics
        const stats = {
            totalCrops: crops.length,
            totalLots: assignedLots.length,
            pendingLots: assignedLots.filter(lot => lot.status === 'pending').length,
            approvedLots: assignedLots.filter(lot => lot.status === 'approved').length,
            totalCapacity: warehouse.capacity,
            usedCapacity: crops.reduce((sum, crop) => sum + crop.quantity, 0),
            capacityUtilization: warehouse.capacity > 0 ? 
                (crops.reduce((sum, crop) => sum + crop.quantity, 0) / warehouse.capacity * 100).toFixed(2) : 0
        };

        res.json({
            warehouse,
            crops,
            assignedLots,
            notifications,
            stats
        });

    } catch (error) {
        console.error('Warehouse dashboard error:', error);
        res.status(500).json({ error: error.message });
    }
});

// POST /warehouse/register-crop
router.post('/register-crop', [
    body('farmerId').isUUID().withMessage('Valid farmer ID required'),
    body('lotId').isUUID().withMessage('Valid lot ID required'),
    body('cropName').trim().notEmpty().withMessage('Crop name is required'),
    body('quantity').isNumeric().withMessage('Quantity must be a number'),
    body('unit').optional().isIn(['kg', 'quintal', 'ton']).withMessage('Invalid unit'),
    body('cropImg').optional().isURL().withMessage('Crop image must be a valid URL'),
    body('aiQuality').optional().isInt({ min: 1, max: 10 }).withMessage('AI quality must be between 1-10'),
    body('spoilagePrediction').optional().isInt({ min: 1 }).withMessage('Spoilage prediction must be a positive number')
], async (req, res) => {
    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return res.status(400).json({ errors: errors.array() });
        }

        const warehouseId = req.user.userId;
        const { farmerId, lotId, cropName, quantity, unit = 'kg', cropImg, aiQuality, spoilagePrediction } = req.body;

        // Get warehouse profile
        const { data: warehouse, error: warehouseError } = await supabaseAdmin
            .from('warehouses')
            .select('id, capacity')
            .eq('user_id', warehouseId)
            .single();

        if (warehouseError) {
            throw new Error('Warehouse profile not found');
        }

        // Check if lot exists and is assigned to this warehouse
        const { data: lot, error: lotError } = await supabaseAdmin
            .from('farmer_lots')
            .select('id, lot_no, farmer_id, warehouse_id, status')
            .eq('id', lotId)
            .eq('warehouse_id', warehouse.id)
            .single();

        if (lotError) {
            throw new Error('Lot not found or not assigned to this warehouse');
        }

        // Check warehouse capacity
        const { data: existingCrops, error: existingCropsError } = await supabaseAdmin
            .from('warehouse_crops')
            .select('quantity')
            .eq('warehouse_id', warehouse.id);

        if (existingCropsError) {
            throw new Error('Failed to check warehouse capacity');
        }

        const usedCapacity = existingCrops.reduce((sum, crop) => sum + crop.quantity, 0);
        if (usedCapacity + quantity > warehouse.capacity) {
            return res.status(400).json({ 
                error: `Insufficient warehouse capacity. Available: ${warehouse.capacity - usedCapacity} ${unit}` 
            });
        }

        // Register crop in warehouse
        const { data: crop, error: cropError } = await supabaseAdmin
            .from('warehouse_crops')
            .insert({
                warehouse_id: warehouse.id,
                farmer_id: farmerId,
                lot_id: lotId,
                crop_name: cropName,
                crop_img: cropImg,
                lot_no: lot.lot_no,
                ai_quality: aiQuality,
                spoilage_prediction: spoilagePrediction,
                quantity: quantity,
                unit: unit
            })
            .select()
            .single();

        if (cropError) {
            throw new Error('Failed to register crop');
        }

        // Update lot status to approved
        const { error: updateLotError } = await supabaseAdmin
            .from('farmer_lots')
            .update({ 
                status: 'approved',
                ai_quality_rating: aiQuality,
                spoilage_days: spoilagePrediction
            })
            .eq('id', lotId);

        if (updateLotError) {
            console.error('Failed to update lot status:', updateLotError);
        }

        // Send notification to farmer
        await sendNotification(
            farmerId,
            'Crop Registered',
            `Your crop ${cropName} (${quantity} ${unit}) has been registered in the warehouse`,
            'success'
        );

        res.status(201).json({
            message: 'Crop registered successfully',
            crop
        });

    } catch (error) {
        console.error('Register crop error:', error);
        res.status(500).json({ error: error.message });
    }
});

// GET /warehouse/crops
router.get('/crops', async (req, res) => {
    try {
        const warehouseId = req.user.userId;
        const { page = 1, limit = 20, status } = req.query;
        const offset = (page - 1) * limit;

        // Get warehouse profile
        const { data: warehouse, error: warehouseError } = await supabaseAdmin
            .from('warehouses')
            .select('id')
            .eq('user_id', warehouseId)
            .single();

        if (warehouseError) {
            throw new Error('Warehouse profile not found');
        }

        let query = supabaseAdmin
            .from('warehouse_crops')
            .select(`
                *,
                farmers (
                    users (
                        name,
                        mobile
                    )
                ),
                farmer_lots (
                    crop_name,
                    quantity,
                    unit,
                    status,
                    base_price
                )
            `)
            .eq('warehouse_id', warehouse.id)
            .order('created_at', { ascending: false })
            .range(offset, offset + limit - 1);

        const { data: crops, error } = await query;

        if (error) {
            throw new Error('Failed to fetch crops');
        }

        res.json({
            crops,
            pagination: {
                page: parseInt(page),
                limit: parseInt(limit),
                hasMore: crops.length === parseInt(limit)
            }
        });

    } catch (error) {
        console.error('Get crops error:', error);
        res.status(500).json({ error: error.message });
    }
});

// GET /warehouse/crops/:id
router.get('/crops/:id', async (req, res) => {
    try {
        const cropId = req.params.id;
        const warehouseId = req.user.userId;

        // Get warehouse profile
        const { data: warehouse, error: warehouseError } = await supabaseAdmin
            .from('warehouses')
            .select('id')
            .eq('user_id', warehouseId)
            .single();

        if (warehouseError) {
            throw new Error('Warehouse profile not found');
        }

        const { data: crop, error } = await supabaseAdmin
            .from('warehouse_crops')
            .select(`
                *,
                farmers (
                    users (
                        name,
                        mobile,
                        email
                    )
                ),
                farmer_lots (
                    crop_name,
                    quantity,
                    unit,
                    status,
                    base_price,
                    created_at
                )
            `)
            .eq('id', cropId)
            .eq('warehouse_id', warehouse.id)
            .single();

        if (error) {
            throw new Error('Crop not found');
        }

        res.json({ crop });

    } catch (error) {
        console.error('Get crop details error:', error);
        res.status(500).json({ error: error.message });
    }
});

// PUT /warehouse/crops/:id
router.put('/crops/:id', [
    body('quantity').optional().isNumeric().withMessage('Quantity must be a number'),
    body('aiQuality').optional().isInt({ min: 1, max: 10 }).withMessage('AI quality must be between 1-10'),
    body('spoilagePrediction').optional().isInt({ min: 1 }).withMessage('Spoilage prediction must be a positive number')
], async (req, res) => {
    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return res.status(400).json({ errors: errors.array() });
        }

        const cropId = req.params.id;
        const warehouseId = req.user.userId;
        const updates = req.body;

        // Get warehouse profile
        const { data: warehouse, error: warehouseError } = await supabaseAdmin
            .from('warehouses')
            .select('id')
            .eq('user_id', warehouseId)
            .single();

        if (warehouseError) {
            throw new Error('Warehouse profile not found');
        }

        // Update crop
        const { data: updatedCrop, error: updateError } = await supabaseAdmin
            .from('warehouse_crops')
            .update(updates)
            .eq('id', cropId)
            .eq('warehouse_id', warehouse.id)
            .select()
            .single();

        if (updateError) {
            throw new Error('Failed to update crop');
        }

        res.json({
            message: 'Crop updated successfully',
            crop: updatedCrop
        });

    } catch (error) {
        console.error('Update crop error:', error);
        res.status(500).json({ error: error.message });
    }
});

// DELETE /warehouse/crops/:id
router.delete('/crops/:id', async (req, res) => {
    try {
        const cropId = req.params.id;
        const warehouseId = req.user.userId;

        // Get warehouse profile
        const { data: warehouse, error: warehouseError } = await supabaseAdmin
            .from('warehouses')
            .select('id')
            .eq('user_id', warehouseId)
            .single();

        if (warehouseError) {
            throw new Error('Warehouse profile not found');
        }

        // Delete crop
        const { error: deleteError } = await supabaseAdmin
            .from('warehouse_crops')
            .delete()
            .eq('id', cropId)
            .eq('warehouse_id', warehouse.id);

        if (deleteError) {
            throw new Error('Failed to delete crop');
        }

        res.json({
            message: 'Crop deleted successfully'
        });

    } catch (error) {
        console.error('Delete crop error:', error);
        res.status(500).json({ error: error.message });
    }
});

// GET /warehouse/reports
router.get('/reports', async (req, res) => {
    try {
        const warehouseId = req.user.userId;
        const { startDate, endDate } = req.query;

        // Get warehouse profile
        const { data: warehouse, error: warehouseError } = await supabaseAdmin
            .from('warehouses')
            .select('id, warehouse_name, capacity')
            .eq('user_id', warehouseId)
            .single();

        if (warehouseError) {
            throw new Error('Warehouse profile not found');
        }

        // Build date filter
        let dateFilter = {};
        if (startDate && endDate) {
            dateFilter = {
                gte: startDate,
                lte: endDate
            };
        }

        // Get storage report
        const { data: crops, error: cropsError } = await supabaseAdmin
            .from('warehouse_crops')
            .select(`
                *,
                farmers (
                    users (
                        name,
                        mobile
                    )
                ),
                farmer_lots (
                    crop_name,
                    status
                )
            `)
            .eq('warehouse_id', warehouse.id)
            .gte('created_at', startDate || '1900-01-01')
            .lte('created_at', endDate || '2100-12-31');

        if (cropsError) {
            throw new Error('Failed to fetch storage report');
        }

        // Get farmer mappings
        const farmerMappings = {};
        crops.forEach(crop => {
            const farmerId = crop.farmer_id;
            if (!farmerMappings[farmerId]) {
                farmerMappings[farmerId] = {
                    farmer: crop.farmers.users,
                    crops: [],
                    totalQuantity: 0
                };
            }
            farmerMappings[farmerId].crops.push(crop);
            farmerMappings[farmerId].totalQuantity += crop.quantity;
        });

        // Calculate storage statistics
        const storageStats = {
            totalCapacity: warehouse.capacity,
            usedCapacity: crops.reduce((sum, crop) => sum + crop.quantity, 0),
            availableCapacity: warehouse.capacity - crops.reduce((sum, crop) => sum + crop.quantity, 0),
            totalCrops: crops.length,
            uniqueFarmers: Object.keys(farmerMappings).length,
            capacityUtilization: warehouse.capacity > 0 ? 
                (crops.reduce((sum, crop) => sum + crop.quantity, 0) / warehouse.capacity * 100).toFixed(2) : 0
        };

        res.json({
            warehouse,
            storageStats,
            farmerMappings: Object.values(farmerMappings),
            crops
        });

    } catch (error) {
        console.error('Get reports error:', error);
        res.status(500).json({ error: error.message });
    }
});

// GET /warehouse/notifications
router.get('/notifications', async (req, res) => {
    try {
        const warehouseId = req.user.userId;
        const { page = 1, limit = 20 } = req.query;

        const offset = (page - 1) * limit;

        const { data: notifications, error } = await supabaseAdmin
            .from('notifications')
            .select('*')
            .eq('user_id', warehouseId)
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

// PUT /warehouse/notifications/:id/read
router.put('/notifications/:id/read', async (req, res) => {
    try {
        const notificationId = req.params.id;
        const warehouseId = req.user.userId;

        const { error } = await supabaseAdmin
            .from('notifications')
            .update({ read: true })
            .eq('id', notificationId)
            .eq('user_id', warehouseId);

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
