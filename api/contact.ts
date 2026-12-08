import type { VercelRequest, VercelResponse } from '@vercel/node';

const OMNISEND_API = 'https://api.omnisend.com/api';
const PORTFOLIO_BRAND_ID = '6b17bc2a914a901aa177e6ef';
const SUBMISSION_ERROR = 'Could not send your message. Please try again.';

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Cache-Control', 'no-store');

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed.' });
  }

  const contentType = req.headers['content-type']?.split(';')[0].trim().toLowerCase();
  if (contentType !== 'application/json') {
    return res.status(415).json({ error: 'Expected a JSON request.' });
  }

  let body: { email?: unknown; mobile?: unknown; message?: unknown };
  try {
    body = req.body;
  } catch {
    return res.status(400).json({ error: 'Invalid JSON request.' });
  }

  if (!body || typeof body !== 'object' || Array.isArray(body)
    || typeof body.email !== 'string' || typeof body.message !== 'string'
    || (body.mobile !== undefined && typeof body.mobile !== 'string')) {
    return res.status(400).json({ error: 'Provide an email and message, with an optional mobile number.' });
  }

  const email = body.email.trim().toLowerCase();
  const message = body.message.trim();
  const mobile = body.mobile?.trim();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
    || !message || message.length > 2000 || (mobile && mobile.length > 64)) {
    return res.status(400).json({ error: 'Check your email, mobile number, and message length.' });
  }

  const apiKey = process.env.OMNISEND_API_KEY?.trim();
  if (!apiKey) {
    console.error('OMNISEND_API_KEY is missing.');
    return res.status(503).json({ error: SUBMISSION_ERROR });
  }

  const signal = AbortSignal.timeout(12_000);
  const requestOmnisend = async (path: string, payload?: object) => {
    const response = await fetch(`${OMNISEND_API}${path}`, {
      method: payload ? 'POST' : 'GET',
      headers: {
        Authorization: `Omnisend-API-Key ${apiKey}`,
        'Omnisend-Version': '2026-03-15',
        'Content-Type': 'application/json',
      },
      body: payload ? JSON.stringify(payload) : undefined,
      redirect: 'error',
      signal,
    });

    if (!response.ok) {
      console.error(`Omnisend ${path} returned HTTP ${response.status}.`);
      throw new Error('Omnisend rejected the request.');
    }

    return response;
  };

  try {
    const brandResponse = await requestOmnisend('/brands/current');
    const brand: { brandID?: string } = await brandResponse.json();
    if (brand.brandID !== PORTFOLIO_BRAND_ID) {
      console.error('The Omnisend key does not belong to the portfolio store.');
      return res.status(503).json({ error: SUBMISSION_ERROR });
    }

    // Omitting channel status preserves any existing subscription choices.
    await requestOmnisend('/contacts', {
      identifiers: [{ type: 'email', id: email }],
    });

    // The tag endpoint appends the tag without replacing existing tags.
    await requestOmnisend('/contacts/tags', { emails: [email], tags: ['portfolio-contact'] });

    // Keep each inquiry as a separate event so repeat visitors retain their message history.
    await requestOmnisend('/events', {
      eventName: 'portfolio contact submitted',
      origin: 'api',
      contact: { email },
      properties: { message, ...(mobile ? { mobile } : {}) },
    });

    return res.status(200).json({ success: true });
  } catch {
    console.error('Omnisend contact submission failed.');
    return res.status(502).json({ error: SUBMISSION_ERROR });
  }
}
