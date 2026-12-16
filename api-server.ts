import * as dotenv from 'dotenv';
dotenv.config();
import { v2 as cloudinary } from 'cloudinary';
import express from 'express';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import nodemailer from 'nodemailer';

interface CustomerDetails {
  fullName?: string;
  phone?: string;
  email?: string;
  address?: string;
}

interface SpreadFile {
  name: string;
  pageNumber?: number;
  dataUrl: string;
}

interface OrderPayload {
  customerDetails?: CustomerDetails;
  groomName?: string;
  brideName?: string;
  connector?: string;
  weddingDate?: string;
  albumSize?: string;
  size?: string;
  pageCount?: number | string;
  materialId?: string;
  materialName?: string;
  customerName?: string;
  customerPhone?: string;
  customerEmail?: string;
  customerAddress?: string;
  notes?: string;
  designImageData?: string | null;
  spreads?: SpreadFile[];
  projectData?: any;
}

// Ensure uploads folder exists
const UPLOADS_DIR = path.join(process.cwd(), 'uploads');
try {
  if (!process.env.VERCEL && !fs.existsSync(UPLOADS_DIR)) {
    fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  }
} catch (e) {
  console.warn('Could not create uploads directory (expected on Vercel):', e);
}

// SMTP Configuration from Photobook Vietnam
const SMTP_CONFIG = {
  host: process.env.SMTP_HOST || 'smtp.gmail.com',
  port: parseInt(process.env.SMTP_PORT || '465', 10),
  secure: true,
  user: process.env.SMTP_USER || 'photobookvietnam.net@gmail.com',
  pass: process.env.SMTP_PASS || 'pmgy mera pmts gfgp',
};

// Target Notification Emails (always includes photobookgiare@gmail.com alongside any ADMIN_EMAIL env setting)
const DEFAULT_NOTIFICATION_EMAIL = 'photobookgiare@gmail.com';
const TARGET_EMAILS = Array.from(
  new Map(
    [
      ...(process.env.ADMIN_EMAIL || '')
        .split(',')
        .map((email) => email.trim())
        .filter(Boolean),
      DEFAULT_NOTIFICATION_EMAIL,
    ].map((email) => [email.toLowerCase(), email])
  ).values()
);

// Generate Order Email HTML Template with Direct Print Download Links & Details
function generateOrderEmailHtml(
  order: OrderPayload,
  savedSpreads: Array<{ name: string; pageNumber?: number; downloadUrl: string }>,
  serverFolderPath: string
): { subject: string; html: string; text: string } {
  const customerName = order.customerDetails?.fullName || order.customerName || 'Khách hàng';
  const phone = order.customerDetails?.phone || order.customerPhone || 'Chưa cung cấp';
  const email = order.customerDetails?.email || order.customerEmail || 'Không có';
  const address = order.customerDetails?.address || order.customerAddress || 'Tư vấn giao hàng tận nơi';

  const albumTitle = [order.groomName, order.brideName].filter((s) => typeof s === 'string' && s.trim()).join(' & ') || 'Album Ảnh';
  const eventDate = order.weddingDate || 'Chưa rõ';
  const size = order.albumSize || order.size || '50 x 35 cm';
  const pageCount = order.pageCount || savedSpreads.length || 1;
  const material = order.materialName || 'Album Ruột Dày Siêu Sắc Nét';
  const notes = order.notes || 'Không có';

  const now = new Date();
  const timeString = now.toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });

  const subject = `New Photobook Order Received: ${customerName} (${albumTitle}) - SĐT: ${phone}`;

  const spreadsHtml = savedSpreads.map((spread, idx) => `
    <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; padding: 12px; margin-bottom: 12px; display: flex; align-items: center; justify-content: space-between;">
      <div>
        <strong style="color: #0369a1; font-size: 14px;">📄 Trang ${spread.pageNumber || idx + 1}: ${spread.name}</strong>
        <div style="font-size: 12px; color: #64748b; margin-top: 2px;">Chuẩn in 300 DPI độ nét cao</div>
      </div>
      <a href="${spread.downloadUrl}" style="background: #0284c7; color: #ffffff; text-decoration: none; padding: 8px 16px; border-radius: 8px; font-size: 12px; font-weight: 600;" target="_blank">
        📥 Tải Trang ${spread.pageNumber || idx + 1}
      </a>
    </div>
  `).join('');

  const html = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; line-height: 1.6; color: #1c1917; background-color: #f5f5f4; margin: 0; padding: 20px; }
    .card { max-width: 680px; margin: 0 auto; background: #ffffff; border-radius: 16px; overflow: hidden; border: 1px solid #e7e5e4; box-shadow: 0 4px 14px rgba(0,0,0,0.06); }
    .header { background: linear-gradient(135deg, #0284c7, #0ea5e9); padding: 24px 28px; color: #ffffff; }
    .header h1 { margin: 0 0 6px 0; font-size: 20px; font-weight: 700; }
    .header p { margin: 0; font-size: 13px; color: #e0f2fe; }
    .body { padding: 24px 28px; }
    .section-title { font-size: 13px; font-weight: 700; color: #0369a1; text-transform: uppercase; letter-spacing: 0.5px; margin: 20px 0 10px 0; border-bottom: 2px solid #e0f2fe; padding-bottom: 4px; }
    .section-title:first-child { margin-top: 0; }
    .table { width: 100%; border-collapse: collapse; margin-bottom: 8px; font-size: 14px; }
    .table td { padding: 8px 0; border-bottom: 1px solid #f5f5f4; vertical-align: top; }
    .table td.label { width: 160px; color: #78716c; font-weight: 500; }
    .table td.value { color: #1c1917; font-weight: 600; }
    .highlight { color: #0284c7; font-weight: 700; }
    .btn-container { margin: 22px 0 10px 0; text-align: center; }
    .btn-zalo { display: inline-block; background: #0068ff; color: #ffffff; text-decoration: none; padding: 12px 24px; border-radius: 10px; font-size: 14px; font-weight: 600; box-shadow: 0 2px 6px rgba(0,104,255,0.3); }
    .folder-box { background: #f1f5f9; border: 1px dashed #cbd5e1; border-radius: 10px; padding: 12px 16px; font-family: monospace; font-size: 13px; color: #334155; margin: 12px 0; word-break: break-all; }
    .footer { background: #fafaf9; padding: 16px 28px; font-size: 12px; color: #a8a29e; text-align: center; border-top: 1px solid #f5f5f4; }
  </style>
</head>
<body>
  <div class="card">
    <div class="header">
      <h1>🔔 CÓ ĐƠN ĐẶT IN ALBUM MỚI</h1>
      <p>Hệ thống Thiết Kế & Đặt In Photobook Vietnam (Ghi nhận tự động)</p>
    </div>
    <div class="body">
      <div class="section-title">THÔNG TIN KHÁCH HÀNG & GIAO HÀNG</div>
      <table class="table">
        <tr>
          <td class="label">Họ & Tên khách:</td>
          <td class="value highlight">${customerName}</td>
        </tr>
        <tr>
          <td class="label">Số điện thoại / Zalo:</td>
          <td class="value"><a href="tel:${phone}" style="color:#0284c7; text-decoration:none; font-size:15px; font-weight:700;">${phone}</a></td>
        </tr>
        <tr>
          <td class="label">Email khách:</td>
          <td class="value">${email}</td>
        </tr>
        <tr>
          <td class="label">Địa chỉ nhận hàng:</td>
          <td class="value">${address}</td>
        </tr>
        <tr>
          <td class="label">Ghi chú từ khách:</td>
          <td class="value">${notes}</td>
        </tr>
        <tr>
          <td class="label">Thời gian đặt:</td>
          <td class="value" style="font-size:12px; color:#78716c;">${timeString}</td>
        </tr>
      </table>

      <div class="section-title">QUY CÁCH ALBUM & IN ẤN</div>
      <table class="table">
        <tr>
          <td class="label">Tiêu đề / Tên bìa:</td>
          <td class="value highlight">${albumTitle}</td>
        </tr>
        <tr>
          <td class="label">Ngày kỷ niệm / Sự kiện:</td>
          <td class="value">${eventDate}</td>
        </tr>
        <tr>
          <td class="label">Kích thước Album:</td>
          <td class="value">${size}</td>
        </tr>
        <tr>
          <td class="label">Tổng số trang:</td>
          <td class="value">${pageCount} trang</td>
        </tr>
        <tr>
          <td class="label">Chất liệu ruột/bìa:</td>
          <td class="value highlight">${material}</td>
        </tr>
      </table>

      <div class="section-title">📁 VỊ TRÍ LƯU FILE TRÊN SERVER</div>
      <p style="font-size: 13px; color: #64748b; margin-top: 4px;">Toàn bộ file in gốc 300 DPI và dữ liệu order_details.json đã được lưu tại:</p>
      <div class="folder-box">
        📂 <b>${serverFolderPath}</b>
      </div>

      <div class="section-title">🖼 DANH SÁCH FILE IN TỪNG TRANG (${savedSpreads.length} FILE)</div>
      ${spreadsHtml}

      <div class="btn-container">
        <a href="https://zalo.me/${phone.replace(/[^0-9]/g, '')}" class="btn-zalo" target="_blank">
          💬 Bấm Để Mở Chat Zalo Với Khách Hàng (${phone})
        </a>
      </div>
    </div>
    <div class="footer">
      Email thông báo đơn hàng tự động từ PTBVN Album Builder.<br>
      Gửi tới quản trị viên: <b>${TARGET_EMAILS.join(', ')}</b>.
    </div>
  </div>
</body>
</html>
  `.trim();

  const text = `
NEW PHOTOBOOK ORDER RECEIVED
==============================================
Khách hàng: ${customerName}
Số điện thoại: ${phone}
Email: ${email}
Địa chỉ: ${address}
Ghi chú: ${notes}

QUY CÁCH SẢN PHẨM:
- Tiêu đề / Tên bìa: ${albumTitle}
- Ngày kỷ niệm / Sự kiện: ${eventDate}
- Kích thước: ${size}
- Số trang: ${pageCount} trang
- Chất liệu: ${material}

VỊ TRÍ LƯU SERVER:
${serverFolderPath}

DANH SÁCH FILE IN:
${savedSpreads.map(s => `- Trang ${s.pageNumber}: ${s.downloadUrl}`).join('\n')}
==============================================
Chat Zalo: https://zalo.me/${phone.replace(/[^0-9]/g, '')}
  `.trim();

  return { subject, html, text };
}

// Process and save project, then send email
async function handleOrderSubmission(
  order: OrderPayload,
  baseUrl: string
): Promise<{
  success: boolean;
  targetEmail: string;
  projectFolder: string;
  savedFiles: Array<{ name: string; downloadUrl: string }>;
  error?: string;
}> {
  const customerName = order.customerDetails?.fullName || order.customerName || 'Khach-hang';
  const sanitizedName = customerName.toLowerCase().replace(/[^a-z0-9]/gi, '-').replace(/-+/g, '-');
  
  const now = new Date();
  const dateFolder = `${now.getFullYear()}/${String(now.getMonth() + 1).padStart(2, '0')}/${String(now.getDate()).padStart(2, '0')}`;
  const timestamp = `${String(now.getHours()).padStart(2, '0')}-${String(now.getMinutes()).padStart(2, '0')}-${String(now.getSeconds()).padStart(2, '0')}`;
  
  const relativeProjectFolder = `uploads/${dateFolder}/${sanitizedName}_${timestamp}`;
  const absoluteProjectFolder = path.join(process.cwd(), relativeProjectFolder);
  
  if (!process.env.VERCEL) {
    try {
      fs.mkdirSync(absoluteProjectFolder, { recursive: true });
    } catch(e) {
      console.warn('Could not create project folder', e);
    }
  }

  // 1. Save order_details.json
  const orderDetails = {
    customerDetails: {
      fullName: customerName,
      phone: order.customerDetails?.phone || order.customerPhone || '',
      email: order.customerDetails?.email || order.customerEmail || '',
      address: order.customerDetails?.address || order.customerAddress || '',
    },
    groomName: order.groomName || '',
    brideName: order.brideName || '',
    weddingDate: order.weddingDate || '',
    albumSize: order.albumSize || order.size || '50x35',
    pageCount: order.pageCount || (order.spreads ? order.spreads.length : 1),
    materialId: order.materialId || '',
    materialName: order.materialName || '',
    notes: order.notes || '',
    createdAt: now.toISOString(),
  };
  
  if (!process.env.VERCEL) {
    try {
      fs.writeFileSync(
        path.join(absoluteProjectFolder, 'order_details.json'),
        JSON.stringify(orderDetails, null, 2),
        'utf8'
      );
    } catch(e) {}
  }

  // 2. Save Spread Images (Trang_01.jpg, Trang_02.jpg...)
  const savedSpreads: Array<{ name: string; pageNumber?: number; downloadUrl: string }> = [];

  if (order.spreads && Array.isArray(order.spreads) && order.spreads.length > 0) {
    for (let i = 0; i < order.spreads.length; i++) {
      const spread = order.spreads[i];
      const pageNum = spread.pageNumber || i + 1;
      const fileName = spread.name || `Trang_${String(pageNum).padStart(2, '0')}.jpg`;
      
      if (spread.dataUrl && spread.dataUrl.startsWith('data:image')) {
        const base64Data = spread.dataUrl.replace(/^data:image\/\w+;base64,/, '');
        const buffer = Buffer.from(base64Data, 'base64');
        const filePath = path.join(absoluteProjectFolder, fileName);
        
        if (!process.env.VERCEL) {
          try {
            fs.writeFileSync(filePath, buffer);
          } catch(e) {}
        }
        
        savedSpreads.push({
          name: fileName,
          pageNumber: pageNum,
          downloadUrl: `${baseUrl}/${relativeProjectFolder}/${fileName}`,
        });
      }
    }
  } else if (order.designImageData && order.designImageData.startsWith('data:image')) {
    // Single page fallback
    const fileName = `Trang_01.jpg`;
    const base64Data = order.designImageData.replace(/^data:image\/\w+;base64,/, '');
    const buffer = Buffer.from(base64Data, 'base64');
    const filePath = path.join(absoluteProjectFolder, fileName);
    
    if (!process.env.VERCEL) {
      try {
        fs.writeFileSync(filePath, buffer);
      } catch(e) {}
    }

    savedSpreads.push({
      name: fileName,
      pageNumber: 1,
      downloadUrl: `${baseUrl}/${relativeProjectFolder}/${fileName}`,
    });
  }

  // 3. Send Email Notification
  const { subject, html, text } = generateOrderEmailHtml(order, savedSpreads, relativeProjectFolder);
  const targetEmailStr = TARGET_EMAILS.join(', ');

  try {
    const transporter = nodemailer.createTransport({
      host: SMTP_CONFIG.host,
      port: SMTP_CONFIG.port,
      secure: SMTP_CONFIG.secure,
      auth: {
        user: SMTP_CONFIG.user,
        pass: SMTP_CONFIG.pass,
      },
    });

    const mailOptions: any = {
      from: `"PTBVN Album Builder" <${SMTP_CONFIG.user}>`,
      to: TARGET_EMAILS,
      replyTo: order.customerDetails?.email || order.customerEmail || undefined,
      subject: subject,
      text: text,
      html: html,
    };

    const info = await transporter.sendMail(mailOptions);
    console.log('[SMTP Gmail Success] Order email sent! MessageId:', info.messageId);

    return {
      success: true,
      targetEmail: targetEmailStr,
      projectFolder: relativeProjectFolder,
      savedFiles: savedSpreads,
    };
  } catch (err: any) {
    console.error('[SMTP Gmail Error]', err);
    return {
      success: false,
      targetEmail: targetEmailStr,
      projectFolder: relativeProjectFolder,
      savedFiles: savedSpreads,
      error: err.message,
    };
  }
}

export const app = express();
const PORT = 3000;

// CORS Support (avoid wildcard on authenticated /api/share/* routes)
app.use((req, res, next) => {
  const isAuthShareRoute = req.path.startsWith('/api/share/') && req.method !== 'GET';
  if (isAuthShareRoute) {
    const origin = req.headers.origin;
    const host = req.headers['x-forwarded-host'] || req.headers.host;
    if (origin && host) {
      try {
        const parsedOrigin = new URL(origin);
        if (parsedOrigin.host === String(host).split(',')[0].trim()) {
          res.header('Access-Control-Allow-Origin', origin);
          res.header('Vary', 'Origin');
        }
      } catch {
        // Ignore malformed Origin header
      }
    }
  } else {
    res.header('Access-Control-Allow-Origin', '*');
  }
  res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.header('Access-Control-Allow-Headers', 'Origin, X-Requested-With, Content-Type, Accept, Authorization');
  if (req.method === 'OPTIONS') {
    return res.sendStatus(200);
  }
  next();
});

// Support large payload for multiple 300DPI spreads
app.use(express.json({ limit: '150mb' }));
app.use(express.urlencoded({ limit: '150mb', extended: true }));

// Static directory for uploaded master print files
app.use('/uploads', express.static(UPLOADS_DIR));

// Helper: Cloudinary Initialization
function getCloudinary() {
  if (!process.env.CLOUDINARY_CLOUD_NAME || !process.env.CLOUDINARY_API_KEY || !process.env.CLOUDINARY_API_SECRET) {
    throw new Error('Bạn cần cấu hình CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET trong biến môi trường (Environment Variables) trên Vercel để lưu file ảnh.');
  }
  cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET,
  });
  return cloudinary;
}

// API Health Check
app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok',
    smtpUser: SMTP_CONFIG.user,
    targetEmails: TARGET_EMAILS,
    uploadsDir: UPLOADS_DIR,
    cloudinaryConfigured: !!(process.env.CLOUDINARY_CLOUD_NAME && process.env.CLOUDINARY_API_KEY && process.env.CLOUDINARY_API_SECRET),
  });
});

// API: Initialize order project folder
app.post('/api/order/init', (req, res) => {
  try {
    const { customerName = 'Khach' } = req.body || {};
    const sanitizedName = String(customerName).toLowerCase().replace(/[^a-z0-9]/gi, '-').replace(/-+/g, '-');
    const timestamp = Date.now();
    const orderId = `${sanitizedName}_${timestamp}`;
    res.json({ success: true, projectFolder: orderId });
  } catch (err: any) {
    console.error('[Order Init Error]', err);
    res.status(500).json({ success: false, error: err.message || 'Lỗi khởi tạo đơn hàng' });
  }
});

// API: Generate signature for direct client-to-Cloudinary upload (bypasses Vercel 4.5MB payload limit)
app.post('/api/order/sign-upload', (req, res) => {
  try {
    const { folder, public_id } = req.body || {};
    const timestamp = Math.round(new Date().getTime() / 1000);

    if (!process.env.CLOUDINARY_CLOUD_NAME || !process.env.CLOUDINARY_API_KEY || !process.env.CLOUDINARY_API_SECRET) {
      return res.status(400).json({
        success: false,
        error: 'Chưa cấu hình biến môi trường CLOUDINARY trên Vercel (CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET).'
      });
    }

    const cld = getCloudinary();
    const paramsToSign: Record<string, any> = {
      timestamp: timestamp,
    };
    if (folder) paramsToSign.folder = folder;
    if (public_id) paramsToSign.public_id = public_id;

    const signature = cld.utils.api_sign_request(paramsToSign, process.env.CLOUDINARY_API_SECRET!);

    res.json({
      success: true,
      signature,
      timestamp,
      apiKey: process.env.CLOUDINARY_API_KEY,
      cloudName: process.env.CLOUDINARY_CLOUD_NAME,
      folder,
      public_id
    });
  } catch (err: any) {
    console.error('[Sign Upload Error]', err);
    res.status(500).json({ success: false, error: err.message || 'Lỗi tạo chữ ký Cloudinary' });
  }
});

// API: Upload a single page to Cloudinary via server fallback
app.post('/api/order/upload-page', async (req, res) => {
  try {
    const { projectFolder, pageNumber, dataUrl } = req.body || {};
    if (!projectFolder || !dataUrl) {
      return res.status(400).json({ success: false, error: 'Thiếu thông tin projectFolder hoặc dataUrl' });
    }

    const cld = getCloudinary();
    const fileName = `Trang_${String(pageNumber || 1).padStart(2, '0')}`;
    const folderPath = `photobook_orders/${projectFolder}`;

    const result = await cld.uploader.upload(dataUrl, {
      folder: folderPath,
      public_id: fileName,
      resource_type: 'image'
    });

    res.json({ success: true, fileName, url: result.secure_url });
  } catch (err: any) {
    console.error('[Cloudinary Upload Error]', err);
    res.status(500).json({ success: false, error: err.message || 'Lỗi lưu trữ ảnh lên Cloudinary' });
  }
});

// API: Finalize order and send email
app.post('/api/order/finalize', async (req, res) => {
  try {
    const { projectFolder, orderData, uploadedPages } = req.body || {};
    if (!projectFolder) {
      return res.status(400).json({ success: false, error: 'Thiếu thông tin projectFolder' });
    }

    // 1. Format pages for email
    const savedSpreads = (uploadedPages || []).map((p: any) => ({
      name: `Trang_${String(p.pageNumber || 1).padStart(2, '0')}.jpg`,
      pageNumber: p.pageNumber,
      downloadUrl: p.url
    })).sort((a: any, b: any) => a.pageNumber - b.pageNumber);

    // 2. Send Email
    const { subject, html, text } = generateOrderEmailHtml(orderData || {}, savedSpreads, `Cloudinary Folder: photobook_orders/${projectFolder}`);
    const targetEmailStr = TARGET_EMAILS.join(', ');

    const transporter = nodemailer.createTransport({
      host: SMTP_CONFIG.host,
      port: SMTP_CONFIG.port,
      secure: SMTP_CONFIG.secure,
      auth: { user: SMTP_CONFIG.user, pass: SMTP_CONFIG.pass },
    });

    const mailOptions = {
      from: `"PTBVN Album Builder" <${SMTP_CONFIG.user}>`,
      to: TARGET_EMAILS,
      replyTo: orderData?.customerDetails?.email || orderData?.customerEmail || undefined,
      subject: subject,
      text: text,
      html: html,
    };

    const info = await transporter.sendMail(mailOptions);
    console.log('[SMTP Gmail Success] Order finalized and email sent! MessageId:', info.messageId);

    res.json({
      success: true,
      project_folder: projectFolder,
      files: savedSpreads,
      targetEmail: targetEmailStr,
    });
  } catch (err: any) {
    console.error('[Finalize Error]', err);
    res.status(500).json({
      success: false,
      error: err.message || 'Lỗi gửi email thông báo đơn hàng'
    });
  }
});

app.post('/api/order/submit', async (req, res) => {
  const orderData: OrderPayload = req.body;
  console.log('=== [NHẬN ĐƠN ĐẶT IN ALBUM MỚI] === Khách:', orderData.customerDetails?.fullName || orderData.customerName, 'SĐT:', orderData.customerDetails?.phone || orderData.customerPhone);

  const protocol = req.headers['x-forwarded-proto'] || req.protocol;
  const host = req.headers['x-forwarded-host'] || req.get('host');
  const baseUrl = `${protocol}://${host}`;

  const result = await handleOrderSubmission(orderData, baseUrl);

  res.json({
    status: result.success ? 'success' : 'saved_with_email_warning',
    success: result.success,
    message: result.success ? 'Project submitted successfully.' : 'Saved project to server.',
    project_folder: result.projectFolder,
    files: result.savedFiles,
    targetEmail: result.targetEmail,
    error: result.error,
  });
});

// =========================================================================
// SHARED FLIPBOOK API (Solution 1: Optimized Spread Previews + Share Link)
// =========================================================================
const SHARE_ID_RE = /^[a-zA-Z0-9_-]{8,64}$/;
const PAGE_KEY_RE = /^[a-zA-Z0-9_-]{1,32}$/;
const ASPECT_RATIO_RE = /^[0-9]+[:x][0-9]+$/;
const SHARES_BASE_DIR = path.resolve(UPLOADS_DIR, 'shares');
const MAX_PREVIEW_BYTES = 4 * 1024 * 1024; // 4 MB max per web-preview spread

function getFirebaseConfig(): { projectId: string; databaseId: string } {
  let projectId = process.env.FIREBASE_PROJECT_ID || '';
  let databaseId = process.env.FIREBASE_DATABASE_ID || '(default)';
  try {
    const cfgPath = path.join(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(cfgPath)) {
      const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
      if (!projectId && typeof parsed?.projectId === 'string' && parsed.projectId.trim()) {
        projectId = parsed.projectId.trim();
      }
      if (typeof parsed?.firestoreDatabaseId === 'string' && parsed.firestoreDatabaseId.trim()) {
        databaseId = parsed.firestoreDatabaseId.trim();
      }
    }
  } catch {
    // Ignore read error
  }
  return {
    projectId: projectId || 'photo-picker-507413',
    databaseId: databaseId || '(default)',
  };
}

function getFirebaseProjectId(): string {
  return getFirebaseConfig().projectId;
}

const SHARE_ADMIN_EMAILS = new Set(['yourstudiovn@gmail.com', 'huyitcom@gmail.com']);

async function verifySharedAlbumOwnership(
  shareId: string,
  authUser: { uid: string; email?: string; emailVerified: boolean },
  rawToken: string
): Promise<boolean> {
  if (authUser.email && SHARE_ADMIN_EMAILS.has(authUser.email.toLowerCase())) {
    return true;
  }

  // Verify ownership against Firestore sharedAlbums/{shareId} using the caller's verified Firebase ID token
  const { projectId, databaseId } = getFirebaseConfig();
  const docUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/${encodeURIComponent(databaseId)}/documents/sharedAlbums/${encodeURIComponent(shareId)}`;
  try {
    const resp = await fetch(docUrl, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${rawToken}`,
      },
    });
    if (resp.ok) {
      const data = (await resp.json()) as any;
      const ownerUid = data?.fields?.ownerUid?.stringValue;
      return typeof ownerUid === 'string' && ownerUid === authUser.uid;
    }
  } catch (err) {
    console.warn('[Share Delete] Firestore ownership lookup failed:', err);
  }

  // Non-Vercel local manifest fallback ownership check
  if (!process.env.VERCEL) {
    try {
      const manifestPath = resolveConfinedSharePath(shareId, 'manifest.json');
      if (fs.existsSync(manifestPath)) {
        const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
        return typeof manifest?.ownerUid === 'string' && manifest.ownerUid === authUser.uid;
      }
    } catch {
      // Ignore fallback error
    }
  }

  return false;
}

let cachedFirebaseCerts: Record<string, string> | null = null;
let cachedCertsExpiresAt = 0;

async function fetchFirebasePublicCerts(): Promise<Record<string, string>> {
  const now = Date.now();
  if (cachedFirebaseCerts && now < cachedCertsExpiresAt) {
    return cachedFirebaseCerts;
  }
  const resp = await fetch(
    'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com'
  );
  if (!resp.ok) {
    throw new Error('Không thể tải chứng chỉ xác thực Firebase.');
  }
  const cacheControl = resp.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/);
  const maxAgeSec = maxAgeMatch ? Math.min(3600 * 6, parseInt(maxAgeMatch[1], 10)) : 3600;
  cachedFirebaseCerts = (await resp.json()) as Record<string, string>;
  cachedCertsExpiresAt = now + maxAgeSec * 1000;
  return cachedFirebaseCerts;
}

function decodeBase64Url(input: string): Buffer {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (normalized.length % 4)) % 4;
  return Buffer.from(normalized + '='.repeat(padLen), 'base64');
}

async function verifyFirebaseBearerToken(
  req: express.Request
): Promise<{ uid: string; email?: string; emailVerified: boolean }> {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    throw new Error('Vui lòng đăng nhập tài khoản Google để tạo link chia sẻ.');
  }
  const token = authHeader.slice(7).trim();
  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new Error('Phiên đăng nhập không hợp lệ.');
  }

  const [headerB64, payloadB64, sigB64] = parts;
  const header = JSON.parse(decodeBase64Url(headerB64).toString('utf8'));
  const payload = JSON.parse(decodeBase64Url(payloadB64).toString('utf8'));

  if (header?.alg !== 'RS256' || typeof header?.kid !== 'string') {
    throw new Error('Định dạng mã xác thực không hợp lệ.');
  }

  const certs = await fetchFirebasePublicCerts();
  const cert = certs[header.kid];
  if (!cert) {
    throw new Error('Không tìm thấy khóa xác thực phù hợp.');
  }

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();
  const signatureValid = verifier.verify(cert, decodeBase64Url(sigB64));
  if (!signatureValid) {
    throw new Error('Chữ ký xác thực không hợp lệ.');
  }

  const projectId = getFirebaseProjectId();
  const nowSec = Math.floor(Date.now() / 1000);
  if (
    payload?.aud !== projectId ||
    payload?.iss !== `https://securetoken.google.com/${projectId}` ||
    typeof payload?.sub !== 'string' ||
    !payload.sub ||
    typeof payload?.exp !== 'number' ||
    payload.exp <= nowSec
  ) {
    throw new Error('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.');
  }

  return {
    uid: payload.sub,
    email: typeof payload.email === 'string' ? payload.email : undefined,
    emailVerified: Boolean(payload.email_verified),
  };
}

function resolveConfinedSharePath(shareId: string, fileName: string): string {
  if (!SHARE_ID_RE.test(shareId)) {
    throw new Error('Mã chia sẻ không hợp lệ.');
  }
  const targetDir = path.resolve(SHARES_BASE_DIR, shareId);
  if (!targetDir.startsWith(SHARES_BASE_DIR + path.sep)) {
    throw new Error('Đường dẫn thư mục không hợp lệ.');
  }
  const targetFile = path.resolve(targetDir, fileName);
  if (!targetFile.startsWith(targetDir + path.sep)) {
    throw new Error('Đường dẫn tệp tin không hợp lệ.');
  }
  return targetFile;
}

// 1. Sign direct browser-to-Cloudinary upload for shared flipbook spreads
app.post('/api/share/sign-upload', async (req, res) => {
  try {
    const authUser = await verifyFirebaseBearerToken(req);
    if (!authUser.emailVerified) {
      return res.status(403).json({
        success: false,
        error: 'Tài khoản cần xác minh email (đăng nhập Google) để chia sẻ link.',
      });
    }

    const { shareId, pageKey } = req.body || {};
    if (typeof shareId !== 'string' || !SHARE_ID_RE.test(shareId)) {
      return res.status(400).json({ success: false, error: 'Mã chia sẻ (shareId) không hợp lệ.' });
    }
    if (typeof pageKey !== 'string' || !PAGE_KEY_RE.test(pageKey)) {
      return res.status(400).json({ success: false, error: 'Mã trang (pageKey) không hợp lệ.' });
    }

    const hasCloudinary = Boolean(
      process.env.CLOUDINARY_CLOUD_NAME &&
        process.env.CLOUDINARY_API_KEY &&
        process.env.CLOUDINARY_API_SECRET
    );

    if (!hasCloudinary) {
      if (!process.env.VERCEL) {
        return res.json({ success: true, mode: 'local' });
      }
      return res.status(400).json({
        success: false,
        error:
          'Chưa cấu hình CLOUDINARY trên server (CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET).',
      });
    }

    const cld = getCloudinary();
    const timestamp = Math.round(Date.now() / 1000);
    const folder = `photobook_shares/${shareId}`;
    const public_id = pageKey;
    const signature = cld.utils.api_sign_request(
      { timestamp, folder, public_id },
      process.env.CLOUDINARY_API_SECRET!
    );

    return res.json({
      success: true,
      mode: 'cloudinary',
      signature,
      timestamp,
      apiKey: process.env.CLOUDINARY_API_KEY,
      cloudName: process.env.CLOUDINARY_CLOUD_NAME,
      folder,
      public_id,
    });
  } catch (err: any) {
    const status = String(err?.message || '').includes('đăng nhập') ? 401 : 500;
    return res.status(status).json({
      success: false,
      error: err?.message || 'Lỗi xác thực tải ảnh chia sẻ.',
    });
  }
});

// 2. Server-side upload endpoint (Cloudinary or confined local disk fallback in non-Vercel)
app.post('/api/share/upload-page', async (req, res) => {
  try {
    const authUser = await verifyFirebaseBearerToken(req);
    if (!authUser.emailVerified) {
      return res.status(403).json({
        success: false,
        error: 'Tài khoản cần xác minh email (đăng nhập Google) để chia sẻ link.',
      });
    }

    const { shareId, pageKey, dataUrl } = req.body || {};
    if (typeof shareId !== 'string' || !SHARE_ID_RE.test(shareId)) {
      return res.status(400).json({ success: false, error: 'Mã chia sẻ (shareId) không hợp lệ.' });
    }
    if (typeof pageKey !== 'string' || !PAGE_KEY_RE.test(pageKey)) {
      return res.status(400).json({ success: false, error: 'Mã trang (pageKey) không hợp lệ.' });
    }
    if (typeof dataUrl !== 'string') {
      return res.status(400).json({ success: false, error: 'Thiếu dữ liệu ảnh xem trước.' });
    }

    const mimeMatch = dataUrl.match(/^data:image\/(jpeg|jpg|webp|png);base64,([A-Za-z0-9+/=]+)$/);
    if (!mimeMatch) {
      return res.status(400).json({ success: false, error: 'Định dạng ảnh không hợp lệ.' });
    }
    const ext = mimeMatch[1] === 'png' ? 'png' : mimeMatch[1] === 'webp' ? 'webp' : 'jpg';
    const imgBuffer = Buffer.from(mimeMatch[2], 'base64');
    if (imgBuffer.length === 0 || imgBuffer.length > MAX_PREVIEW_BYTES) {
      return res.status(413).json({ success: false, error: 'Dung lượng ảnh trang vượt quá 4MB.' });
    }

    const hasCloudinary = Boolean(
      process.env.CLOUDINARY_CLOUD_NAME &&
        process.env.CLOUDINARY_API_KEY &&
        process.env.CLOUDINARY_API_SECRET
    );

    if (hasCloudinary) {
      const cld = getCloudinary();
      const result = await cld.uploader.upload(dataUrl, {
        folder: `photobook_shares/${shareId}`,
        public_id: pageKey,
        overwrite: true,
        resource_type: 'image',
      });
      return res.json({ success: true, url: result.secure_url });
    }

    if (process.env.VERCEL) {
      return res.status(400).json({
        success: false,
        error:
          'Chưa cấu hình CLOUDINARY trên Vercel (CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET).',
      });
    }

    const fileName = `${pageKey}.${ext}`;
    const targetFile = resolveConfinedSharePath(shareId, fileName);
    fs.mkdirSync(path.dirname(targetFile), { recursive: true });
    fs.writeFileSync(targetFile, imgBuffer);

    return res.json({
      success: true,
      url: `/uploads/shares/${shareId}/${fileName}`,
    });
  } catch (err: any) {
    const status = String(err?.message || '').includes('đăng nhập') ? 401 : 500;
    return res.status(status).json({
      success: false,
      error: err?.message || 'Lỗi tải ảnh xem trước lên máy chủ.',
    });
  }
});

// 3. Non-Vercel local manifest fallback (used only if Firestore rules are not yet deployed on external project)
app.post('/api/share/save-manifest', async (req, res) => {
  try {
    if (process.env.VERCEL) {
      return res.status(400).json({ success: false, error: 'Vui lòng lưu metadata qua Firestore.' });
    }
    const authUser = await verifyFirebaseBearerToken(req);
    if (!authUser.emailVerified) {
      return res.status(403).json({ success: false, error: 'Cần xác minh tài khoản Google.' });
    }

    const { shareId, title, aspectRatio, hasCover, spreads } = req.body || {};
    if (typeof shareId !== 'string' || !SHARE_ID_RE.test(shareId)) {
      return res.status(400).json({ success: false, error: 'Mã chia sẻ không hợp lệ.' });
    }
    if (typeof title !== 'string' || title.trim().length < 1 || title.trim().length > 120) {
      return res.status(400).json({ success: false, error: 'Tên album không hợp lệ.' });
    }
    if (typeof aspectRatio !== 'string' || !ASPECT_RATIO_RE.test(aspectRatio)) {
      return res.status(400).json({ success: false, error: 'Tỷ lệ kích thước không hợp lệ.' });
    }
    if (!Array.isArray(spreads) || spreads.length < 1 || spreads.length > 60) {
      return res.status(400).json({ success: false, error: 'Danh sách trang không hợp lệ.' });
    }

    const sanitizedSpreads = spreads.map((sp: any, idx: number) => {
      const url = typeof sp?.imageUrl === 'string' ? sp.imageUrl.trim() : '';
      if (!url || (!url.startsWith('https://') && !url.startsWith('/uploads/shares/'))) {
        throw new Error('Đường dẫn ảnh trang không hợp lệ.');
      }
      return {
        index: typeof sp?.index === 'number' ? sp.index : idx,
        isCover: Boolean(sp?.isCover),
        label: String(sp?.label || `Trang ${idx + 1}`).slice(0, 64),
        imageUrl: url.slice(0, 1000),
      };
    });

    const manifest = {
      shareId,
      ownerUid: authUser.uid,
      title: title.trim(),
      aspectRatio,
      hasCover: Boolean(hasCover),
      pageCount: sanitizedSpreads.length,
      spreads: sanitizedSpreads,
      createdAt: new Date().toISOString(),
    };

    const targetFile = resolveConfinedSharePath(shareId, 'manifest.json');
    fs.mkdirSync(path.dirname(targetFile), { recursive: true });
    fs.writeFileSync(targetFile, JSON.stringify(manifest, null, 2), 'utf8');

    return res.json({ success: true, shareId });
  } catch (err: any) {
    const status = String(err?.message || '').includes('đăng nhập') ? 401 : 500;
    return res.status(status).json({
      success: false,
      error: err?.message || 'Lỗi lưu thông tin link chia sẻ.',
    });
  }
});

// 4. Public capability GET endpoint for local manifest fallback
app.get('/api/share/:shareId', (req, res) => {
  try {
    const shareId = String(req.params.shareId || '');
    if (!SHARE_ID_RE.test(shareId)) {
      return res.status(400).json({ success: false, error: 'Mã album không hợp lệ.' });
    }
    const targetFile = resolveConfinedSharePath(shareId, 'manifest.json');
    if (!fs.existsSync(targetFile)) {
      return res.status(404).json({ success: false, error: 'Không tìm thấy album chia sẻ này.' });
    }
    const raw = fs.readFileSync(targetFile, 'utf8');
    const manifest = JSON.parse(raw);
    return res.json({ success: true, album: manifest });
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      error: err?.message || 'Không thể tải album chia sẻ.',
    });
  }
});

// 5. Authenticated DELETE endpoint: deletes Cloudinary images + folder (both Fixed & Dynamic folder modes) and local share folder
app.delete('/api/share/:shareId', async (req, res) => {
  try {
    const authUser = await verifyFirebaseBearerToken(req);
    if (!authUser.emailVerified) {
      return res.status(403).json({
        success: false,
        error: 'Tài khoản cần xác minh email (đăng nhập Google) để xóa album chia sẻ.',
      });
    }

    const shareId = String(req.params.shareId || '');
    if (!SHARE_ID_RE.test(shareId)) {
      return res.status(400).json({ success: false, error: 'Mã chia sẻ (shareId) không hợp lệ.' });
    }

    const rawToken = String(req.headers.authorization || '').slice(7).trim();
    const isOwner = await verifySharedAlbumOwnership(shareId, authUser, rawToken);
    if (!isOwner) {
      return res.status(403).json({
        success: false,
        error: 'Bạn không có quyền xóa dữ liệu của album chia sẻ này.',
      });
    }

    let cloudinaryDeleted = false;
    let deletedCount = 0;
    let folderDeleted = false;

    const hasCloudinary = Boolean(
      process.env.CLOUDINARY_CLOUD_NAME &&
        process.env.CLOUDINARY_API_KEY &&
        process.env.CLOUDINARY_API_SECRET
    );

    if (hasCloudinary) {
      const cld = getCloudinary();
      const folderPath = `photobook_shares/${shareId}`;

      // A. Delete all assets matching the fixed-folder public_id prefix (handles classic folder mode)
      for (let attempt = 0; attempt < 5; attempt++) {
        const prefixRes = await cld.api.delete_resources_by_prefix(`${folderPath}/`, {
          resource_type: 'image',
        });
        const deletedMap = prefixRes?.deleted && typeof prefixRes.deleted === 'object' ? prefixRes.deleted : {};
        deletedCount += Object.values(deletedMap).filter((v) => v === 'deleted').length;
        if (!prefixRes?.partial) break;
      }

      // B. Also delete assets stored in Cloudinary Dynamic Folder Mode (asset_folder may differ from public_id)
      try {
        let nextCursor: string | undefined = undefined;
        for (let page = 0; page < 5; page++) {
          const folderAssets = await cld.api.resources_by_asset_folder(folderPath, {
            max_results: 100,
            ...(nextCursor ? { next_cursor: nextCursor } : {}),
          });
          const publicIds = Array.isArray(folderAssets?.resources)
            ? folderAssets.resources
                .map((r: any) => (typeof r?.public_id === 'string' ? r.public_id : ''))
                .filter(Boolean)
            : [];
          if (publicIds.length > 0) {
            const delRes = await cld.api.delete_resources(publicIds, {
              resource_type: 'image',
            });
            const deletedMap = delRes?.deleted && typeof delRes.deleted === 'object' ? delRes.deleted : {};
            deletedCount += Object.values(deletedMap).filter((v) => v === 'deleted').length;
          }
          if (!folderAssets?.next_cursor || publicIds.length === 0) break;
          nextCursor = folderAssets.next_cursor;
        }
      } catch (assetFolderErr: any) {
        const httpCode = assetFolderErr?.error?.http_code || assetFolderErr?.http_code;
        if (httpCode !== 404) {
          console.warn('[Share Delete] resources_by_asset_folder note:', assetFolderErr?.message || assetFolderErr);
        }
      }

      // C. Remove the now-empty folder from Cloudinary Media Library
      try {
        await cld.api.delete_folder(folderPath);
        folderDeleted = true;
      } catch (folderErr: any) {
        const httpCode = folderErr?.error?.http_code || folderErr?.http_code;
        const msg = String(folderErr?.error?.message || folderErr?.message || '').toLowerCase();
        if (httpCode === 404 || msg.includes('not found') || msg.includes("can't find folder")) {
          folderDeleted = true;
        } else {
          console.warn('[Share Delete] delete_folder warning:', folderErr?.message || folderErr);
        }
      }

      cloudinaryDeleted = true;
    }

    // D. Clean up local disk fallback directory (non-Vercel environments)
    if (!process.env.VERCEL) {
      const targetDir = path.resolve(SHARES_BASE_DIR, shareId);
      if (targetDir.startsWith(SHARES_BASE_DIR + path.sep) && fs.existsSync(targetDir)) {
        fs.rmSync(targetDir, { recursive: true, force: true });
      }
    }

    return res.json({
      success: true,
      shareId,
      cloudinaryDeleted,
      deletedCount,
      folderDeleted,
    });
  } catch (err: any) {
    const status = String(err?.message || '').includes('đăng nhập') ? 401 : 500;
    console.error('[Share Delete Error]', err);
    return res.status(status).json({
      success: false,
      error: err?.message || 'Lỗi khi xóa ảnh chia sẻ trên máy chủ.',
    });
  }
});

export default app;

