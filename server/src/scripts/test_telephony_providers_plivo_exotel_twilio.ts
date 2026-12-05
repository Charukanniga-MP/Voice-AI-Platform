import assert from 'node:assert/strict';
import http from 'node:http';
import WebSocket from 'ws';
import { telephonyService } from '../services/telephony.js';
import { telephonyMediaStreamService } from '../services/telephonyMediaStream.service.js';

async function main() {
  // 1. Verify full provider catalog (Plivo, Exotel, Twilio, Mock) + exact pricing
  const catalog = telephonyService.getAllProvidersStatus();
  const names = catalog.providers.map((p) => p.provider);
  assert.ok(names.includes('plivo'), 'Plivo provider missing');
  assert.ok(names.includes('exotel'), 'Exotel provider missing');
  assert.ok(names.includes('twilio'), 'Twilio provider missing');

  const plivo = catalog.providers.find((p) => p.provider === 'plivo')!;
  const exotel = catalog.providers.find((p) => p.provider === 'exotel')!;
  const twilio = catalog.providers.find((p) => p.provider === 'twilio')!;

  assert.equal(plivo.pricing?.ratePerMinInr, 0.38);
  assert.equal(plivo.pricing?.costPerHourInr, 22.8);
  assert.equal(plivo.pricing?.audioStreamingFree, true);
  assert.equal(exotel.pricing?.ratePerMinInr, 0.4);
  assert.equal(exotel.pricing?.costPerHourMaxInr, 48);
  assert.equal(twilio.pricing?.ratePerMinInr, 4.0);
  assert.equal(twilio.pricing?.audioStreamingFree, false);
  console.log('PASS [1]: Plivo, Exotel, and Twilio pricing metadata verified.');

  // 2. Verify cost estimator
  const plivoHrCost = telephonyService.estimateCallCostInr('plivo', 3600);
  assert.equal(plivoHrCost.baseCallInr, 22.8);
  assert.equal(plivoHrCost.streamingInr, 0);
  assert.equal(plivoHrCost.gstInr, 4.104);
  console.log(`PASS [2]: 60-min Plivo estimate = ₹${plivoHrCost.baseCallInr} + 18% GST (₹${plivoHrCost.totalEstimatedInr}).`);

  // 3. Verify Plivo Stream XML
  const xml = telephonyService.getPlivoProvider().generateStreamAnswerXml({
    wsUrl: 'wss://example.ngrok-free.app/media-stream',
    callId: 'plivo_test_1',
    language: 'tanglish',
    customerName: 'Ramesh'
  });
  assert.ok(xml.includes('<Stream bidirectional="true"'), 'Missing bidirectional Plivo <Stream>');
  assert.ok(xml.includes('contentType="audio/x-mulaw;rate=8000"'), 'Missing mu-law 8kHz contentType');
  assert.ok(xml.includes('provider=plivo'), 'Missing provider=plivo param');
  console.log('PASS [3]: Plivo bidirectional XML <Stream> validated.');

  // 4. Verify runtime provider switcher
  telephonyService.setProvider('exotel');
  assert.equal(telephonyService.getProvider().name, 'exotel');
  telephonyService.setProvider('twilio');
  assert.equal(telephonyService.getProvider().name, 'twilio');
  telephonyService.setProvider('plivo');
  assert.equal(telephonyService.getProvider().name, 'plivo');
  console.log('PASS [4]: Runtime provider switching verified.');

  // 5. Verify Plivo WebSocket bidirectional protocol (playAudio + clearAudio barge-in)
  const server = http.createServer();
  telephonyMediaStreamService.attachMediaStreamServer(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const port = (server.address() as any).port;

  const receivedEvents: string[] = [];
  await new Promise<void>((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/media-stream?provider=plivo&callId=plivo_ws_1&language=tanglish`);
    const timer = setTimeout(() => reject(new Error('Plivo WS stream timeout')), 12000);

    ws.on('open', () => {
      ws.send(JSON.stringify({
        event: 'start',
        start: {
          streamId: 'plivo_stream_123',
          callId: 'plivo_call_123',
          extra_headers: 'provider=plivo,callId=plivo_ws_1,language=tanglish,customerName=Ramesh'
        }
      }));
    });

    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString());
      receivedEvents.push(msg.event);
      if (msg.event === 'playAudio') {
        const sess = telephonyMediaStreamService.getSession('plivo_stream_123');
        assert.ok(sess && sess.streamProvider === 'plivo');
        telephonyMediaStreamService.handleBargeIn(sess);
      } else if (msg.event === 'clearAudio') {
        clearTimeout(timer);
        ws.send(JSON.stringify({ event: 'stop' }));
        setTimeout(() => {
          ws.close();
          resolve();
        }, 150);
      }
    });

    ws.on('error', reject);
  });

  await new Promise<void>((resolve) => server.close(() => resolve()));
  assert.ok(receivedEvents.includes('playAudio'), `Expected Plivo playAudio event, got: ${receivedEvents.join(',')}`);
  assert.ok(receivedEvents.includes('clearAudio'), `Expected Plivo clearAudio barge-in event, got: ${receivedEvents.join(',')}`);
  console.log('PASS [5]: Plivo WS playAudio + clearAudio barge-in verified.');
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('TEST FAILED:', err);
    process.exit(1);
  });
