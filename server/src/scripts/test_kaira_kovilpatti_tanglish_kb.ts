import assert from 'node:assert/strict';
import { prisma } from '../db.js';
import { knowledgeService } from '../services/knowledge.js';
import { translationService } from '../services/translation.js';
import { conversationalIntelligenceService } from '../services/conversationalIntelligence.service.js';
import { ttsService } from '../services/tts/tts.service.js';

async function main() {
  knowledgeService.invalidateCache();

  // 1. Verify NO Dental Clinic records remain in Knowledge Base
  const dentalEntries = await prisma.knowledgeEntry.findMany({
    where: {
      OR: [
        { title: { contains: 'Dental' } },
        { content: { contains: 'KAIRA Dental Clinic' } },
        { content: { contains: 'Dr. Sarah Smith' } }
      ]
    }
  });
  assert.equal(dentalEntries.length, 0, 'Dental entries must be 0 in Knowledge Base');
  console.log('PASS [1]: Zero dental clinic entries in Prisma KB.');

  // 2. Verify KAIRA Technologies Kovilpatti queries in English
  const locRes = await knowledgeService.answerQuery('Where is Kaira Technologies located and what is the phone number?', [], undefined, 'en');
  assert.ok(locRes.answer.includes('52b') || locRes.answer.toLowerCase().includes('kovilpatti'), `Expected Kovilpatti address, got: ${locRes.answer}`);
  assert.ok(locRes.answer.includes('6379430293'), `Expected phone 6379430293, got: ${locRes.answer}`);
  console.log('PASS [2]: English Location/Contact ->', locRes.answer);

  const webRes = await knowledgeService.answerQuery('How much does website development cost?', [], undefined, 'en');
  assert.ok(webRes.answer.includes('12,000'), `Expected ₹12,000 in website dev answer, got: ${webRes.answer}`);
  console.log('PASS [3]: English Website Pricing ->', webRes.answer);

  // 3. Verify Dental inquiry no longer answers clinic hours/dentists
  const callId = `test_kaira_kvp_${Date.now()}`;
  const dentalTurn = await conversationalIntelligenceService.handleTurn({
    callId,
    query: 'What are your dental clinic hours and can I book Dr. Sarah Smith?',
    language: 'en'
  });
  assert.ok(!dentalTurn.answer.toLowerCase().includes('dental plaza') && !dentalTurn.answer.toLowerCase().includes('dr. sarah'), `Dental clinic leaked: ${dentalTurn.answer}`);
  assert.ok(dentalTurn.answer.toLowerCase().includes('kovilpatti') || dentalTurn.answer.toLowerCase().includes('digital marketing'), `Expected redirect to Kaira Kovilpatti: ${dentalTurn.answer}`);
  console.log('PASS [4]: Dental Clinic query rejected & redirected ->', dentalTurn.answer);

  // 4. Verify Tanglish auto-detection
  const tanglishSamples = [
    'vanakkam unga office Kovilpatti la enga irukku',
    'website develop panna evlo agum',
    'meta ads pathi konjam sollunga',
    'free seo audit irukka'
  ];
  for (const s of tanglishSamples) {
    const det = translationService.detectLanguage(s);
    assert.equal(det, 'tanglish', `Expected tanglish for "${s}", got "${det}"`);
  }
  console.log('PASS [5]: Tanglish auto-detection passed on all samples.');

  // 5. Verify Tanglish responses end-to-end
  const tgTurn1 = await conversationalIntelligenceService.handleTurn({
    callId,
    query: 'vanakkam unga office enga irukku phone number sollunga',
    language: 'tanglish'
  });
  assert.ok(tgTurn1.answer.toLowerCase().includes('kovilpatti') || tgTurn1.answer.includes('6379430293'), `Missing Kovilpatti contact in Tanglish: ${tgTurn1.answer}`);
  assert.ok(/\b(irukku|call pannalam|la|pannunga|sollunga)\b/i.test(tgTurn1.answer), `Expected Tanglish words, got English-only: ${tgTurn1.answer}`);
  console.log('PASS [6]: Tanglish Address/Phone reply ->', tgTurn1.answer);

  const tgTurn2 = await conversationalIntelligenceService.handleTurn({
    callId,
    query: 'website develop panna evlo agum',
    language: 'tanglish'
  });
  assert.ok(tgTurn2.answer.includes('12,000'), `Missing ₹12,000 in Tanglish website reply: ${tgTurn2.answer}`);
  assert.ok(/\b(agum|irunthu|la|tharom|pannuvom|start)\b/i.test(tgTurn2.answer), `Expected Tanglish reply, got: ${tgTurn2.answer}`);
  console.log('PASS [7]: Tanglish Website Pricing reply ->', tgTurn2.answer);

  const tgTurn3 = await conversationalIntelligenceService.handleTurn({
    callId,
    query: 'unga services enna enna irukku pricing sollunga',
    language: 'tanglish'
  });
  assert.ok(/\b(irunthu|agum|la)\b/i.test(tgTurn3.answer), `Expected Tanglish services reply, got: ${tgTurn3.answer}`);
  console.log('PASS [8]: Tanglish Services reply ->', tgTurn3.answer);

  // 6. Verify Edge Neural TTS synthesizes Tanglish speech buffer cleanly
  const tts = await ttsService.synthesize(tgTurn1.answer, 'tanglish');
  assert.ok(tts.buffer.length > 1000, `Expected non-empty TTS MP3 audio buffer, got ${tts.buffer.length} bytes`);
  console.log(`PASS [9]: Tanglish TTS audio generated (${tts.buffer.length} bytes via ${tts.provider}).`);

  await prisma.$disconnect();
}

main().catch(async (e) => {
  console.error('TEST FAILED:', e);
  await prisma.$disconnect();
  process.exit(1);
});
