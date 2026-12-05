import { Router, Request, Response } from 'express';
import { translationService, SUPPORTED_LANGUAGES } from '../services/translation.js';
import { ttsService } from '../services/tts/tts.service.js';

const router = Router();

// 1. High-fidelity Speech Synthesis Audio Stream (MP3) - Powered by ElevenLabs with automated fallback
router.all('/tts', async (req: Request, res: Response) => {
  try {
    const text = ((req.query.text as string) || (req.body?.text as string) || '').trim();
    const rawInput = ((req.query.lang as string) || (req.body?.language as string) || (req.body?.lang as string) || 'en').toLowerCase().trim();
    const rawLang = rawInput === 'tanglish' ? 'tanglish' : rawInput.slice(0, 2);
    const lang = SUPPORTED_LANGUAGES[rawLang] ? rawLang : 'en';

    if (!text) {
      res.status(400).send('Query parameter "text" is required.');
      return;
    }

    if (text.length > 2500) {
      res.status(400).send('Text exceeds maximum allowable length of 2500 characters.');
      return;
    }

    const { buffer, provider, cached } = await ttsService.synthesize(text, lang);

    res.setHeader('Content-Type', 'audio/mpeg');
    res.setHeader('Content-Length', buffer.length);
    res.setHeader('X-TTS-Provider', provider);
    res.setHeader('X-TTS-Cached', cached ? 'true' : 'false');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.send(buffer);
  } catch (err: any) {
    console.error('[VoiceTTS] Error serving speech audio:', err.message);
    res.status(500).json({ error: 'Failed to generate voice audio stream.' });
  }
});

// 1b. Text-to-Speech Provider Health & Configuration Status
router.get('/status', (req: Request, res: Response) => {
  res.json(ttsService.getStatus());
});

// 2. Multilingual translation endpoint
router.post('/translate', async (req: Request, res: Response) => {
  try {
    const { text, targetLang, sourceLang } = req.body;
    if (!text || typeof text !== 'string') {
      res.status(400).json({ error: 'Text is required.' });
      return;
    }

    if (text.length > 5000) {
      res.status(400).json({ error: 'Text exceeds maximum allowable length of 5000 characters.' });
      return;
    }

    const translated = await translationService.translateText(text, targetLang || 'en', sourceLang);
    res.json({
      success: true,
      originalText: text,
      translatedText: translated,
      targetLang: targetLang || 'en'
    });
  } catch (err: any) {
    res.status(500).json({ error: 'Translation failed.' });
  }
});

// 3. Supported Languages Metadata
router.get('/languages', (req: Request, res: Response) => {
  res.json({
    languages: Object.entries(SUPPORTED_LANGUAGES).map(([code, meta]) => ({
      code,
      name: meta.name,
      nativeName: meta.nativeName,
      bcp47: meta.bcp47
    }))
  });
});

// 4. Option B Public Hybrid Config (Zero secrets — powers /talk free browser call + +91 number fallback)
router.get('/public-info', (req: Request, res: Response) => {
  const plivoDid = process.env.PLIVO_CALLER_ID?.trim() || process.env.PLIVO_PHONE_NUMBER?.trim() || '';
  const exotelDid = process.env.EXOTEL_CALLER_ID?.trim() || '';
  const twilioDid = process.env.TWILIO_CALLER_ID?.trim() || process.env.TWILIO_PHONE_NUMBER?.trim() || '';
  const activeDid = plivoDid || exotelDid || twilioDid || '+91 6379430293';

  res.json({
    companyName: 'Kaira Technologies',
    location: 'Kovilpatti',
    address: '52b, Pudu Road, Kovilpatti, Thoothukudi, Tamil Nadu 628501',
    email: 'kairateamkvp@gmail.com',
    supportPhone: '+91 6379430293',
    website: 'https://www.kairatechnologies.in',
    hybridPhoneNumber: activeDid,
    sipConfigured: Boolean(plivoDid || exotelDid || twilioDid),
    webCallCostInr: 0,
    languages: ['en', 'tanglish', 'ta']
  });
});

// 5. Embeddable Website Floating "Talk to Agent" Script (<script src="https://.../api/voice/widget.js"></script>)
router.get('/widget.js', (req: Request, res: Response) => {
  const clientBase =
    (process.env.PUBLIC_CLIENT_URL || process.env.FRONTEND_URL || '').trim() ||
    `${(req.headers['x-forwarded-proto'] as string) || req.protocol || 'http'}://${(req.headers['x-forwarded-host'] as string) || req.get('host') || 'localhost:5173'}`;
  const talkUrl = `${clientBase.replace(/\/$/, '')}/talk?embed=1`;

  const script = `(function(){
  if (window.__kairaWidgetLoaded) return;
  window.__kairaWidgetLoaded = true;
  var talkUrl = ${JSON.stringify(talkUrl)};
  var btn = document.createElement('button');
  btn.type = 'button';
  btn.setAttribute('aria-label', 'Talk to KAIRA AI Agent (Free)');
  btn.innerHTML = '<span style="font-size:18px;line-height:1">🎙️</span><span>Talk to KAIRA AI (Free)</span>';
  btn.style.cssText = 'position:fixed;right:20px;bottom:20px;z-index:2147483000;display:flex;align-items:center;gap:8px;padding:12px 18px;border:none;border-radius:9999px;background:linear-gradient(135deg,#4f46e5,#7c3aed);color:#fff;font-family:system-ui,-apple-system,sans-serif;font-size:14px;font-weight:700;cursor:pointer;box-shadow:0 12px 28px rgba(79,70,229,0.38);';
  btn.onclick = function(){
    window.open(talkUrl, 'KairaTalkToAgent', 'width=440,height=740,resizable=yes,scrollbars=yes');
  };
  (document.body || document.documentElement).appendChild(btn);
})();`;

  res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=300');
  res.send(script);
});

export default router;
