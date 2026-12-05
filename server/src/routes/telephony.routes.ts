import { Router, Request, Response } from 'express';
import twilio from 'twilio';
import { telephonyService } from '../services/telephony.js';
import { translationService } from '../services/translation.js';
import { authenticate, requireRole } from '../middleware/auth.js';
import { prisma } from '../db.js';
import { callIntelligenceService } from '../services/callIntelligence.js';
import { telephonyLimiter } from '../middleware/rateLimiter.js';
import { telephonyMediaStreamService } from '../services/telephonyMediaStream.service.js';
import {
  validateAndNormalizeIndianPhone,
  validateAndNormalizePhoneNumber,
  maskPhoneNumber,
  AUTHORIZED_TEST_NUMBERS,
  isNumberInTestAllowlist
} from '../utils/phoneValidation.js';

const router = Router();

/**
 * Validates incoming webhooks from Twilio using HMAC-SHA1 signature verification.
 * In production: strictly enforces valid X-Twilio-Signature.
 * In development: enforces signature if provided or if TWILIO_AUTH_TOKEN is configured.
 */
export function validateTwilioWebhook(req: Request, res: Response, next: Function) {
  const authToken = process.env.TWILIO_AUTH_TOKEN?.trim();
  const signature = (req.headers['x-twilio-signature'] as string) || '';
  const isProd = process.env.NODE_ENV === 'production';

  // In production without auth token, fail closed
  if (isProd && !authToken) {
    console.error('[SECURITY ERROR] Inbound Twilio webhook rejected: TWILIO_AUTH_TOKEN is not configured in production.');
    res.status(403).type('text/plain').send('Forbidden: Insecure webhook configuration.');
    return;
  }

  // If signature is provided or if in production, perform cryptographic verification
  if (signature || isProd) {
    if (!signature) {
      console.warn(`[Telephony Webhook] Missing X-Twilio-Signature on ${req.originalUrl}`);
      res.status(403).type('text/plain').send('Forbidden: Missing Twilio webhook signature.');
      return;
    }

    if (!authToken) {
      console.warn('[Telephony Webhook] Cannot verify signature: TWILIO_AUTH_TOKEN missing.');
      res.status(403).type('text/plain').send('Forbidden: Twilio Auth Token not configured.');
      return;
    }

    const protocol = (req.headers['x-forwarded-proto'] as string) || req.protocol || 'http';
    const host = (req.headers['x-forwarded-host'] as string) || req.get('host') || 'localhost:5000';
    const fullUrl = `${protocol}://${host}${req.originalUrl}`;

    const params = req.body || {};
    const isValid = twilio.validateRequest(authToken, signature, fullUrl, params);

    if (!isValid) {
      const externalBase = process.env.NGROK_URL || process.env.PUBLIC_BASE_URL || process.env.PUBLIC_URL || process.env.WEBHOOK_URL;
      let validWithExternal = false;
      if (externalBase) {
        const altUrl = `${externalBase.replace(/\/$/, '')}${req.originalUrl}`;
        validWithExternal = twilio.validateRequest(authToken, signature, altUrl, params);
      }

      if (!validWithExternal) {
        console.warn(`[SECURITY WARNING] Rejected invalid Twilio webhook signature for URL: ${fullUrl}`);
        res.status(403).type('text/plain').send('Forbidden: Invalid Twilio webhook signature.');
        return;
      }
    }
  }

  next();
}

/**
 * Validates callback parameters to prevent unauthorized or corrupted status updates.
 */
export function validateCallbackParams(req: Request, res: Response, next: Function) {
  const { CallSid, CallStatus } = req.body;

  if (CallSid && (typeof CallSid !== 'string' || !/^[a-zA-Z0-9_\-]{10,64}$/.test(CallSid))) {
    res.status(400).type('text/plain').send('Bad Request: Invalid CallSid format.');
    return;
  }

  if (CallStatus) {
    const validStatuses = new Set([
      'queued', 'initiated', 'ringing', 'in-progress', 'answered', 'completed', 'busy', 'failed', 'no-answer', 'canceled'
    ]);
    if (!validStatuses.has(String(CallStatus).toLowerCase())) {
      res.status(400).type('text/plain').send('Bad Request: Invalid CallStatus value.');
      return;
    }
  }

  next();
}

// 1. Get Telephony Provider Configuration Status & Full Provider Catalog
router.get('/status', authenticate, (req: Request, res: Response) => {
  const status = telephonyService.getStatus();
  res.json(status);
});

router.get('/providers', authenticate, (req: Request, res: Response) => {
  res.json(telephonyService.getAllProvidersStatus());
});

router.post('/provider', authenticate, requireRole(['agent', 'admin']), (req: Request, res: Response) => {
  const requested = String(req.body?.provider || '').trim().toLowerCase();
  if (!['plivo', 'exotel', 'twilio', 'mock'].includes(requested)) {
    res.status(400).json({ success: false, error: 'Unsupported provider. Choose plivo, exotel, twilio, or mock.' });
    return;
  }
  telephonyService.setProvider(requested as 'plivo' | 'exotel' | 'twilio' | 'mock');
  res.json({
    success: true,
    ...telephonyService.getAllProvidersStatus()
  });
});

router.get('/cost-estimate', authenticate, (req: Request, res: Response) => {
  const provider = String(req.query.provider || telephonyService.getProvider().name);
  const durationSeconds = Math.max(0, Number(req.query.durationSeconds || 60));
  res.json(telephonyService.estimateCallCostInr(provider, durationSeconds));
});

// 1a. Get Controlled Demonstration Test Numbers Allowlist
router.get('/allowlist', authenticate, (req: Request, res: Response) => {
  const enforceAllowlist = process.env.TELEPHONY_ENFORCE_ALLOWLIST === 'true';
  const maskedList = AUTHORIZED_TEST_NUMBERS.map(num => ({
    rawE164: num,
    masked: maskPhoneNumber(num)
  }));

  res.json({
    enforceAllowlist,
    allowedNumbers: maskedList,
    message: 'Authorized demonstration test lines for controlled PSTN calling evaluation.'
  });
});

// 1b. Real Outbound PSTN Mobile Calling Endpoint
router.post('/outbound-call', telephonyLimiter, authenticate, requireRole(['agent', 'admin']), async (req: Request, res: Response) => {
  try {
    const { customerPhone, customerName, agentPhoneOrClient } = req.body;

    if (!customerPhone) {
      res.status(400).json({ success: false, error: 'Customer phone number is required.' });
      return;
    }

    const io = req.app.get('io');
    const protocol = (req.headers['x-forwarded-proto'] as string) || req.protocol || 'http';
    const host = (req.headers['x-forwarded-host'] as string) || req.get('host') || 'localhost:5000';
    const callbackBaseUrl = `${protocol}://${host}`;

    const result = await telephonyService.initiateOutboundPstnCall({
      destinationNumber: customerPhone,
      customerName,
      agentId: req.user!.id,
      agentName: req.user!.name,
      agentPhoneOrClient,
      callbackBaseUrl,
      io
    });

    if (!result.success) {
      res.status(400).json(result);
      return;
    }

    res.json(result);
  } catch (err: any) {
    console.error('[Telephony Outbound Call Error]', err);
    res.status(500).json({ success: false, error: err.message || 'Failed to initiate outbound PSTN call.' });
  }
});

// 1c. Immediate Call Termination Endpoint
router.post('/terminate-call', authenticate, requireRole(['agent', 'admin', 'customer']), async (req: Request, res: Response) => {
  try {
    const { callId } = req.body;
    if (!callId) {
      res.status(400).json({ success: false, error: 'Call ID or providerCallSid is required.' });
      return;
    }

    const io = req.app.get('io');
    const result = await telephonyService.terminateCall(callId, io);
    res.json(result);
  } catch (err: any) {
    console.error('[Telephony Terminate Error]', err);
    res.status(500).json({ success: false, error: err.message || 'Failed to terminate call.' });
  }
});

// 1d. Exotel & Plivo Call Status Webhooks
router.all('/webhook/exotel', async (req: Request, res: Response) => {
  try {
    const exotel = telephonyService.getExotelProvider();
    if (!exotel.validateWebhookSignature(req)) {
      console.warn('[Exotel Webhook] Invalid webhook signature detected.');
      res.status(403).send('Forbidden');
      return;
    }

    const io = req.app.get('io');
    const payload = { ...req.query, ...req.body };
    await telephonyService.handleCallStatusWebhook(payload, io, 'exotel');

    res.type('text/plain').send('OK');
  } catch (err: any) {
    console.error('[Exotel Webhook Error]', err);
    res.status(500).send('Error');
  }
});

router.all('/webhook/plivo', async (req: Request, res: Response) => {
  try {
    const plivo = telephonyService.getPlivoProvider();
    if (!plivo.validateWebhookSignature(req)) {
      console.warn('[Plivo Webhook] Invalid webhook signature detected.');
      res.status(403).send('Forbidden');
      return;
    }

    const io = req.app.get('io');
    const payload = { ...req.query, ...req.body };
    await telephonyService.handleCallStatusWebhook(payload, io, 'plivo');

    res.type('text/plain').send('OK');
  } catch (err: any) {
    console.error('[Plivo Webhook Error]', err);
    res.status(500).send('Error');
  }
});

router.all('/plivo/answer', async (req: Request, res: Response) => {
  try {
    let callId = (req.query.callId as string) || (req.body?.callId as string) || '';
    const lang = (req.query.lang as string) || (req.body?.lang as string) || 'tanglish';
    let name = (req.query.name as string) || (req.body?.name as string) || 'Customer';
    const providerCallSid = (req.body?.CallUUID || req.query.CallUUID || '') as string;
    const fromPhone = (req.body?.From || req.query.From || '') as string;

    // Inbound +91 SIM call directly to Plivo number (no pre-registered outbound callId)
    if (!callId) {
      callId = `pstn_in_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
      name = fromPhone ? `Caller (${maskPhoneNumber(fromPhone)})` : 'Inbound +91 Caller';
      await prisma.callRecord.create({
        data: {
          callId,
          providerCallSid: providerCallSid || callId,
          customerName: name,
          customerPhone: fromPhone || null,
          agentName: 'KAIRA AI',
          type: 'ai_voice',
          direction: 'incoming',
          status: 'active',
          language: lang,
          startTime: new Date(),
          providerName: 'plivo'
        }
      }).catch((e) => console.warn('[Plivo Inbound] CallRecord warning:', e));

      const io = req.app.get('io');
      if (io) {
        io.to('role:agent').to('role:admin').emit('call:status_changed', {
          callId,
          status: 'active',
          direction: 'incoming',
          type: 'ai_voice',
          providerName: 'plivo',
          customerName: name,
          customerPhone: fromPhone ? maskPhoneNumber(fromPhone) : 'Inbound +91',
          language: lang
        });
      }
    }

    const publicBase = (process.env.NGROK_URL || process.env.PUBLIC_BASE_URL || process.env.PUBLIC_URL || process.env.WEBHOOK_URL || '').trim();
    let wsUrl = '';
    if (publicBase) {
      wsUrl = publicBase.replace(/^http:\/\//i, 'ws://').replace(/^https:\/\//i, 'wss://').replace(/\/$/, '') + '/media-stream';
    } else {
      const host = (req.headers['x-forwarded-host'] as string) || req.get('host') || 'localhost:5000';
      const isHttps = (req.headers['x-forwarded-proto'] as string) === 'https' || req.secure;
      wsUrl = `${isHttps ? 'wss' : 'ws'}://${host}/media-stream`;
    }

    const baseHttp = publicBase || `${(req.headers['x-forwarded-proto'] as string) || req.protocol || 'http'}://${(req.headers['x-forwarded-host'] as string) || req.get('host') || 'localhost:5000'}`;
    const statusCallbackUrl = `${baseHttp.replace(/\/$/, '')}/api/telephony/webhook/plivo`;

    const xml = telephonyService.getPlivoProvider().generateStreamAnswerXml({
      wsUrl,
      callId,
      language: lang,
      customerName: name,
      statusCallbackUrl
    });

    res.type('text/xml').send(xml);
  } catch (err: any) {
    console.error('[Plivo Answer Error]', err);
    res.type('text/xml').send('<Response><Speak>Welcome to Kaira Technologies Kovilpatti.</Speak></Response>');
  }
});

// Unified Inbound +91 Answer Webhook (Twilio / Exotel / Plivo) -> Routes straight to the same AI Media Stream
router.all('/inbound/answer', async (req: Request, res: Response) => {
  try {
    const providerParam = String(req.query.provider || req.body?.provider || (req.body?.CallUUID ? 'plivo' : 'twilio')).toLowerCase();
    const lang = String(req.query.lang || req.body?.lang || 'tanglish');
    const fromPhone = String(req.body?.From || req.query.From || '');
    const providerSid = String(req.body?.CallSid || req.body?.CallUUID || req.query.CallSid || '');
    const callId = `pstn_in_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    const callerLabel = fromPhone ? `Caller (${maskPhoneNumber(fromPhone)})` : 'Inbound +91 Caller';

    await prisma.callRecord.create({
      data: {
        callId,
        providerCallSid: providerSid || callId,
        customerName: callerLabel,
        customerPhone: fromPhone || null,
        agentName: 'KAIRA AI',
        type: 'ai_voice',
        direction: 'incoming',
        status: 'active',
        language: lang,
        startTime: new Date(),
        providerName: providerParam
      }
    }).catch(() => {});

    const publicBase = (process.env.NGROK_URL || process.env.PUBLIC_BASE_URL || process.env.PUBLIC_URL || process.env.WEBHOOK_URL || '').trim();
    const host = (req.headers['x-forwarded-host'] as string) || req.get('host') || 'localhost:5000';
    const isHttps = (req.headers['x-forwarded-proto'] as string) === 'https' || req.secure;
    const wsUrl = publicBase
      ? publicBase.replace(/^http:\/\//i, 'ws://').replace(/^https:\/\//i, 'wss://').replace(/\/$/, '') + '/media-stream'
      : `${isHttps ? 'wss' : 'ws'}://${host}/media-stream`;

    if (providerParam === 'plivo') {
      const xml = telephonyService.getPlivoProvider().generateStreamAnswerXml({
        wsUrl,
        callId,
        language: lang,
        customerName: callerLabel
      });
      res.type('text/xml').send(xml);
      return;
    }

    const voiceResponse = new twilio.twiml.VoiceResponse();
    const connect = voiceResponse.connect();
    const stream = connect.stream({ url: `${wsUrl}?provider=${encodeURIComponent(providerParam)}` });
    stream.parameter({ name: 'provider', value: providerParam });
    stream.parameter({ name: 'callId', value: callId });
    stream.parameter({ name: 'language', value: lang });
    stream.parameter({ name: 'customerName', value: callerLabel });
    res.type('text/xml').send(voiceResponse.toString());
  } catch (err: any) {
    console.error('[Inbound Answer Error]', err);
    res.type('text/xml').send('<Response><Say>Welcome to Kaira Technologies Kovilpatti.</Say></Response>');
  }
});

// 1b. Retrieve Dynamic WebRTC ICE / TURN Servers
router.get('/ice-servers', async (req: Request, res: Response) => {
  const customTurn = process.env.TURN_SERVER_URL?.trim();

  const defaultStunServers = [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' }
  ];

  // 1. If Twilio client is configured, generate dynamic Twilio Network Traversal (TURN) credentials
  if (telephonyService.isConfigured() && (telephonyService as any).twilioClient) {
    try {
      const token = await (telephonyService as any).twilioClient.tokens.create();
      if (token && token.iceServers) {
        return res.json({
          iceServers: token.iceServers,
          turnAvailable: true,
          provider: 'twilio_nts'
        });
      }
    } catch (err: any) {
      console.warn('[WebRTC] Failed to generate Twilio NTS ICE servers:', err.message);
    }
  }

  // 2. If custom TURN server is specified in environment
  if (customTurn) {
    const urls = customTurn.includes(',')
      ? customTurn.split(',').map(u => u.trim()).filter(Boolean)
      : customTurn;

    const turnEntry: any = { urls };
    if (process.env.TURN_USERNAME?.trim()) turnEntry.username = process.env.TURN_USERNAME.trim();
    if (process.env.TURN_CREDENTIAL?.trim()) turnEntry.credential = process.env.TURN_CREDENTIAL.trim();

    return res.json({
      iceServers: [...defaultStunServers, turnEntry],
      turnAvailable: true,
      provider: 'custom_turn'
    });
  }

  // 3. Fallback: Google STUN servers only
  res.json({
    iceServers: defaultStunServers,
    turnAvailable: false,
    provider: 'stun_only',
    message: 'STUN-only active. Behind Symmetric NAT or strict mobile cellular networks, a TURN relay is required.'
  });
});

// 1c. Diagnostic endpoint to test and validate TURN configuration (Admin Protected)
router.get('/turn-diagnostic', authenticate, requireRole(['admin']), async (req: Request, res: Response) => {
  const customTurn = process.env.TURN_SERVER_URL?.trim();
  const username = process.env.TURN_USERNAME?.trim();
  const credential = process.env.TURN_CREDENTIAL?.trim();

  res.json({
    turnServerConfigured: !!customTurn,
    turnServerUrl: customTurn || null,
    hasUsername: !!username,
    hasCredential: !!credential,
    twilioConfigured: telephonyService.isConfigured(),
    message: customTurn
      ? 'Custom TURN credentials active in environment.'
      : (telephonyService.isConfigured() ? 'Twilio NTS active.' : 'STUN-only. No TURN relay credentials configured.')
  });
});

// 2. Generate Twilio Voice SDK Access Token for Browser Client
router.get('/token', authenticate, requireRole(['agent', 'admin']), (req: Request, res: Response) => {
  try {
    const identity = `agent_${req.user!.id}_${Date.now()}`;
    const token = telephonyService.generateVoiceToken(identity);

    res.json({
      success: true,
      token,
      identity,
      callerId: process.env.TWILIO_CALLER_ID
    });
  } catch (err: any) {
    console.error('[Telephony] Error generating voice token:', err);
    res.status(500).json({
      success: false,
      error: err.message || 'Failed to generate voice access token.'
    });
  }
});

// 3. Twilio TwiML Webhook – Called when Agent Browser Dials Customer Phone
router.post('/voice', validateTwilioWebhook, async (req: Request, res: Response) => {
  try {
    const { To, From, CallSid, agentId } = req.body;
    console.log(`[Telephony Webhook: Voice] Outbound call from Agent ${From} to ${To} (CallSid: ${CallSid})`);

    const cleanPhone = (To || '').trim();

    // 1. Idempotency Check: Check if this CallSid already exists or if pre-registered
    let existingCall = null;
    if (CallSid) {
      existingCall = await prisma.callRecord.findUnique({
        where: { providerCallSid: CallSid }
      });
    }

    if (!existingCall && cleanPhone) {
      // Check if this call was pre-registered in the last 60 seconds
      existingCall = await prisma.callRecord.findFirst({
        where: {
          customerPhone: cleanPhone,
          status: { in: ['active', 'ringing', 'initiated'] },
          direction: 'outgoing',
          startTime: { gte: new Date(Date.now() - 60000) }
        },
        orderBy: { startTime: 'desc' }
      });
    }

    let callRecordId = '';
    let callId = '';

    if (existingCall) {
      // Update existing record rather than creating a duplicate
      const updated = await prisma.callRecord.update({
        where: { id: existingCall.id },
        data: {
          providerCallSid: CallSid || existingCall.providerCallSid,
          status: 'ringing'
        }
      });
      callRecordId = updated.id;
      callId = updated.callId;
      console.log(`[Telephony Webhook: Voice] Linked CallSid ${CallSid} to existing CallRecord ${callId}`);
    } else {
      // Look up customer by phone number
      const customer = await prisma.user.findFirst({
        where: {
          role: 'customer',
          phone: cleanPhone
        }
      });

      callId = 'call_pstn_' + Date.now() + '_' + Math.random().toString(36).substring(2, 7);

      const newCall = await prisma.callRecord.create({
        data: {
          callId,
          providerCallSid: CallSid || callId,
          providerName: 'twilio',
          customerId: customer ? customer.id : null,
          customerName: customer ? customer.name : `Mobile Customer (${cleanPhone})`,
          customerPhone: cleanPhone,
          agentId: agentId || null,
          type: 'agent_voice',
          direction: 'outgoing',
          status: 'ringing',
          startTime: new Date()
        }
      });
      callRecordId = newCall.id;
    }

    // Notify connected clients via Socket.IO
    const io = req.app.get('io');
    if (io) {
      io.to('role:agent').to('role:admin').emit('call:status_changed', {
        callId,
        status: 'ringing'
      });
    }

    // Generate TwiML to dial the customer's real mobile phone
    const twiml = telephonyService.generateTwiML(cleanPhone);
    res.type('text/xml');
    res.send(twiml);
  } catch (err: any) {
    console.error('[Telephony Voice] Error generating TwiML:', err);
    res.type('text/xml');
    res.send('<Response><Say>An error occurred connecting your call.</Say></Response>');
  }
});

// 4. Twilio Status Callback Webhook – Authoritative Call Lifecycle Tracker
router.post('/status-callback', validateTwilioWebhook, validateCallbackParams, async (req: Request, res: Response) => {
  try {
    const io = req.app.get('io');
    await telephonyService.handleCallStatusWebhook(req.body, io);
    res.type('text/xml');
    res.send('<Response/>');
  } catch (err: any) {
    console.error('[Telephony Webhook: Status] Error:', err);
    res.status(500).send('Error');
  }
});

// 4A. Voice AI Outbound Telephone Call
router.post('/ai-call', telephonyLimiter, authenticate, requireRole(['agent', 'admin']), async (req: Request, res: Response) => {
  try {
    const { customerId, customerName, customerPhone, language } = req.body;
    if (!customerPhone) {
      res.status(400).json({ error: 'Customer phone number is required.' });
      return;
    }

    const cleanPhone = customerPhone.trim();
    const callLang = language || 'en';
    const callId = 'pstn_ai_' + Date.now() + '_' + Math.random().toString(36).substring(2, 7);

    const callRecord = await prisma.callRecord.create({
      data: {
        callId,
        providerCallSid: callId,
        customerId: customerId || null,
        customerName: customerName || 'Mobile Customer',
        customerPhone: cleanPhone,
        agentId: req.user!.id,
        agentName: req.user!.name,
        type: 'ai_voice',
        direction: 'outgoing',
        status: 'ringing',
        language: callLang,
        startTime: new Date(),
        providerName: 'twilio'
      }
    });

    const io = req.app.get('io');
    if (io) {
      io.to('role:agent').to('role:admin').emit('call:status_changed', {
        callId,
        status: 'ringing'
      });
    }

    const baseUrl = `${req.protocol}://${req.get('host')}`;
    const result = await telephonyService.initiateOutboundAiCall(cleanPhone, customerName || 'Customer', callLang, baseUrl);

    if (result.success && result.callSid) {
      await prisma.callRecord.update({
        where: { id: callRecord.id },
        data: { providerCallSid: result.callSid }
      });
    }

    res.json({
      success: true,
      callId,
      callRecord,
      telephonyResult: result
    });
  } catch (err: any) {
    console.error('[AI Telephony Call Error]', err);
    res.status(500).json({ error: err.message || 'Failed to initiate outbound AI phone call.' });
  }
});

// 4A-1. Dedicated High-Performance Outbound AI Calling API with Twilio Bidirectional Media Streams
router.post('/outbound-ai-call', telephonyLimiter, authenticate, requireRole(['agent', 'admin', 'customer']), async (req: Request, res: Response) => {
  try {
    const { customerId, customerName, customerPhone, countryCode, language, provider: requestedProviderName } = req.body;
    const effectiveCustomerId = req.user?.role === 'customer' ? req.user.id : (customerId || null);
    const effectiveCustomerName = req.user?.role === 'customer' ? (req.user.name || customerName || 'Valued Customer') : (customerName || 'Customer');
    if (!customerPhone) {
      res.status(400).json({ success: false, error: 'Customer phone number is required.' });
      return;
    }

    const selectedProvider = telephonyService.getProviderByName(requestedProviderName);
    const providerName = selectedProvider.name;

    // 1. Validate and normalize phone number (supports Indian +91 and international E.164)
    const validation = validateAndNormalizePhoneNumber(customerPhone, countryCode);
    if (!validation.isValid || !validation.normalizedNumber) {
      res.status(400).json({ success: false, error: validation.error || 'Invalid phone number.' });
      return;
    }

    const normalizedNumber = validation.normalizedNumber;
    const maskedNumber = validation.maskedNumber || maskPhoneNumber(normalizedNumber);

    // 2. Allowlist check if enabled
    const enforceAllowlist = process.env.TELEPHONY_ENFORCE_ALLOWLIST === 'true';
    if (enforceAllowlist && !isNumberInTestAllowlist(normalizedNumber)) {
      res.status(403).json({
        success: false,
        error: `Safety Guard: Phone ${maskedNumber} is not in the authorized test allowlist. Authorized numbers: ${AUTHORIZED_TEST_NUMBERS.map(n => maskPhoneNumber(n)).join(', ')}`
      });
      return;
    }

    const callLang = language === 'ta' ? 'ta' : language === 'tanglish' ? 'tanglish' : 'en';
    const callId = 'pstn_ai_' + Date.now() + '_' + Math.random().toString(36).substring(2, 7);

    // 3. Create CallRecord in Database with initial status "initiated"
    const callRecord = await prisma.callRecord.create({
      data: {
        callId,
        providerCallSid: callId,
        customerId: effectiveCustomerId,
        customerName: effectiveCustomerName || `Customer (${maskedNumber})`,
        customerPhone: normalizedNumber,
        agentId: req.user!.role === 'customer' ? null : req.user!.id,
        agentName: req.user!.role === 'customer' ? 'KAIRA AI' : req.user!.name,
        type: 'ai_voice',
        direction: 'outgoing',
        status: 'initiated',
        language: callLang,
        startTime: new Date(),
        providerName
      }
    });

    const io = req.app.get('io');
    if (io) {
      io.to('role:agent').to('role:admin').emit('call:status_changed', {
        callId,
        status: 'initiated',
        direction: 'outgoing',
        type: 'ai_voice',
        providerName,
        customerName: callRecord.customerName,
        customerPhone: maskedNumber,
        language: callLang
      });
    }

    const protocol = (req.headers['x-forwarded-proto'] as string) || req.protocol || 'http';
    const host = (req.headers['x-forwarded-host'] as string) || req.get('host') || 'localhost:5000';
    const publicBase = (process.env.NGROK_URL || process.env.PUBLIC_BASE_URL || process.env.PUBLIC_URL || process.env.WEBHOOK_URL || '').trim();
    const externalBase = (publicBase || `${protocol}://${host}`).replace(/\/$/, '');

    // Route through Plivo / Exotel / Mock when selected instead of Twilio-only
    if (providerName !== 'twilio') {
      const providerResult = await selectedProvider.initiateOutboundCall({
        destinationNumber: normalizedNumber,
        customerName: effectiveCustomerName,
        agentId: req.user!.id,
        agentName: req.user!.name,
        callbackBaseUrl: externalBase,
        customData: {
          callId,
          language: callLang,
          answerUrl:
            providerName === 'plivo'
              ? `${externalBase}/api/telephony/plivo/answer?callId=${encodeURIComponent(callId)}&lang=${encodeURIComponent(callLang)}&name=${encodeURIComponent(effectiveCustomerName)}`
              : undefined
        }
      });

      if (!providerResult.success) {
        await prisma.callRecord.update({
          where: { id: callRecord.id },
          data: {
            status: 'failed',
            failureReason: providerResult.error || `${providerName} dispatch failed`,
            endTime: new Date()
          }
        });
        if (io) {
          const failEvent = { callId, status: 'failed', error: providerResult.error };
          io.to('role:agent').to('role:admin').emit('call:status_changed', failEvent);
          if (effectiveCustomerId) io.to(`user:${effectiveCustomerId}`).emit('call:status_changed', failEvent);
        }
        res.status(400).json({
          success: false,
          callId,
          providerName,
          status: 'failed',
          error: providerResult.error,
          configured: selectedProvider.isConfigured(),
          pricing: selectedProvider.getStatus().pricing
        });
        return;
      }

      await prisma.callRecord.update({
        where: { id: callRecord.id },
        data: {
          providerCallSid: providerResult.providerCallId || callId,
          status: 'ringing'
        }
      });

      if (io) {
        const ringEvent = {
          callId,
          status: 'ringing',
          direction: 'outgoing',
          type: 'ai_voice',
          providerName,
          providerCallSid: providerResult.providerCallId,
          customerName: effectiveCustomerName,
          customerPhone: maskedNumber,
          language: callLang
        };
        io.to('role:agent').to('role:admin').emit('call:status_changed', ringEvent);
        if (effectiveCustomerId) io.to(`user:${effectiveCustomerId}`).emit('call:status_changed', ringEvent);
      }

      res.json({
        success: true,
        callId,
        providerName,
        providerCallSid: providerResult.providerCallId,
        customerPhone: maskedNumber,
        customerName: effectiveCustomerName,
        status: 'ringing',
        language: callLang,
        dispatched: true,
        pricing: selectedProvider.getStatus().pricing,
        message: `Outbound AI call initiated via ${selectedProvider.displayName} (Call ID: ${providerResult.providerCallId}).`
      });
      return;
    }

    // 4. Dial customer via Twilio Calls REST API
    const accountSid = process.env.TWILIO_ACCOUNT_SID?.trim();
    const authToken = process.env.TWILIO_AUTH_TOKEN?.trim();
    const callerId = process.env.TWILIO_CALLER_ID?.trim() || process.env.TWILIO_PHONE_NUMBER?.trim();

    // Check Twilio credentials strictly - No mock or fake successful call simulation
    if (!accountSid || !authToken || !callerId || accountSid.includes('your_') || authToken.includes('your_')) {
      const missingConfigMsg = 'Twilio Voice credentials are not configured in server/.env. To place real telephone calls, please set TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, and TWILIO_CALLER_ID.';
      console.warn(`[Outbound AI Call] Rejected call to ${maskedNumber}: ${missingConfigMsg}`);

      await prisma.callRecord.update({
        where: { id: callRecord.id },
        data: {
          status: 'failed',
          failureReason: missingConfigMsg,
          endTime: new Date()
        }
      });

      if (io) {
        io.to('role:agent').to('role:admin').emit('call:status_changed', {
          callId,
          status: 'failed',
          error: missingConfigMsg
        });
        if (effectiveCustomerId) {
          io.to(`user:${effectiveCustomerId}`).emit('call:status_changed', {
            callId,
            status: 'failed',
            error: missingConfigMsg
          });
        }
      }

      res.status(400).json({
        success: false,
        callId,
        status: 'failed',
        error: missingConfigMsg,
        configured: false
      });
      return;
    }

    try {
      const client = twilio(accountSid, authToken);
      const protocol = (req.headers['x-forwarded-proto'] as string) || req.protocol || 'http';
      const host = (req.headers['x-forwarded-host'] as string) || req.get('host') || 'localhost:5000';
      const publicBase = (process.env.NGROK_URL || process.env.PUBLIC_BASE_URL || process.env.PUBLIC_URL || process.env.WEBHOOK_URL || '').trim();
      const externalBase = publicBase || `${protocol}://${host}`;

      if (externalBase.includes('localhost') || externalBase.includes('127.0.0.1')) {
        console.warn(`[Outbound AI Call] Webhook URL is localhost (${externalBase}). Note that Twilio cloud requires a public HTTPS tunnel (NGROK_URL) to deliver webhooks.`);
      }

      const twimlUrl = `${externalBase.replace(/\/$/, '')}/api/telephony/twiml/outbound-stream?callId=${encodeURIComponent(callId)}&lang=${encodeURIComponent(callLang)}&name=${encodeURIComponent(effectiveCustomerName)}`;
      const statusCallbackUrl = `${externalBase.replace(/\/$/, '')}/api/telephony/status-callback`;

      const twilioCall = await client.calls.create({
        to: normalizedNumber,
        from: callerId,
        url: twimlUrl,
        statusCallback: statusCallbackUrl,
        statusCallbackEvent: ['initiated', 'ringing', 'answered', 'completed'],
        statusCallbackMethod: 'POST'
      });

      await prisma.callRecord.update({
        where: { id: callRecord.id },
        data: {
          providerCallSid: twilioCall.sid,
          status: 'ringing'
        }
      });

      if (io) {
        const ringingEvent = {
          callId,
          status: 'ringing',
          direction: 'outgoing',
          type: 'ai_voice',
          providerCallSid: twilioCall.sid,
          customerName: effectiveCustomerName,
          customerPhone: maskedNumber,
          language: callLang
        };
        io.to('role:agent').to('role:admin').emit('call:status_changed', ringingEvent);
        if (effectiveCustomerId) {
          io.to(`user:${effectiveCustomerId}`).emit('call:status_changed', ringingEvent);
        }
      }

      console.log(`[Outbound AI Call] Dispatched Twilio call ${twilioCall.sid} to ${maskedNumber} (Caller ID: ${callerId})`);

      res.json({
        success: true,
        callId,
        providerCallSid: twilioCall.sid,
        customerPhone: maskedNumber,
        customerName: effectiveCustomerName,
        status: 'ringing',
        language: callLang,
        dispatched: true,
        message: `Outbound AI call initiated via Twilio (Call SID: ${twilioCall.sid}). Ringing customer mobile phone.`
      });
    } catch (twilioErr: any) {
      console.error(`[Outbound AI Call] Twilio dispatch error (Code ${twilioErr?.code || 'N/A'}): ${twilioErr?.message || 'Call failed'}`);

      let userFriendlyError = twilioErr.message || 'Twilio call failed.';
      if (twilioErr.code === 21215) {
        userFriendlyError = `Twilio Trial Limitation: Destination number ${maskedNumber} is not verified. In Twilio Trial accounts, verify this phone number in Twilio Console under Phone Numbers > Verified Caller IDs before calling.`;
      } else if (twilioErr.code === 21210) {
        userFriendlyError = `Twilio Geo-Permissions: Calling to country (${countryCode}) is disabled. Enable this destination country in Twilio Console > Voice > Settings > Geo Permissions.`;
      } else if (twilioErr.code === 21212) {
        userFriendlyError = `Twilio Caller ID Error: Configured caller ID ${callerId} is not a verified Twilio number on your account.`;
      } else if (twilioErr.code === 20003) {
        userFriendlyError = `Twilio Authentication Error: TWILIO_ACCOUNT_SID or TWILIO_AUTH_TOKEN is invalid.`;
      } else if (twilioErr.code === 11200 || twilioErr.code === 21205) {
        userFriendlyError = `Twilio Webhook Error: Webhook URL could not be retrieved by Twilio. Ensure NGROK_URL in server/.env is a live public HTTPS URL.`;
      }

      await prisma.callRecord.update({
        where: { id: callRecord.id },
        data: {
          status: 'failed',
          failureReason: userFriendlyError,
          endTime: new Date()
        }
      });

      if (io) {
        const failEvent = {
          callId,
          status: 'failed',
          error: userFriendlyError
        };
        io.to('role:agent').to('role:admin').emit('call:status_changed', failEvent);
        if (effectiveCustomerId) {
          io.to(`user:${effectiveCustomerId}`).emit('call:status_changed', failEvent);
        }
      }

      res.status(400).json({
        success: false,
        callId,
        status: 'failed',
        error: userFriendlyError,
        twilioCode: twilioErr.code
      });
    }
  } catch (err: any) {
    console.error('[Outbound AI Call Error]', err);
    res.status(500).json({ success: false, error: err.message || 'Failed to initiate outbound AI call.' });
  }
});

// 4A-2. Twilio TwiML Outbound Stream Generator (<Connect><Stream>)
router.all('/twiml/outbound-stream', (req: Request, res: Response) => {
  const callId = (req.query.callId as string) || (req.body?.callId as string) || `pstn_${Date.now()}`;
  const lang = (req.query.lang as string) || (req.body?.lang as string) || 'en';
  const name = (req.query.name as string) || (req.body?.name as string) || 'Customer';

  const publicBase = (process.env.NGROK_URL || process.env.PUBLIC_BASE_URL || process.env.PUBLIC_URL || process.env.WEBHOOK_URL || '').trim();
  let wsUrl = '';
  if (publicBase) {
    wsUrl = publicBase.replace(/^http:\/\//i, 'ws://').replace(/^https:\/\//i, 'wss://').replace(/\/$/, '') + '/media-stream';
  } else {
    const host = (req.headers['x-forwarded-host'] as string) || req.get('host') || 'localhost:5000';
    const isHttps = (req.headers['x-forwarded-proto'] as string) === 'https' || req.secure;
    const proto = isHttps ? 'wss' : 'ws';
    wsUrl = `${proto}://${host}/media-stream`;
  }

  const voiceResponse = new twilio.twiml.VoiceResponse();
  const connect = voiceResponse.connect();
  const stream = connect.stream({
    url: wsUrl
  });

  stream.parameter({ name: 'callId', value: callId });
  stream.parameter({ name: 'language', value: lang });
  stream.parameter({ name: 'customerName', value: name });

  res.type('text/xml');
  res.send(voiceResponse.toString());
});

// 4A-3. Live Human Agent Takeover Endpoint
router.post('/takeover-call', authenticate, requireRole(['agent', 'admin']), async (req: Request, res: Response) => {
  try {
    const { callId } = req.body;
    if (!callId) {
      res.status(400).json({ success: false, error: 'Call ID is required.' });
      return;
    }

    const callRecord = await prisma.callRecord.findFirst({
      where: {
        OR: [
          { callId },
          { providerCallSid: callId }
        ]
      }
    });

    if (!callRecord) {
      res.status(404).json({ success: false, error: 'Call record not found.' });
      return;
    }

    const io = req.app.get('io');
    if (io) {
      io.to('role:agent').to('role:admin').emit('call:ai_silenced', {
        callId: callRecord.callId,
        speakerType: 'human_specialist',
        adminName: req.user!.name
      });
      io.to('role:agent').to('role:admin').emit('telephony:agent_takeover', {
        callId: callRecord.callId,
        agentId: req.user!.id,
        agentName: req.user!.name
      });
    }

    await prisma.callTranscript.create({
      data: {
        callRecordId: callRecord.id,
        sender: 'system',
        senderName: 'System',
        text: `Human specialist ${req.user!.name} took over the call.`
      }
    });

    // Pause autonomous AI in active media stream session
    telephonyMediaStreamService.takeoverCall(callRecord.callId, req.user!.id);

    res.json({
      success: true,
      message: `Call ${callRecord.callId} taken over by ${req.user!.name}.`
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message || 'Failed to take over call.' });
  }
});

// 4B. Voice AI Dialogue Entry Point (TwiML)
router.all('/ai-dialogue', validateTwilioWebhook, async (req: Request, res: Response) => {
  try {
    const lang = (req.query.lang as string) || (req.body?.lang as string) || 'en';
    const twiml = await telephonyService.generateAiGreetingTwiML(lang);
    res.type('text/xml');
    res.send(twiml);
  } catch (err: any) {
    console.error('[AI Dialogue Error]', err);
    res.type('text/xml');
    res.send('<Response><Say>Welcome to KAIRA Technologies. Please ask your question.</Say><Gather input="speech" action="/api/telephony/process-speech"/></Response>');
  }
});

// 4C. Real-Time Speech Processing & Grounded Answer Webhook
router.post('/process-speech', validateTwilioWebhook, async (req: Request, res: Response) => {
  try {
    const { SpeechResult, CallSid, From, To } = req.body;
    const queryLang = (req.query.lang as string) || 'en';
    const speech = (SpeechResult || '').trim();

    console.log(`[Telephony Speech] Received speech from ${From} (CallSid: ${CallSid}): "${speech}"`);

    // Find active call record
    let callRecord = await prisma.callRecord.findFirst({
      where: {
        OR: [
          { providerCallSid: CallSid },
          { customerPhone: From },
          { customerPhone: To }
        ]
      },
      orderBy: { startTime: 'desc' }
    });

    const callLang = callRecord?.language || queryLang || 'en';
    const io = req.app.get('io');

    if (!speech) {
      const promptText = callLang === 'ta' ? 'தயவுசெய்து உங்கள் கேள்வியைக் கேளுங்கள்.' :
        callLang === 'te' ? 'దయచేసి మీ ప్రశ్నను అడగండి.' :
          callLang === 'ml' ? 'ദയവായി നിങ്ങളുടെ ചോദ്യം ചോദിക്കുക.' :
            callLang === 'hi' ? 'कृपया अपना प्रश्न पूछें।' :
              'Please state your question.';

      const twiml = telephonyService.generateAiResponseTwiML(promptText, callLang, false);
      res.type('text/xml');
      res.send(twiml);
      return;
    }

    // 1. Broadcast customer speech transcript immediately via Socket.io
    if (callRecord) {
      await prisma.callTranscript.create({
        data: {
          callRecordId: callRecord.id,
          sender: 'customer',
          senderName: callRecord.customerName,
          text: speech,
          language: callLang
        }
      });
    }

    if (io && callRecord) {
      io.to(`call:${callRecord.callId}`).to('role:agent').to('role:admin').emit('call:live_transcript', {
        callId: callRecord.callId,
        sender: 'customer',
        senderName: callRecord.customerName,
        text: speech,
        language: callLang,
        timestamp: new Date()
      });
    }

    // 2. Query approved Knowledge Base strictly
    const aiResult = await translationService.getAiAnswerSuggestion(speech, callLang);

    if (aiResult.isGrounded && aiResult.answer) {
      // Grounded answer found in KB
      if (callRecord) {
        await prisma.callTranscript.create({
          data: {
            callRecordId: callRecord.id,
            sender: 'ai',
            senderName: 'KAIRA AI',
            text: aiResult.answer,
            language: aiResult.language
          }
        });
      }

      if (io && callRecord) {
        io.to(`call:${callRecord.callId}`).to('role:agent').to('role:admin').emit('call:live_transcript', {
          callId: callRecord.callId,
          sender: 'ai',
          senderName: 'KAIRA AI',
          text: aiResult.answer,
          language: aiResult.language,
          timestamp: new Date()
        });
      }

      // Customer hears the AI answer spoken directly through their phone
      const twiml = telephonyService.generateAiResponseTwiML(aiResult.answer, aiResult.language, false);
      res.type('text/xml');
      res.send(twiml);
    } else {
      // Zero Hallucination: Not in KB -> trigger Admin transfer
      console.log(`[Telephony Speech] Query not in approved KB: "${speech}". Escalating to Admin.`);

      if (callRecord) {
        await prisma.callRecord.update({
          where: { id: callRecord.id },
          data: {
            transferred: true,
            transferReason: `Unanswered: "${speech}"`,
            customerQuestion: speech,
            type: 'admin_transfer'
          }
        });

        const transferReq = await prisma.callTransferRequest.create({
          data: {
            callRecordId: callRecord.id,
            customerId: callRecord.customerId,
            customerName: callRecord.customerName,
            customerPhone: callRecord.customerPhone,
            question: speech,
            reason: 'Information unavailable in approved Knowledge Base',
            status: 'ringing'
          }
        });

        if (io) {
          io.to('role:admin').emit('transfer:incoming', {
            transferId: transferReq.id,
            callId: callRecord.callId,
            callRecordId: callRecord.id,
            customerName: callRecord.customerName,
            customerPhone: callRecord.customerPhone,
            question: speech,
            reason: 'Information unavailable in approved Knowledge Base',
            language: callLang,
            createdAt: transferReq.createdAt
          });
        }
      }

      const fallbackText = aiResult.answer || (
        callLang === 'ta' ? 'இதைப் பற்றிய சரிபார்க்கப்பட்ட தகவல் என்னிடம் இல்லை. நிர்வாகியுடன் உங்களை இணைக்கிறேன்.' :
          callLang === 'te' ? 'నా దగ్గర దీని గురించి ధృవీకరించబడిన సమాచారం లేదు. నేను మిమ్మల్ని అడ్మిన్‌తో కనెక్ట్ చేస్తాను.' :
            callLang === 'ml' ? 'ഇതിനെക്കുറിച്ച് സ്ഥിരീകരിച്ച വിവരങ്ങൾ എന്റെ പക്കലില്ല. ഞാൻ നിങ്ങളെ ഒരു അഡ്മിനുമായി ബന്ധിപ്പിക്കാം.' :
              callLang === 'hi' ? 'मेरे पास इसके बारे में सत्यापित जानकारी नहीं है। मैं आपको एडमिन से जोड़ता हूँ।' :
                "I don't have verified information about this. Let me connect you to an Admin."
      );

      const twiml = telephonyService.generateAiResponseTwiML(fallbackText, callLang, true);
      res.type('text/xml');
      res.send(twiml);
    }
  } catch (err: any) {
    console.error('[Telephony Speech Error]', err);
    res.type('text/xml');
    res.send('<Response><Say>An error occurred. Please hold while we transfer you to an administrator.</Say><Dial><Client>admin</Client></Dial></Response>');
  }
});

// 5. Pre-register / Validate Outgoing Call from Frontend
router.post('/register-call', telephonyLimiter, authenticate, requireRole(['agent', 'admin']), async (req: Request, res: Response) => {
  try {
    const { customerId, customerName, customerPhone } = req.body;

    if (!customerPhone) {
      res.status(400).json({ error: 'Customer phone number is required.' });
      return;
    }

    const cleanPhone = customerPhone.trim();

    // Idempotency: check if an identical outbound call was initiated in the last 15 seconds
    const recentDuplicate = await prisma.callRecord.findFirst({
      where: {
        agentId: req.user!.id,
        customerPhone: cleanPhone,
        direction: 'outgoing',
        status: { in: ['active', 'ringing'] },
        startTime: { gte: new Date(Date.now() - 15000) }
      },
      orderBy: { startTime: 'desc' }
    });

    if (recentDuplicate) {
      res.json({
        success: true,
        callId: recentDuplicate.callId,
        callRecord: recentDuplicate
      });
      return;
    }

    const callId = 'pstn_' + Date.now() + '_' + Math.random().toString(36).substring(2, 7);

    const callRecord = await prisma.callRecord.create({
      data: {
        callId,
        customerId: customerId || null,
        customerName: customerName || 'Mobile Customer',
        customerPhone: cleanPhone,
        agentId: req.user!.id,
        agentName: req.user!.name,
        type: 'agent_voice',
        direction: 'outgoing',
        status: 'active',
        startTime: new Date(),
        providerName: 'twilio'
      }
    });

    // Initial transcript entry
    await prisma.callTranscript.create({
      data: {
        callRecordId: callRecord.id,
        sender: 'system',
        senderName: 'System',
        text: `Support Agent ${req.user!.name} initiated telephone call to ${customerPhone}.`
      }
    });

    const io = req.app.get('io');
    if (io) {
      io.to('role:agent').to('role:admin').emit('call:status_changed', {
        callId: callRecord.callId,
        status: 'active'
      });
    }

    res.json({
      success: true,
      callId,
      callRecord
    });
  } catch (err: any) {
    console.error('[Telephony Register Call] Error:', err);
    res.status(500).json({ error: 'Failed to initiate outbound call record.' });
  }
});

// 6. Update Outbound Call (e.g. End Call, Log Duration)
router.post('/end-call', authenticate, requireRole(['agent', 'admin']), async (req: Request, res: Response) => {
  try {
    const { callId, duration, failureReason } = req.body;

    const call = await prisma.callRecord.findFirst({
      where: {
        OR: [
          { callId },
          { providerCallSid: callId }
        ]
      }
    });

    if (call) {
      const parsedDuration = typeof duration === 'number' ? duration : call.duration;
      await prisma.callRecord.update({
        where: { id: call.id },
        data: {
          status: 'completed',
          duration: parsedDuration,
          endTime: new Date(),
          failureReason: failureReason || null
        }
      });

      await prisma.callTranscript.create({
        data: {
          callRecordId: call.id,
          sender: 'system',
          senderName: 'System',
          text: `Call ended. Total duration: ${parsedDuration} seconds.`
        }
      });

      // Asynchronously trigger post-call AI intelligence analysis
      setTimeout(() => {
        callIntelligenceService.processCall(call.id).catch(err => {
          console.error('[Telephony] Background call intelligence error:', err);
        });
      }, 300);

      const io = req.app.get('io');
      if (io) {
        io.to('role:agent').to('role:admin').emit('call:status_changed', {
          callId: call.callId,
          status: 'completed'
        });
      }
    }

    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to end call record.' });
  }
});

export default router;

