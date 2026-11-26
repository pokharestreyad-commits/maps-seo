/**
 * Make.com Cloud Data Store Integration for Maps SEO Pro
 * Reads MAKE_API_KEY and optional MAKE_DATASTORE_ID / MAKE_POSTER_SCENARIO_ID / GITHUB_TOKEN
 * from environment variables (never hardcoded).
 */

const MAKE_BASE = process.env.MAKE_API_BASE || 'https://us2.make.com/api/v2';
const DS_ID = process.env.MAKE_DATASTORE_ID || '212255';
const DEFAULT_IMAGE_URL = 'https://raw.githubusercontent.com/pokharestreyad-commits/maps-seo/main/public/designs/01.png';

function isConfigured() {
  return Boolean(process.env.MAKE_API_KEY);
}

function makeHeaders() {
  return {
    Authorization: `Token ${process.env.MAKE_API_KEY}`,
    'Content-Type': 'application/json'
  };
}

function mapCtaToApi(ctaText) {
  const s = String(ctaText || '').trim();
  if (['CALL', 'ORDER', 'SHOP', 'LEARN_MORE', 'BOOK', 'SIGN_UP'].includes(s)) return s;
  if (s.includes('حجز')) return 'BOOK';
  if (s.includes('طلب') || s.includes('اطلب')) return 'ORDER';
  if (s.includes('تسوق') || s.includes('شراء')) return 'SHOP';
  if (s.includes('موقع') || s.includes('مزيد') || s.includes('معلومات')) return 'LEARN_MORE';
  return 'CALL';
}

async function uploadBase64ImageIfConfigured(dataUrl, postId) {
  if (!dataUrl || typeof dataUrl !== 'string') return DEFAULT_IMAGE_URL;
  if (dataUrl.startsWith('https://')) return dataUrl;
  const match = dataUrl.match(/^data:image\/(png|jpeg|jpg|webp);base64,(.+)$/i);
  if (!match || !process.env.GITHUB_TOKEN) return DEFAULT_IMAGE_URL;

  const ext = match[1].toLowerCase() === 'jpeg' ? 'jpg' : match[1].toLowerCase();
  const safeId = String(postId || Date.now()).replace(/[^a-zA-Z0-9_-]/g, '_');
  const filePath = `public/designs/uploads/${safeId}.${ext}`;
  const repo = process.env.GITHUB_REPO || 'pokharestreyad-commits/maps-seo';

  const res = await fetch(`https://api.github.com/repos/${repo}/contents/${filePath}`, {
    method: 'PUT',
    headers: {
      Authorization: `token ${process.env.GITHUB_TOKEN}`,
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json',
      'User-Agent': 'Maps-SEO-Cloud-Uploader'
    },
    body: JSON.stringify({
      message: `upload: post image ${safeId}.${ext} [skip ci]`,
      content: match[2]
    })
  });

  if (!res.ok) return DEFAULT_IMAGE_URL;
  return `https://raw.githubusercontent.com/${repo}/main/${filePath}`;
}

async function listRecords() {
  const all = [];
  for (let offset = 0; offset < 500; offset += 50) {
    const res = await fetch(`${MAKE_BASE}/data-stores/${DS_ID}/data?pg[limit]=50&pg[offset]=${offset}`, {
      headers: makeHeaders()
    });
    if (!res.ok) throw new Error(`Make DS list failed: ${res.status}`);
    const json = await res.json();
    const recs = json.records || [];
    for (const r of recs) {
      const d = r.data || {};
      all.push({
        id: d.postId || r.key,
        businessName: 'رسلان للتسويق',
        type: d.type || 'تحديث تسويقي',
        hook: d.hook || '',
        body: d.body || '',
        imageUrl: d.imageUrl || DEFAULT_IMAGE_URL,
        callToAction: d.cta || 'CALL',
        ctaUrl: d.ctaUrl || '',
        scheduledFor: d.scheduledFor || '',
        scheduledDateFormatted: d.scheduledFor
          ? new Date(d.scheduledFor).toLocaleDateString('ar-EG', { dateStyle: 'full' })
          : '',
        status: d.status || 'PENDING',
        publishedAt: d.publishedAt || null,
        googlePostName: d.googlePostName || null
      });
    }
    if (recs.length < 50) break;
  }
  return all;
}

async function addRecord(item) {
  const key = item.id || `post_${Date.now()}`;
  const imageUrl = await uploadBase64ImageIfConfigured(item.imageUrl || item.image, key);
  const bodyText = item.hook && !(item.body || '').includes(item.hook)
    ? `${item.hook}\n\n${item.body || ''}`.trim()
    : (item.body || '').trim();

  const payload = {
    key,
    data: {
      postId: key,
      type: item.type || 'تحديث تسويقي',
      hook: item.hook || '',
      body: bodyText.slice(0, 1480),
      imageUrl,
      cta: mapCtaToApi(item.callToAction || item.cta),
      ctaUrl: item.ctaUrl || '',
      scheduledFor: item.scheduledFor || new Date().toISOString(),
      status: 'PENDING',
      publishedAt: '',
      googlePostName: '',
      lastError: ''
    }
  };

  const res = await fetch(`${MAKE_BASE}/data-stores/${DS_ID}/data`, {
    method: 'POST',
    headers: makeHeaders(),
    body: JSON.stringify(payload)
  });
  if (!res.ok) throw new Error(`Make DS insert failed: ${res.status} ${await res.text()}`);

  if (item.isImmediate && process.env.MAKE_POSTER_SCENARIO_ID) {
    await fetch(`${MAKE_BASE}/scenarios/${process.env.MAKE_POSTER_SCENARIO_ID}/run`, {
      method: 'POST',
      headers: makeHeaders(),
      body: '{}'
    }).catch(() => {});
  }

  return {
    id: key,
    businessName: item.businessName || 'رسلان للتسويق',
    type: payload.data.type,
    hook: payload.data.hook,
    body: payload.data.body,
    imageUrl,
    callToAction: payload.data.cta,
    scheduledFor: payload.data.scheduledFor,
    status: 'PENDING'
  };
}

async function deleteRecord(id) {
  const res = await fetch(`${MAKE_BASE}/data-stores/${DS_ID}/data/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: makeHeaders()
  });
  return res.ok;
}

module.exports = {
  isConfigured,
  listRecords,
  addRecord,
  deleteRecord,
  DEFAULT_IMAGE_URL
};
