import { prisma } from '../db.js';
import { knowledgeService } from './knowledge.js';
import { llmRouter } from './llmRouter.service.js';
import { normalizeLangCode } from '../utils/tanglish.js';

export type ConversationIntent =
  | 'GREETING'
  | 'HELP_OFFER'
  | 'ACCOUNT_ISSUE'
  | 'PREVIOUS_HISTORY'
  | 'TECHNICAL_SUPPORT'
  | 'BILLING_INQUIRY'
  | 'PRODUCT_INQUIRY'
  | 'COMPANY_INFO'
  | 'COMPLAINT'
  | 'OUT_OF_DOMAIN'
  | 'HUMAN_TRANSFER'
  | 'FOLLOW_UP'
  | 'CLARIFICATION'
  | 'GENERAL_QUESTION';

export type ConversationStage =
  | 'greeting'
  | 'issue_intake'
  | 'troubleshooting'
  | 'providing_solution'
  | 'followup'
  | 'escalated';

export interface TurnRecord {
  role: 'customer' | 'ai';
  text: string;
  intent?: ConversationIntent;
  timestamp: Date;
}

export interface CallContextMemory {
  callId: string;
  customerId?: string;
  customerName?: string;
  currentIntent?: ConversationIntent;
  stage: ConversationStage;
  collectedData: {
    issueCategory?: string;
    issueDetails?: string;
    deviceOrBrowser?: string;
    priorContactNoted?: boolean;
    productInterest?: string;
    ticketId?: string;
    [key: string]: any;
  };
  questionsAsked: string[];
  questionsAnswered: string[];
  turns: TurnRecord[];
}

export interface ConversationalTurnRequest {
  callId: string;
  query: string;
  language?: string;
  customerContext?: any;
  callHistory?: Array<{ role?: string; sender?: string; content?: string; text?: string }>;
}

export interface ConversationalTurnResponse {
  answer: string;
  intent: ConversationIntent;
  requiresTransfer: boolean;
  transferReason?: string;
  isGrounded: boolean;
  confidence: number;
  sources?: any[];
  provider?: 'groq' | 'gemini' | 'deepseek' | 'openai' | 'ollama' | 'conversational-engine';
}

export class ConversationalIntelligenceService {
  public get isQuotaExhausted(): boolean {
    return llmRouter.isOpenAiQuotaExhausted;
  }

  // In-memory per-call conversation context
  private sessionMemory = new Map<string, CallContextMemory>();

  /**
   * Get or initialize per-call session memory
   */
  public getOrCreateMemory(callId: string, customerName?: string, customerId?: string): CallContextMemory {
    let memory = this.sessionMemory.get(callId);
    if (!memory) {
      memory = {
        callId,
        customerName: customerName || 'Customer',
        customerId,
        stage: 'greeting',
        collectedData: {},
        questionsAsked: [],
        questionsAnswered: [],
        turns: []
      };
      this.sessionMemory.set(callId, memory);
    } else {
      if (customerName && memory.customerName === 'Customer') memory.customerName = customerName;
      if (customerId && !memory.customerId) memory.customerId = customerId;
    }
    return memory;
  }

  /**
   * Initial General Customer Support Greeting
   */
  public getInitialGreeting(customerName?: string, language: string = 'en'): string {
    const hasName = Boolean(
      customerName &&
      customerName.toLowerCase() !== 'customer' &&
      customerName.toLowerCase() !== 'user' &&
      customerName.toLowerCase() !== 'null' &&
      customerName.toLowerCase() !== 'undefined'
    );
    const lang = normalizeLangCode(language);
    if (lang === 'tanglish') {
      return hasName
        ? `Vanakkam ${customerName}! Kaira Technologies, Kovilpatti-ku varaverkirom. Naan Kaira, unga AI assistant. Ungalukku eppadi help pannalam?`
        : `Vanakkam! Kaira Technologies, Kovilpatti-ku varaverkirom. Naan Kaira, unga AI assistant. Ungalukku eppadi help pannalam?`;
    }

    return hasName
      ? `Hello! Welcome ${customerName} to Kaira Technologies, Kovilpatti. I am Kaira, your AI assistant. How may I assist you today?`
      : `Hello! Welcome to Kaira Technologies, Kovilpatti. I am Kaira, your AI assistant. How may I assist you today?`;
  }

  /**
   * Classify intent with context awareness
   */
  public classifyIntent(query: string, memory: CallContextMemory): ConversationIntent {
    const clean = query.toLowerCase().replace(/['’]/g, '').replace(/[.,!?;:"]/g, ' ').trim();

    // 1. Explicit Human Transfer
    if (
      /\b(speak\s+to|talk\s+to|connect\s+(?:me\s+)?to|transfer\s+(?:me\s+)?to|put\s+me\s+through|human|person|agent|representative|operator|support\s+staff)\b/i.test(clean) &&
      !/\b(how\s+does|can\s+the|does\s+the|what\s+is)\b/i.test(clean)
    ) {
      return 'HUMAN_TRANSFER';
    }

    // 2. Pure Greetings
    if (/^(hi|hello|hey|vanakkam|vanakam|good\s+(?:morning|afternoon|evening)|howdy)\b/i.test(clean) && clean.split(/\s+/).length <= 4) {
      return 'GREETING';
    }

    // 3. Help Offer / Inquiries ("Can you help me?")
    if (
      /^(can\s+you\s+help\s+me|i\s+need\s+help|help\s+me|what\s+can\s+you\s+do|can\s+you\s+assist\s+me|are\s+you\s+able\s+to\s+help)\b/i.test(clean)
    ) {
      return 'HELP_OFFER';
    }

    // 4. Previous Contact History ("I already contacted support yesterday")
    if (
      /\b(already\s+(?:contacted|called|spoke|reached\s+out|messaged)|contacted\s+support\s+yesterday|called\s+yesterday|previous\s+(?:ticket|call|complaint)|check\s+my\s+previous|last\s+(?:ticket|call))\b/i.test(clean)
    ) {
      return 'PREVIOUS_HISTORY';
    }

    // 5. Account-Related Issues ("I am facing a problem with my account", "can't log in")
    if (
      /\b(problem\s+with\s+my\s+account|issue\s+with\s+my\s+account|account\s+issue|account\s+problem|cant\s+log\s*in|cannot\s+log\s*in|login\s+issue|login\s+problem|login\s+credentials|login|credentials|reset\s+my\s+password|forgot\s+password|invalid\s+password|password\s+error|password|account\s+locked|locked\s+out|change\s+my\s+email)\b/i.test(clean)
    ) {
      return 'ACCOUNT_ISSUE';
    }

    // 6. Technical Support
    if (
      /\b(audio\s+(?:cut|cutting|disconnect|glitch|broken)|microphone\s+(?:issue|error|not\s+working)|echo\s+loop|api\s+(?:error|timeout|failure)|webrtc\s+(?:disconnected|error)|connection\s+failed|latency\s+(?:lag|delay))\b/i.test(clean)
    ) {
      return 'TECHNICAL_SUPPORT';
    }

    // 7. Billing & Pricing
    if (
      /\b(billing|invoice|subscription|refund|how\s+much\s+(?:does\s+it\s+)?cost|pricing\s+plans?|starter\s+plan|growth\s+plan|enterprise\s+plan|payment\s+failed|charge|charged)\b/i.test(clean)
    ) {
      return 'BILLING_INQUIRY';
    }

    // 8. Product & Platform Inquiries
    if (
      /\b(what\s+products|voicecore|liveescalate|omnichannel|features|barge\s*in|call\s+recording|retention\s+policy|languages\s+supported|regional\s+languages)\b/i.test(clean)
    ) {
      return 'PRODUCT_INQUIRY';
    }

    // 9. Complaints & Dissatisfaction
    if (
      /\b(unhappy|angry|frustrated|terrible\s+service|horrible|worst|pathetic|ridiculous|unacceptable|no\s+one\s+is\s+helping|waste\s+of\s+time|complaint)\b/i.test(clean)
    ) {
      return 'COMPLAINT';
    }

    // 10. Out-of-Domain Detection (Dental, Healthcare, Food Delivery, Weather, Sports, Airlines)
    if (
      /\b(wisdom\s+teeth|tooth\s*ache|teeth|dentist|dental|root\s+canal|gum\s+bleeding|tooth\s+pain|cavity|orthodontist|doctor|hospital|headache|fever|cough|prescription|medicine|pizza|burger|food\s+delivery|order\s+food|flight\s+ticket|hotel\s+booking|weather\s+today|cricket\s+score|football\s+match)\b/i.test(clean)
    ) {
      return 'OUT_OF_DOMAIN';
    }

    // 11. Company & Office Information
    if (
      /\b(office\s+location|headquarters|business\s+hours|working\s+hours|support\s+email|phone\s+number|who\s+(?:founded|is\s+the\s+ceo))\b/i.test(clean)
    ) {
      return 'COMPANY_INFO';
    }

    // 12. Short Follow-Up or Clarification Response in Active Stage
    if (memory.stage === 'issue_intake' || memory.stage === 'troubleshooting') {
      if (clean.split(/\s+/).length <= 5) {
        return 'CLARIFICATION';
      }
    }

    // 13. Pronoun Follow-Up ("Does it?", "How does that work?", "Where is it?")
    if (/\b(it|this|that|does\s+it|can\s+it|is\s+it|what\s+about\s+that)\b/i.test(clean)) {
      return 'FOLLOW_UP';
    }

    return 'GENERAL_QUESTION';
  }

  /**
   * Main Conversational Turn Handler
   */
  public async handleTurn(req: ConversationalTurnRequest): Promise<ConversationalTurnResponse> {
    const memory = this.getOrCreateMemory(
      req.callId,
      req.customerContext?.customerName,
      req.customerContext?.customerId
    );

    const query = (req.query || '').trim();
    const lang = normalizeLangCode(req.language);
    const intent = this.classifyIntent(query, memory);
    memory.currentIntent = intent;

    // Record turn in history
    memory.turns.push({ role: 'customer', text: query, intent, timestamp: new Date() });

    // 1. HUMAN_TRANSFER
    if (intent === 'HUMAN_TRANSFER') {
      memory.stage = 'escalated';
      const answer = lang === 'tanglish'
        ? 'Kandippa! Unga call ah enga team member kitta ippo connect panren. Konjam line la irunga please.'
        : "Certainly. I'll help connect you with a support representative right away. Please hold the line for just a moment.";
      memory.turns.push({ role: 'ai', text: answer, intent, timestamp: new Date() });
      return {
        answer,
        intent,
        requiresTransfer: true,
        transferReason: 'Customer Explicitly Requested Human Support',
        isGrounded: true,
        confidence: 1.0,
        provider: 'conversational-engine'
      };
    }

    // 2. HELP_OFFER ("Can you help me?")
    if (intent === 'HELP_OFFER') {
      memory.stage = 'issue_intake';
      const answer = lang === 'tanglish'
        ? 'Kandippa help panren! Website, SEO, Social Media Marketing, Meta Ads, illana Kaira Technologies Kovilpatti pathi enna details venum nu sollunga?'
        : "Of course! What would you like help with regarding Kaira Technologies' digital marketing or IT services?";
      memory.turns.push({ role: 'ai', text: answer, intent, timestamp: new Date() });
      return {
        answer,
        intent,
        requiresTransfer: false,
        isGrounded: true,
        confidence: 1.0,
        provider: 'conversational-engine'
      };
    }

    // 3. ACCOUNT_ISSUE ("I am facing a problem with my account")
    if (intent === 'ACCOUNT_ISSUE') {
      const cleanLower = query.toLowerCase().replace(/['’]/g, '').replace(/[.,!?;:"]/g, ' ').trim();

      // If customer is already in troubleshooting stage or specifies password issue
      if (
        (/\b(password|credential|credentials|invalid)\b/i.test(cleanLower)) &&
        (memory.stage === 'troubleshooting' || memory.questionsAsked.includes('login_error_detail') || memory.collectedData.issueType === 'login_trouble')
      ) {
        memory.collectedData.issueType = 'password_reset';
        memory.stage = 'providing_solution';
        const answer = "Since the system is indicating an invalid password, you can easily recover access using the 'Forgot Password' link on the login page to receive a secure password reset email.";
        memory.turns.push({ role: 'ai', text: answer, intent, timestamp: new Date() });
        return {
          answer,
          intent,
          requiresTransfer: false,
          isGrounded: true,
          confidence: 1.0,
          provider: 'conversational-engine'
        };
      }

      // Check if specific issue is login / sign-in trouble
      if (
        /\b(cant|cannot|can\s+not)\s+log\s*in\b/i.test(cleanLower) ||
        /\b(login|log\s*in|sign\s*in|credentials)\b/i.test(cleanLower)
      ) {
        memory.collectedData.issueType = 'login_trouble';
        memory.questionsAnswered.push('account_issue_category');
        memory.stage = 'troubleshooting';

        const answer = "I understand you're having trouble logging in. Are you seeing an 'invalid credentials' error, or is the page not loading?";
        memory.questionsAsked.push('login_error_detail');
        memory.turns.push({ role: 'ai', text: answer, intent, timestamp: new Date() });
        return {
          answer,
          intent,
          requiresTransfer: false,
          isGrounded: true,
          confidence: 1.0,
          provider: 'conversational-engine'
        };
      }

      if (/\b(password|forgot\s+password|reset\s+password)\b/i.test(cleanLower)) {
        memory.collectedData.issueType = 'password_reset';
        memory.stage = 'providing_solution';
        const answer = "You can easily reset your password using the 'Forgot Password' link on the login page. An automated reset email will be sent to your registered address.";
        memory.turns.push({ role: 'ai', text: answer, intent, timestamp: new Date() });
        return {
          answer,
          intent,
          requiresTransfer: false,
          isGrounded: true,
          confidence: 1.0,
          provider: 'conversational-engine'
        };
      }

      // General account problem statement -> Ask single focused question
      memory.stage = 'issue_intake';
      const answer = "I'm sorry about that. Could you tell me what issue you're experiencing with your account?";
      memory.questionsAsked.push('account_issue_category');
      memory.turns.push({ role: 'ai', text: answer, intent, timestamp: new Date() });
      return {
        answer,
        intent,
        requiresTransfer: false,
        isGrounded: true,
        confidence: 1.0,
        provider: 'conversational-engine'
      };
    }

    // 4. PREVIOUS_HISTORY ("I already contacted support yesterday")
    if (intent === 'PREVIOUS_HISTORY') {
      memory.collectedData.priorContactNoted = true;
      memory.stage = 'troubleshooting';

      // Live lookup of previous tickets / call history if customer is identified
      let foundTicketInfo = '';
      if (req.customerContext?.tickets && req.customerContext.tickets.length > 0) {
        const topTicket = req.customerContext.tickets[0];
        foundTicketInfo = `I see your ticket #${topTicket.id.slice(-6).toUpperCase()} regarding "${topTicket.subject}" is currently marked as ${topTicket.status}.`;
      } else if (memory.customerId) {
        try {
          const tickets = await prisma.supportTicket.findMany({
            where: { customerId: memory.customerId },
            orderBy: { createdAt: 'desc' },
            take: 1
          });
          if (tickets.length > 0) {
            foundTicketInfo = `I found your recent ticket #${tickets[0].id.slice(-6).toUpperCase()} regarding "${tickets[0].subject}" with status '${tickets[0].status}'.`;
          }
        } catch (_) { }
      }

      const answer = foundTicketInfo
        ? `I understand. Let me check your previous support history. ${foundTicketInfo} Would you like me to update this ticket or connect you with a representative?`
        : "I understand. Let me check whether there is any previous support history available on your account. I can locate your records or connect you with a support representative right away.";

      memory.turns.push({ role: 'ai', text: answer, intent, timestamp: new Date() });
      return {
        answer,
        intent,
        requiresTransfer: false,
        isGrounded: true,
        confidence: 1.0,
        provider: 'conversational-engine'
      };
    }

    // 5. OUT_OF_DOMAIN ("I have wisdom teeth pain", "Order a pizza", etc.)
    if (intent === 'OUT_OF_DOMAIN') {
      const lower = query.toLowerCase();
      let answer = lang === 'tanglish'
        ? 'Naanga Kaira Technologies, Kovilpatti la Digital Marketing, SEO, Website Development, Meta Ads matrum Reels services matum panrom. Medical, dental, illana food delivery services naanga pannurathu illai.'
        : "I represent Kaira Technologies in Kovilpatti, specializing in Digital Marketing, SEO, Website Development, Meta Ads, and Brand Videos. While I can't assist with dental or medical care, I'm happy to help with our digital services!";

      if (/\b(pizza|burger|food|restaurant)\b/i.test(lower)) {
        answer = lang === 'tanglish'
          ? 'Naanga Kaira Technologies digital marketing & web agency, food delivery pannurathu illai. Aana digital marketing, SEO, illana website details venumna kelunga!'
          : "I represent Kaira Technologies, Kovilpatti's digital marketing and IT services agency, and cannot help with food orders, but I'd be glad to help with websites, SEO, or marketing!";
      } else if (/\b(weather|temperature|forecast)\b/i.test(lower)) {
        answer = lang === 'tanglish'
          ? 'Naan Kaira Technologies Kovilpatti assistant, weather details illai. Aana unga business ku website, SEO, illana social media growth pathi help pannalam!'
          : "I focus on Kaira Technologies' digital marketing and web solutions and don't provide weather forecasts, but I'm happy to help grow your business online!";
      }

      memory.turns.push({ role: 'ai', text: answer, intent, timestamp: new Date() });
      return {
        answer,
        intent,
        requiresTransfer: false,
        isGrounded: false,
        confidence: 0.95,
        provider: 'conversational-engine'
      };
    }

    // 6. GREETING in active conversation
    if (intent === 'GREETING') {
      const isCallActive = memory.turns.filter(t => t.role === 'customer').length > 1;
      const answer = isCallActive
        ? (lang === 'tanglish' ? 'Vanakkam! Solunga, ungalukku enna help venum?' : 'Hello! How can I help you today?')
        : this.getInitialGreeting(req.customerContext?.customerName || memory.customerName, lang);

      memory.turns.push({ role: 'ai', text: answer, intent, timestamp: new Date() });
      return {
        answer,
        intent,
        requiresTransfer: false,
        isGrounded: true,
        confidence: 1.0,
        provider: 'conversational-engine'
      };
    }

    // 7. CLARIFICATION / IN-FLIGHT ANSWER EXTRACTION
    if (intent === 'CLARIFICATION' && memory.stage === 'troubleshooting') {
      const lower = query.toLowerCase();

      // Customer providing login error details
      if (memory.collectedData.issueType === 'login_trouble') {
        memory.questionsAnswered.push('login_error_detail');
        memory.stage = 'providing_solution';

        let answer = "Thank you for clarifying. If you are seeing an invalid password notice, please try resetting your credentials via the 'Forgot Password' link, or I can connect you with an agent.";
        if (lower.includes('page') || lower.includes('load') || lower.includes('blank') || lower.includes('white')) {
          answer = "I understand the page is not loading properly. Please try clearing your browser cache or opening the platform in an incognito window.";
        }

        memory.turns.push({ role: 'ai', text: answer, intent, timestamp: new Date() });
        return {
          answer,
          intent,
          requiresTransfer: false,
          isGrounded: true,
          confidence: 0.95,
          provider: 'conversational-engine'
        };
      }
    }

    // 8. KNOWLEDGE BASE CONSULTATION WITH RELEVANCE THRESHOLD
    const kbResult = await knowledgeService.answerQuery(
      query,
      req.callHistory as any || [],
      req.customerContext,
      req.language || 'en'
    );

    // If KB match has good confidence (>= 0.40) and is grounded
    if (kbResult.isGrounded && kbResult.confidence >= 0.40 && kbResult.answer) {
      // Guard against unsolicited architecture answers when user asked unrelated query
      const isTechArchitectureAnswer = kbResult.answer.toLowerCase().includes('webrtc') && kbResult.answer.toLowerCase().includes('web speech');
      const userAskedTech = /\b(how\s+(?:does\s+)?(?:it|kaira|voice\s+agent)\s+work|behind\s+the\s+scenes|architecture|technology|webrtc|speech\s+recognition)\b/i.test(query);

      if (isTechArchitectureAnswer && !userAskedTech) {
        // Suppress unwanted architecture reciting!
        const fallback = "I'm here to help with your KAIRA account, support tickets, and voice features. Could you clarify what specific information you're looking for?";
        memory.turns.push({ role: 'ai', text: fallback, intent, timestamp: new Date() });
        return {
          answer: fallback,
          intent,
          requiresTransfer: false,
          isGrounded: false,
          confidence: 0.8,
          provider: 'conversational-engine'
        };
      }

      memory.turns.push({ role: 'ai', text: kbResult.answer, intent, timestamp: new Date() });
      return {
        answer: kbResult.answer,
        intent,
        requiresTransfer: kbResult.requiresTransfer || false,
        isGrounded: true,
        confidence: kbResult.confidence,
        sources: kbResult.sources,
        provider: 'conversational-engine'
      };
    }

    // 9. LLM REASONING LAYER (Compact RAG snippets -> Shared AI Brain Short Summary)
    const llmResult = await this.generateLlmResponse(query, memory, req.callHistory, req.language);
    if (llmResult) {
      memory.turns.push({ role: 'ai', text: llmResult.text, intent, timestamp: new Date() });
      return {
        answer: llmResult.text,
        intent,
        requiresTransfer: false,
        isGrounded: llmResult.isGrounded,
        confidence: 0.9,
        provider: llmResult.provider
      };
    }

    // 10. Default Polite Fallback
    const fallbackAnswer = lang === 'tanglish'
      ? 'Purinjuthu! Antha specific detail enga records la ippo illai, aana +91 6379430293 ku call pannalam illana team member kitta connect pannattuma?'
      : "I understand. I don't have that specific detail in our verified records, but I can connect you with our team or you can reach us at +91 6379430293.";
    memory.turns.push({ role: 'ai', text: fallbackAnswer, intent, timestamp: new Date() });
    return {
      answer: fallbackAnswer,
      intent,
      requiresTransfer: false,
      isGrounded: false,
      confidence: 0.7,
      provider: 'conversational-engine'
    };
  }

  /**
   * Compact RAG + AI Brain Response Generation via shared LlmRouterService
   */
  private async generateLlmResponse(
    query: string,
    _memory: CallContextMemory,
    callHistory?: any[],
    targetLanguage?: string
  ): Promise<{ text: string; provider: 'groq' | 'gemini' | 'deepseek' | 'openai' | 'ollama'; isGrounded: boolean } | null> {
    let ragBlock = '';
    let isGrounded = false;
    try {
      const partialMatches = (await knowledgeService.search(query))
        .filter((m) => m.score >= 0.25)
        .slice(0, 2);
      if (partialMatches.length > 0) {
        isGrounded = true;
        ragBlock = `\n\nRELEVANT KB CONTEXT (use if helpful, keep reply 1-2 short sentences):\n` +
          partialMatches
            .map((m, idx) => `[${idx + 1}] ${m.entry.title}: ${(m.entry.answer || m.entry.content || '').replace(/\s+/g, ' ').trim().slice(0, 280)}`)
            .join('\n');
      }
    } catch { }

    const cleanLang = normalizeLangCode(targetLanguage);
    const langRule = cleanLang === 'en'
      ? ''
      : cleanLang === 'tanglish'
        ? '\n7. CRITICAL LANGUAGE RULE: Reply naturally in Tanglish (conversational Tamil words in Roman English script mixed with simple English terms, like Tamil callers speak on the phone). Do NOT reply in English only and do NOT use Tamil Unicode letters.'
        : `\n7. Reply natively in language code '${cleanLang}'.`;

    const systemPrompt = `You are Kaira, a warm and helpful AI assistant for Kaira Technologies, Kovilpatti — a digital marketing agency and IT services company (Social Media Marketing, Website Development, Local SEO, Google SEO, Meta Ads, Reels & Brand Videos, Creative Posters).

STRICT CONVERSATIONAL GUIDELINES:
1. Speak in a warm, helpful, natural, and concise tone (1 to 2 sentences max).
2. Ask ONE relevant question at a time. Never overwhelm the caller.
3. Understand short and incomplete sentences and maintain context from earlier turns.
4. If the caller asks something outside digital marketing, web/IT services, or Kaira Technologies Kovilpatti (like dental clinic, medical, food ordering), politely clarify that we are Kaira Technologies Kovilpatti (digital marketing & IT services) and redirect them.
5. Never invent pricing, phone numbers, or unverified company policies. Official phone is +91 6379430293, email kairateamkvp@gmail.com, office 52b Pudu Road, Kovilpatti.${langRule}${ragBlock}`;

    const res = await llmRouter.generateShortReply({
      systemPrompt,
      userQuery: query,
      history: callHistory,
      maxTokens: 85,
      temperature: 0.25
    });

    if (!res) return null;
    return { text: res.text, provider: res.provider, isGrounded };
  }
}

export const conversationalIntelligenceService = new ConversationalIntelligenceService();
