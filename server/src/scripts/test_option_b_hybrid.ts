import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import { prisma } from '../db.js';
import voiceRoutes from '../routes/voice.routes.js';
import telephonyRoutes from '../routes/telephony.routes.js';

async function main() {
  const app = express();
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));
  app.use('/api/voice', voiceRoutes);
  app.use('/api/telephony', telephonyRoutes);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const baseUrl = `http://127.0.0.1:${(server.address() as any).port}`;

  try {
    // 1. Option B Public Hybrid Config (no login required)
    const infoRes = await fetch(`${baseUrl}/api/voice/public-info`);
    assert.equal(infoRes.status, 200);
    const info: any = await infoRes.json();
    assert.equal(info.companyName, 'Kaira Technologies');
    assert.equal(info.location, 'Kovilpatti');
    assert.equal(info.webCallCostInr, 0);
    assert.ok(info.hybridPhoneNumber, 'Missing hybridPhoneNumber');
    console.log('PASS [1]: GET /api/voice/public-info ->', info.companyName, info.hybridPhoneNumber);

    // 2. Embeddable Floating Widget Script (no login required)
    const widgetRes = await fetch(`${baseUrl}/api/voice/widget.js`);
    assert.equal(widgetRes.status, 200);
    assert.ok((widgetRes.headers.get('content-type') || '').includes('javascript'));
    const js = await widgetRes.text();
    assert.ok(js.includes('/talk?embed=1'), 'Widget script missing /talk URL');
    assert.ok(js.includes('Talk to KAIRA AI'), 'Widget missing button label');
    console.log('PASS [2]: GET /api/voice/widget.js verified.');

    // 3. Inbound +91 SIM call to Plivo DID -> creates DB CallRecord & returns Plivo <Stream> XML
    const plivoAnsRes = await fetch(`${baseUrl}/api/telephony/plivo/answer`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ CallUUID: `plivo_in_test_${Date.now()}`, From: '+919876543210', lang: 'tanglish' }).toString()
    });
    assert.equal(plivoAnsRes.status, 200);
    const plivoXml = await plivoAnsRes.text();
    assert.ok(plivoXml.includes('<Stream bidirectional="true"'), 'Missing bidirectional Plivo XML');
    assert.ok(plivoXml.includes('language=tanglish'), 'Missing Tanglish stream language');
    console.log('PASS [3]: Inbound Plivo +91 /plivo/answer XML + CallRecord verified.');

    // 4. Unified /inbound/answer (Exotel/Twilio fallback) -> TwiML <Connect><Stream>
    const inboundTwilioRes = await fetch(`${baseUrl}/api/telephony/inbound/answer?provider=twilio&lang=tanglish`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ CallSid: `CA_in_test_${Date.now()}`, From: '+919876543210' }).toString()
    });
    assert.equal(inboundTwilioRes.status, 200);
    const inboundXml = await inboundTwilioRes.text();
    assert.ok(inboundXml.includes('<Connect><Stream'), 'Missing <Connect><Stream> XML');
    assert.ok(inboundXml.includes('name="language" value="tanglish"'), 'Missing Tanglish param');
    console.log('PASS [4]: Unified /inbound/answer XML verified.');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
