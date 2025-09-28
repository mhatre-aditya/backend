# KISANsetu Backend

A comprehensive backend API for the KISANsetu agricultural platform built with Node.js, Express, and Supabase.

## 🚀 Features

- **Role-based Authentication**: Support for Farmers, Traders, Warehouses, and Admin
- **OTP Verification**: Mobile OTP verification system
- **Document Management**: Upload and manage Aadhaar, Trade License, Warehouse documents
- **Auction System**: Real-time bidding with live updates
- **AI Predictions**: Crop quality analysis, spoilage prediction, yield forecasting
- **Real-time Notifications**: In-app notifications for all users
- **File Storage**: Supabase Storage for images and documents
- **Row Level Security**: Database-level security with RLS policies

## 🛠️ Tech Stack

- **Backend**: Node.js + Express
- **Database**: Supabase (PostgreSQL)
- **Authentication**: JWT + Supabase Auth
- **Storage**: Supabase Storage
- **Real-time**: Supabase Realtime
- **Security**: Helmet, CORS, Rate Limiting

## 📋 Prerequisites

- Node.js (v16 or higher)
- npm or yarn
- Supabase account and project
- Twilio account (for OTP)

## 🔧 Setup Instructions

### 1. Clone and Install Dependencies

```bash
cd backend
npm install
```

### 2. Environment Configuration

Copy the example environment file and configure your variables:

```bash
cp env.example .env
```

Update `.env` with your actual values:

```env
# Supabase Configuration
SUPABASE_URL=your_supabase_project_url
SUPABASE_ANON_KEY=your_supabase_anon_key
SUPABASE_SERVICE_ROLE_KEY=your_supabase_service_role_key

# Server Configuration
PORT=3001
NODE_ENV=development

# Twilio Configuration (for OTP)
TWILIO_ACCOUNT_SID=your_twilio_account_sid
TWILIO_AUTH_TOKEN=your_twilio_auth_token
TWILIO_PHONE_NUMBER=your_twilio_phone_number

# JWT Configuration
JWT_SECRET=your_jwt_secret_key

# Admin Credentials
ADMIN_EMAIL=admin@kisansetu.com
ADMIN_PASSWORD=Admin@123

# File Upload Configuration
MAX_FILE_SIZE=10485760  # 10MB
ALLOWED_FILE_TYPES=image/jpeg,image/png,image/jpg,application/pdf
```

### 3. Database Setup

Run the SQL schema in your Supabase project:

```bash
# Copy the contents of supabase.sql and run in Supabase SQL Editor
# This will create all tables, indexes, RLS policies, and functions
```

### 4. Storage Buckets Setup

Create the following storage buckets in Supabase:

1. **crop-images**: For crop photos
2. **documents**: For Aadhaar, Trade License, Warehouse documents
3. **user-uploads**: For general user file uploads

Set appropriate RLS policies for each bucket.

### 5. Start the Server

```bash
# Development
npm run dev

# Production
npm start
```

## 📚 API Documentation

Once the server is running, visit:
- **API Docs**: `http://localhost:3001/api/docs`
- **Health Check**: `http://localhost:3001/health`

## 🔐 Authentication Flow

### User Registration
1. User registers with role (farmer/trader/warehouse)
2. Account is created with `is_verified: false`
3. Admin receives notification
4. Admin verifies user
5. User can now access platform

### Login Process
1. User provides email/mobile + password
2. System validates credentials
3. Returns JWT token if verified
4. Token used for subsequent API calls

### OTP Verification
1. User requests OTP via mobile
2. System generates and stores OTP
3. User submits OTP for verification
4. System validates and marks as verified

## 🏗️ Database Schema

### Core Tables
- **users**: User accounts with roles
- **farmers**: Farmer-specific data
- **traders**: Trader-specific data
- **warehouses**: Warehouse-specific data
- **farmer_lots**: Crop lots from farmers
- **warehouse_crops**: Crops stored in warehouses
- **auctions**: Auction sessions
- **bids**: Bidding data
- **auction_results**: Auction outcomes
- **notifications**: User notifications
- **otp_verifications**: OTP management

### Key Features
- Row Level Security (RLS) for data protection
- Automatic timestamps with triggers
- UUID primary keys
- Foreign key constraints
- Indexes for performance

## 🔄 API Endpoints

### Authentication (`/api/auth`)
- `POST /register` - User registration
- `POST /login` - User login
- `POST /admin-login` - Admin login
- `POST /send-otp` - Send OTP
- `POST /verify-otp` - Verify OTP
- `GET /status` - Auth status
- `POST /logout` - Logout

### Farmer (`/api/farmer`)
- `GET /dashboard` - Farmer dashboard
- `GET /lots/:id` - Lot details
- `POST /lots` - Create lot
- `PUT /lots/:id` - Update lot
- `DELETE /lots/:id` - Delete lot
- `POST /sell-direct` - Direct sale request

### Trader (`/api/trader`)
- `GET /dashboard` - Trader dashboard
- `GET /auctions` - Available auctions
- `POST /auctions/:id/bid` - Place bid
- `GET /bid-history` - Bid history

### Warehouse (`/api/warehouse`)
- `GET /dashboard` - Warehouse dashboard
- `POST /register-crop` - Register crop
- `GET /crops` - Warehouse crops
- `GET /reports` - Storage reports

### Admin (`/api/admin`)
- `GET /dashboard` - Admin dashboard
- `GET /users` - All users
- `POST /users/verify/:id` - Verify user
- `POST /auctions/create` - Create auction
- `POST /auctions/close/:id` - Close auction

### AI (`/api/ai`)
- `POST /crop-quality` - Analyze crop quality
- `POST /spoilage` - Predict spoilage
- `POST /crop-health` - Analyze crop health
- `POST /market-price-prediction` - Price prediction
- `POST /yield-prediction` - Yield prediction

### Auction (`/api/auction`)
- `GET /active` - Active auctions
- `GET /:id/live` - Live auction
- `POST /:id/bid` - Place bid
- `GET /:id/updates` - Real-time updates

## 🔒 Security Features

- **JWT Authentication**: Secure token-based auth
- **Rate Limiting**: Prevent abuse
- **CORS Protection**: Cross-origin security
- **Helmet**: Security headers
- **Input Validation**: Request validation
- **RLS Policies**: Database-level security
- **File Upload Security**: Type and size validation

## 🚀 Deployment

### Environment Variables for Production
```env
NODE_ENV=production
PORT=3001
SUPABASE_URL=your_production_supabase_url
SUPABASE_ANON_KEY=your_production_anon_key
SUPABASE_SERVICE_ROLE_KEY=your_production_service_key
JWT_SECRET=your_production_jwt_secret
TWILIO_ACCOUNT_SID=your_twilio_sid
TWILIO_AUTH_TOKEN=your_twilio_token
TWILIO_PHONE_NUMBER=your_twilio_number
```

### Docker Deployment
```dockerfile
FROM node:16-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --only=production
COPY . .
EXPOSE 3001
CMD ["npm", "start"]
```

## 🧪 Testing

```bash
# Run tests (when implemented)
npm test

# Test specific endpoints
curl http://localhost:3001/health
curl http://localhost:3001/api/docs
```

## 📊 Monitoring

- Health check endpoint: `/health`
- Request logging
- Error tracking
- Performance monitoring

## 🤝 Contributing

1. Fork the repository
2. Create feature branch
3. Commit changes
4. Push to branch
5. Create Pull Request

## 📄 License

MIT License - see LICENSE file for details

## 🆘 Support

For support and questions:
- Create an issue in the repository
- Contact the development team
- Check the API documentation

## 🔄 Updates

- **v1.0.0**: Initial release with core features
- **v1.1.0**: Added AI predictions
- **v1.2.0**: Enhanced auction system
- **v1.3.0**: Real-time notifications

---

**Built with ❤️ for Indian Farmers**
