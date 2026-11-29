const { loggedIn, validOrigin, send } = require('../lib/admin-auth');

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') return send(req, res, 405, { error: 'Method not allowed' });
  if (!validOrigin(req)) return send(req, res, 403, { error: 'Invalid request origin' });
  if (!loggedIn(req)) return send(req, res, 401, { error: 'Login required' });

  const url = process.env.GOOGLE_APPS_SCRIPT_URL;
  const secret = process.env.RSVP_SHARED_SECRET;
  if (!url || !secret) return send(req, res, 503, { error: 'Gift backend not configured' });
  if (!/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(url)) {
    return send(req, res, 503, { error: 'Invalid backend URL' });
  }

  let data;
  try {
    data = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('invalid body');
  } catch (_) { return send(req, res, 400, { error: 'Invalid gift details' }); }

  const name = String(data.guest_name || '').trim();
  const amount = Number(data.amount);
  const method = String(data.channel || '').trim().toLowerCase();
  const message = String(data.note || '').trim();
  const status = String(data.status || 'pending');
  if (name.length < 2 || name.length > 120 || !Number.isFinite(amount) || amount < 1 || amount > 100000 ||
      !['venmo', 'cashapp', 'zelle', 'other'].includes(method) || message.length > 500 ||
      !['confirmed', 'pending'].includes(status)) {
    return send(req, res, 400, { error: 'Please check the gift details.' });
  }

  const requestId = globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const post = async payload => {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ secret, ...payload }),
      redirect: 'follow',
      signal: AbortSignal.timeout(25000)
    });
    const result = await response.json();
    if (!response.ok || !result.ok) throw new Error('Google Sheets gift request failed');
    return result;
  };

  try {
    await post({ action: 'gift_submit', requestId, name, amount, method, message });
    if (status === 'confirmed') await post({ action: 'gift_status', id: requestId, status: 'Received' });
    return send(req, res, 200, { ok: true });
  } catch (error) {
    console.error('Admin gift recording failed:', error.message);
    return send(req, res, 502, { error: 'Could not save this gift record.' });
  }
};
