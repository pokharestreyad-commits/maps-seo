/**
 * Maps SEO Scheduler API Endpoint (Vercel / Netlify Serverless Function)
 * GET /api/schedule: Returns current queue stats & scheduled posts
 * POST /api/schedule: Generates new scheduled posts for a business or schedules a post
 */

const fs = require('fs');
const path = require('path');
const os = require('os');
const { generateGooglePosts } = require('../ai/postsGenerator');
const makeStore = require('../scheduler/makeStore');

function getQueueFilePath() {
  const baseDir = process.env.VERCEL || process.env.NETLIFY ? os.tmpdir() : path.join(__dirname, '..');
  return path.join(baseDir, 'scheduled_posts.json');
}

function readQueue() {
  // 1. Check tmp file (written during runtime)
  const tmpPath = path.join(os.tmpdir(), 'scheduled_posts.json');
  if (fs.existsSync(tmpPath)) {
    try {
      const data = JSON.parse(fs.readFileSync(tmpPath, 'utf8'));
      if (Array.isArray(data) && data.length > 0) return data;
    } catch {}
  }
  // 2. Check bundled project file (seeded in git)
  const rootPath = path.join(__dirname, '..', 'scheduled_posts.json');
  if (fs.existsSync(rootPath)) {
    try {
      const data = JSON.parse(fs.readFileSync(rootPath, 'utf8'));
      if (Array.isArray(data)) return data;
    } catch {}
  }
  return [];
}

function writeQueue(queue) {
  try {
    fs.writeFileSync(path.join(os.tmpdir(), 'scheduled_posts.json'), JSON.stringify(queue, null, 2), 'utf8');
  } catch {}
  try {
    fs.writeFileSync(path.join(__dirname, '..', 'scheduled_posts.json'), JSON.stringify(queue, null, 2), 'utf8');
  } catch {}
}

module.exports = async (req, res) => {
  // CORS Headers
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,DELETE,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  try {
    if (req.method === 'GET') {
      const queue = makeStore.isConfigured() ? await makeStore.listRecords() : readQueue();
      return res.status(200).json({
        success: true,
        cloudBacked: makeStore.isConfigured(),
        stats: {
          total: queue.length,
          pending: queue.filter(q => q.status === 'PENDING').length,
          published: queue.filter(q => q.status === 'PUBLISHED').length,
          failed: queue.filter(q => q.status === 'FAILED').length
        },
        items: queue
      });
    }

    if (req.method === 'POST') {
      const { action, business, post } = req.body || {};

      // 1. Generate monthly schedule via AI
      if (action === 'generate_monthly' || business) {
        const biz = business || { name: 'نشاط تجاري محلي', category: 'خدمات' };
        const rawPosts = await generateGooglePosts(biz);
        const queue = readQueue();
        const now = Date.now();
        const ONE_WEEK_MS = 7 * 24 * 60 * 60 * 1000;

        const newItems = rawPosts.map((p, idx) => {
          const scheduledTime = new Date(now + (idx + 1) * ONE_WEEK_MS);
          return {
            id: `post_${now}_${idx + 1}`,
            businessName: biz.name,
            type: p.type || 'تحديث أسبوعي',
            hook: p.hook,
            body: p.body,
            callToAction: p.callToAction || 'اتصل الآن',
            scheduledFor: scheduledTime.toISOString(),
            scheduledDateFormatted: scheduledTime.toLocaleDateString('ar-EG', { dateStyle: 'full' }),
            status: 'PENDING',
            createdAt: new Date().toISOString()
          };
        });

        if (makeStore.isConfigured()) {
          const saved = [];
          for (const item of newItems) saved.push(await makeStore.addRecord(item));
          return res.status(200).json({
            success: true,
            message: `تم توليد وجدولة ${saved.length} منشورات في Make.com Cloud بنجاح.`,
            scheduledItems: saved
          });
        }

        const updated = [...queue, ...newItems];
        writeQueue(updated);

        return res.status(200).json({
          success: true,
          message: `تم توليد وجدولة ${newItems.length} منشورات بنجاح.`,
          scheduledItems: newItems
        });
      }

      // 2. Add single custom post
      if (post) {
        if (makeStore.isConfigured()) {
          const saved = await makeStore.addRecord(post);
          return res.status(200).json({
            success: true,
            message: 'تمت إضافة المنشور إلى جدول النشر السحابي في Make.com بنجاح.',
            post: saved
          });
        }
        const queue = readQueue();
        const newItem = {
          id: `custom_${Date.now()}`,
          businessName: post.businessName || 'نشاط تجاري',
          type: post.type || 'منشور مخصص',
          hook: post.hook || '',
          body: post.body,
          callToAction: post.callToAction || 'اتصل الآن',
          scheduledFor: post.scheduledFor || new Date().toISOString(),
          status: 'PENDING',
          createdAt: new Date().toISOString()
        };
        queue.push(newItem);
        writeQueue(queue);

        return res.status(200).json({
          success: true,
          message: 'تمت إضافة المنشور للجدول بنجاح.',
          post: newItem
        });
      }

      return res.status(400).json({
        success: false,
        error: 'يجب تحديد action أو بيانات business/post في الطلب.'
      });
    }

    // 3. DELETE: Delete a post by ID or delete test posts
    if (req.method === 'DELETE') {
      const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
      const targetId = req.query?.id || body.id;
      const queue = readQueue();

      if (targetId) {
        if (makeStore.isConfigured()) {
          await makeStore.deleteRecord(targetId);
          return res.status(200).json({
            success: true,
            message: `تم حذف المنشور (${targetId}) من Make Data Store بنجاح.`
          });
        }
        const initialLen = queue.length;
        const filtered = queue.filter(item => item.id !== targetId);
        writeQueue(filtered);
        return res.status(200).json({
          success: true,
          message: `تم حذف المنشور (${targetId}) بنجاح.`,
          removed: initialLen - filtered.length,
          remaining: filtered.length
        });
      }

      // If delete_tests or clear
      if (body.action === 'delete_tests' || body.deleteTests) {
        const filtered = queue.filter(item => !item.id?.includes('test') && !item.body?.includes('اختبار') && !item.type?.includes('تجريبي'));
        writeQueue(filtered);
        return res.status(200).json({
          success: true,
          message: 'تم حذف وتنظيف جميع المنشورات الاختبارية بنجاح.',
          remaining: filtered.length
        });
      }

      return res.status(400).json({ success: false, error: 'يرجى تحديد id المنشور المراد حذفه.' });
    }

    return res.status(405).json({ error: 'Method Not Allowed' });
  } catch (err) {
    console.error('[API /api/schedule Error]:', err);
    return res.status(500).json({
      success: false,
      error: err.message || 'حدث خطأ في معالجة الجدولة'
    });
  }
};
