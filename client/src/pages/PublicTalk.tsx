import React, { useEffect, useRef, useState } from 'react';
import { PhoneCall, PhoneOff, Mic, MicOff, Volume2, VolumeX, Globe, Send, Sparkles, MapPin, Phone } from 'lucide-react';
import { getSocket } from '../services/socket.js';
import { voiceService } from '../services/voice.js';
import { voiceOutputController } from '../services/voiceOutputController.js';
import { webrtcManager } from '../services/webrtc.js';
import { audioDeviceManager } from '../services/audioDevice.js';

interface TalkMessage {
  id: string;
  sender: 'ai' | 'customer' | 'system';
  text: string;
  time: string;
}

interface PublicInfo {
  companyName: string;
  location: string;
  address: string;
  email: string;
  supportPhone: string;
  website: string;
  hybridPhoneNumber: string;
  sipConfigured: boolean;
}

export const PublicTalkPage: React.FC<{ onGoToLogin?: () => void }> = ({ onGoToLogin }) => {
  const [info, setInfo] = useState<PublicInfo>({
    companyName: 'Kaira Technologies',
    location: 'Kovilpatti',
    address: '52b, Pudu Road, Kovilpatti, Thoothukudi, Tamil Nadu 628501',
    email: 'kairateamkvp@gmail.com',
    supportPhone: '+91 6379430293',
    website: 'https://www.kairatechnologies.in',
    hybridPhoneNumber: '+91 6379430293',
    sipConfigured: false
  });

  const [language, setLanguage] = useState<'en' | 'tanglish' | 'ta'>('tanglish');
  const languageRef = useRef<'en' | 'tanglish' | 'ta'>('tanglish');

  const [callState, setCallState] = useState<'idle' | 'connecting' | 'active'>('idle');
  const [phase, setPhase] = useState<'Listening' | 'Thinking' | 'AI Speaking' | 'Interrupted' | 'Idle'>('Idle');
  const [isMuted, setIsMuted] = useState(false);
  const [isSpeakerMuted, setIsSpeakerMuted] = useState(false);
  const [interimText, setInterimText] = useState('');
  const [textInput, setTextInput] = useState('');
  const [messages, setMessages] = useState<TalkMessage[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const callIdRef = useRef<string>('');
  const visitorIdRef = useRef<string>(`guest_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
  const activeTurnRef = useRef<number>(0);
  const aiSpeakingRef = useRef<boolean>(false);
  const isMutedRef = useRef<boolean>(false);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    languageRef.current = language;
  }, [language]);

  useEffect(() => {
    isMutedRef.current = isMuted;
  }, [isMuted]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, interimText]);

  useEffect(() => {
    fetch('/api/voice/public-info')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.companyName) setInfo(data);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    const socket = getSocket();
    voiceService.bindSocketStt(socket);

    const onReady = (data: { callId: string; greeting: string; language?: string; responseId?: string }) => {
      if (data.callId !== callIdRef.current) return;
      setCallState('active');
      if (data.greeting) {
        setMessages((prev) => [
          ...prev,
          { id: data.responseId || `ai_${Date.now()}`, sender: 'ai', text: data.greeting, time: new Date().toLocaleTimeString() }
        ]);
        aiSpeakingRef.current = true;
        setPhase('AI Speaking');
        voiceOutputController.recordUtterance(data.greeting);
        voiceService.speak(
          data.greeting,
          () => {
            aiSpeakingRef.current = false;
            setPhase('Listening');
          },
          data.language || languageRef.current,
          undefined,
          data.responseId
        );
      } else {
        setPhase('Listening');
      }
    };

    const onAiResponse = (data: {
      callId: string;
      answer: string;
      language?: string;
      responseId?: string;
      turnId?: number;
    }) => {
      if (data.callId && callIdRef.current && data.callId !== callIdRef.current) return;
      if (data.turnId && data.turnId < activeTurnRef.current) return;

      if (data.language && ['en', 'tanglish', 'ta'].includes(data.language) && data.language !== languageRef.current) {
        setLanguage(data.language as 'en' | 'tanglish' | 'ta');
        languageRef.current = data.language as 'en' | 'tanglish' | 'ta';
        voiceService.setLanguage(data.language);
      }

      setMessages((prev) => [
        ...prev,
        { id: data.responseId || `ai_${Date.now()}`, sender: 'ai', text: data.answer, time: new Date().toLocaleTimeString() }
      ]);

      aiSpeakingRef.current = true;
      setPhase('AI Speaking');
      voiceOutputController.recordUtterance(data.answer);
      voiceService.speak(
        data.answer,
        () => {
          aiSpeakingRef.current = false;
          setPhase('Listening');
        },
        data.language || languageRef.current,
        undefined,
        data.responseId
      );
    };

    const onInterrupted = () => {
      voiceOutputController.interrupt();
      voiceService.cancelSpeech();
      aiSpeakingRef.current = false;
      setPhase('Interrupted');
      setTimeout(() => setPhase('Listening'), 120);
    };

    socket.on('call:ready', onReady);
    socket.on('call:ai_response', onAiResponse);
    socket.on('call:interrupted', onInterrupted);

    return () => {
      socket.off('call:ready', onReady);
      socket.off('call:ai_response', onAiResponse);
      socket.off('call:interrupted', onInterrupted);
    };
  }, []);

  const handleLanguageChange = (newLang: 'en' | 'tanglish' | 'ta') => {
    setLanguage(newLang);
    languageRef.current = newLang;
    voiceService.setLanguage(newLang);
    if (callIdRef.current) {
      getSocket().emit('call:change_language', { callId: callIdRef.current, language: newLang });
    }
  };

  const dispatchQuery = (queryText: string, utteranceId?: string) => {
    const clean = queryText.trim();
    if (!clean || !callIdRef.current) return;

    const detected = voiceService.detectScriptLanguage(clean);
    let activeLang = languageRef.current;
    if (detected === 'tanglish' || detected === 'ta') {
      activeLang = detected;
      if (detected !== languageRef.current) {
        handleLanguageChange(detected);
      }
    }

    setMessages((prev) => [
      ...prev,
      { id: utteranceId || `cust_${Date.now()}`, sender: 'customer', text: clean, time: new Date().toLocaleTimeString() }
    ]);
    setPhase('Thinking');

    activeTurnRef.current += 1;
    getSocket().emit('call:query', {
      callId: callIdRef.current,
      query: clean,
      customerId: visitorIdRef.current,
      language: activeLang,
      utteranceId: utteranceId || `web_${Date.now()}`,
      clientMessageId: `msg_${Date.now()}`,
      clientSentAt: Date.now(),
      turnId: activeTurnRef.current
    });
  };

  const startVoiceCall = async () => {
    setErrorMsg(null);
    setCallState('connecting');
    setMessages([]);
    const newCallId = `web_free_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    callIdRef.current = newCallId;
    activeTurnRef.current = 0;

    webrtcManager.unlockAudio();
    voiceService.unlockAudio();
    voiceService.setLanguage(languageRef.current);

    let stream: MediaStream | null = null;
    try {
      stream = await audioDeviceManager.requestMicrophoneAccess();
    } catch {
      setErrorMsg('Microphone permission unavailable — you can still type or tap questions below.');
    }

    const socket = getSocket();
    voiceService.onInterruption = () => {
      voiceOutputController.interrupt();
      voiceService.cancelSpeech();
      aiSpeakingRef.current = false;
      activeTurnRef.current += 1;
      setPhase('Interrupted');
      socket.emit('call:interrupt', { callId: newCallId, turnId: activeTurnRef.current });
      setTimeout(() => setPhase('Listening'), 100);
    };

    voiceService.onLanguageDetected = (det) => {
      if ((det === 'tanglish' || det === 'ta') && det !== languageRef.current) {
        handleLanguageChange(det);
      }
    };

    if (stream) {
      voiceService.startAudioStreaming(newCallId, stream, socket);
    }

    voiceService.startListening((text, isFinal, utteranceId) => {
      if (isMutedRef.current) return;
      const trimmed = text.trim();
      if (!trimmed) return;
      if (voiceOutputController.isAcousticEcho(trimmed)) return;

      if (aiSpeakingRef.current || voiceOutputController.isSpeaking()) {
        voiceOutputController.interrupt();
        voiceService.cancelSpeech();
        aiSpeakingRef.current = false;
        activeTurnRef.current += 1;
        setPhase('Interrupted');
        socket.emit('call:interrupt', { callId: newCallId, turnId: activeTurnRef.current });
      }

      if (!isFinal) {
        setInterimText(trimmed);
      } else {
        setInterimText('');
        dispatchQuery(trimmed, utteranceId);
      }
    });

    socket.emit('call:start', {
      callId: newCallId,
      customerId: visitorIdRef.current,
      customerName: 'Website Visitor',
      language: languageRef.current
    });
  };

  const endVoiceCall = () => {
    voiceOutputController.stop();
    voiceService.stopListening();
    voiceService.stopAudioStreaming();
    aiSpeakingRef.current = false;
    if (callIdRef.current) {
      getSocket().emit('call:end', { callId: callIdRef.current, endedBy: 'customer' });
    }
    callIdRef.current = '';
    setCallState('idle');
    setPhase('Idle');
    setInterimText('');
  };

  const handleSendText = (e: React.FormEvent) => {
    e.preventDefault();
    if (!textInput.trim()) return;
    if (aiSpeakingRef.current || voiceOutputController.isSpeaking()) {
      voiceOutputController.interrupt();
      aiSpeakingRef.current = false;
      if (callIdRef.current) {
        getSocket().emit('call:interrupt', { callId: callIdRef.current, turnId: ++activeTurnRef.current });
      }
    }
    dispatchQuery(textInput);
    setTextInput('');
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-950 via-indigo-950 to-slate-900 text-white flex flex-col items-center justify-center p-4">
      <div className="w-full max-w-md bg-white/10 backdrop-blur-xl border border-white/15 rounded-3xl shadow-2xl overflow-hidden flex flex-col">
        {/* Header */}
        <div className="p-5 bg-gradient-to-r from-indigo-600/80 to-purple-600/80 border-b border-white/10">
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="flex items-center gap-2">
                <span className="inline-flex items-center justify-center w-8 h-8 rounded-xl bg-white text-indigo-700 font-black">
                  K
                </span>
                <div>
                  <h1 className="text-base font-extrabold leading-tight">{info.companyName}</h1>
                  <p className="text-[11px] text-indigo-100 flex items-center gap-1">
                    <MapPin className="w-3 h-3" /> {info.location} · Free Browser Call (₹0)
                  </p>
                </div>
              </div>
            </div>
            <span className="px-2.5 py-1 rounded-full text-[10px] font-bold bg-emerald-400/20 text-emerald-200 border border-emerald-300/30">
              {callState === 'active' ? phase : '24x7 AI'}
            </span>
          </div>

          {/* Language Bar */}
          <div className="mt-3 flex items-center justify-between gap-2">
            <span className="text-[11px] text-indigo-100 flex items-center gap-1">
              <Globe className="w-3.5 h-3.5" /> Voice Language:
            </span>
            <select
              value={language}
              onChange={(e) => handleLanguageChange(e.target.value as 'en' | 'tanglish' | 'ta')}
              className="px-2.5 py-1 rounded-lg bg-slate-900/80 border border-white/20 text-xs font-semibold text-white cursor-pointer"
            >
              <option value="tanglish">Tanglish (தமிழ் + Eng)</option>
              <option value="en">English</option>
              <option value="ta">தமிழ் (Tamil)</option>
            </select>
          </div>
        </div>

        {/* Body */}
        <div className="p-4 flex-1 flex flex-col gap-3 min-h-[340px] max-h-[430px] overflow-y-auto bg-slate-950/40">
          {errorMsg && (
            <div className="p-2.5 rounded-xl bg-amber-500/20 border border-amber-400/30 text-amber-100 text-xs">
              {errorMsg}
            </div>
          )}

          {callState === 'idle' && messages.length === 0 ? (
            <div className="my-auto text-center space-y-4 py-6">
              <div className="w-16 h-16 mx-auto rounded-full bg-indigo-500/25 border border-indigo-400/40 flex items-center justify-center">
                <Sparkles className="w-8 h-8 text-indigo-300" />
              </div>
              <div className="space-y-1">
                <h2 className="text-lg font-extrabold">Tap &ldquo;Talk to Agent&rdquo;</h2>
                <p className="text-xs text-slate-300 px-4">
                  Ask in English, Tanglish, or Tamil about Website Development, SEO, Meta Ads, Social Media, or our Kovilpatti office. ₹0 call cost!
                </p>
              </div>
              <button
                type="button"
                onClick={startVoiceCall}
                className="w-full py-3.5 px-6 rounded-2xl bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-400 hover:to-teal-400 text-slate-950 font-extrabold text-sm shadow-lg flex items-center justify-center gap-2 cursor-pointer"
              >
                <PhoneCall className="w-5 h-5" />
                <span>Talk to Agent (Free · ₹0)</span>
              </button>
              <a
                href={`tel:${info.hybridPhoneNumber.replace(/\s+/g, '')}`}
                className="inline-flex items-center gap-1.5 text-xs text-indigo-200 hover:text-white underline underline-offset-4"
              >
                <Phone className="w-3.5 h-3.5" /> Or Call {info.hybridPhoneNumber} (SIM / +91)
              </a>
            </div>
          ) : (
            <>
              {messages.map((m) => (
                <div
                  key={m.id}
                  className={`p-3 rounded-2xl text-xs leading-relaxed max-w-[88%] ${
                    m.sender === 'customer'
                      ? 'ml-auto bg-indigo-600 text-white rounded-br-sm'
                      : 'mr-auto bg-white/10 text-slate-100 border border-white/10 rounded-bl-sm'
                  }`}
                >
                  <div className="text-[10px] opacity-60 mb-0.5 font-semibold">
                    {m.sender === 'customer' ? 'You' : 'KAIRA AI'} · {m.time}
                  </div>
                  {m.text}
                </div>
              ))}
              {interimText && (
                <div className="ml-auto p-2.5 rounded-2xl bg-indigo-500/30 border border-indigo-400/30 text-indigo-100 text-xs italic max-w-[85%]">
                  {interimText}...
                </div>
              )}
              <div ref={messagesEndRef} />
            </>
          )}
        </div>

        {/* Active Call Controls + Quick Chips + Text Input */}
        {callState !== 'idle' && (
          <div className="p-3 bg-slate-900/90 border-t border-white/10 space-y-2.5">
            <div className="flex flex-wrap gap-1.5">
              {[
                'Services enna enna irukku?',
                'Website develop panna evlo agum?',
                'Kovilpatti office address sollunga'
              ].map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => dispatchQuery(q)}
                  className="px-2.5 py-1 rounded-full text-[10px] font-semibold bg-white/10 hover:bg-indigo-500/40 border border-white/15 text-indigo-100 cursor-pointer"
                >
                  {q}
                </button>
              ))}
            </div>

            <form onSubmit={handleSendText} className="flex gap-1.5">
              <input
                type="text"
                value={textInput}
                onChange={(e) => setTextInput(e.target.value)}
                placeholder="Speak or type here (English / Tanglish)..."
                className="flex-1 px-3 py-2 rounded-xl bg-white/10 border border-white/15 text-xs text-white placeholder-slate-400 focus:outline-none focus:ring-1 focus:ring-indigo-400"
              />
              <button
                type="submit"
                className="px-3 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white cursor-pointer"
                title="Send"
              >
                <Send className="w-4 h-4" />
              </button>
            </form>

            <div className="flex items-center justify-between gap-2 pt-1">
              <button
                type="button"
                onClick={() => setIsMuted((m) => !m)}
                className={`flex-1 py-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 border cursor-pointer ${
                  isMuted ? 'bg-amber-500/20 border-amber-400/40 text-amber-200' : 'bg-white/10 border-white/15 text-white'
                }`}
              >
                {isMuted ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
                <span>{isMuted ? 'Mic Muted' : 'Mic On'}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  const next = !isSpeakerMuted;
                  setIsSpeakerMuted(next);
                  voiceOutputController.setVolume(next ? 0 : 1);
                }}
                className="p-2 rounded-xl bg-white/10 border border-white/15 text-white cursor-pointer"
                title="Toggle speaker"
              >
                {isSpeakerMuted ? <VolumeX className="w-4 h-4 text-rose-300" /> : <Volume2 className="w-4 h-4" />}
              </button>

              <button
                type="button"
                onClick={endVoiceCall}
                className="flex-1 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <PhoneOff className="w-4 h-4" />
                <span>End Call</span>
              </button>
            </div>
          </div>
        )}

        {/* Footer */}
        <div className="px-4 py-2.5 bg-slate-950/80 border-t border-white/10 flex items-center justify-between text-[10px] text-slate-400">
          <span>Hybrid Mode: ₹0 Web + +91 SIM ready</span>
          {onGoToLogin && (
            <button type="button" onClick={onGoToLogin} className="text-indigo-300 hover:text-white underline cursor-pointer">
              Staff / Login
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
