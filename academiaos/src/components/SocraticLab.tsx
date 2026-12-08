import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  Sparkles,
  Zap,
  ChevronDown,
  Plus,
  Send,
  Loader2,
  CheckCircle2,
  ArrowLeft,
  Bot,
  User,
  History,
  Trash2,
  MessageSquare,
  Search,
  Cpu,
  Layers,
  Copy,
  Check,
  BookOpen,
  Terminal,
  FileText,
} from 'lucide-react';
import type { Course, SocraticSource } from '../types.ts';
import { sendSocraticQueryAPI } from '../utils/api-client.ts';
import { formatCourseDisplay } from '../utils/scraped-data.ts';
import { MathMarkdown } from './MathMarkdown.tsx';

interface SocraticLabProps {
  onBack: () => void;
  courses?: Course[];
}

interface Message {
  id: string;
  sender: 'user' | 'assistant';
  text: string;
  sources?: SocraticSource[];
  contextDoc?: string;
  modelUsed?: string;
  isPlanMode?: boolean;
  quotaExhausted?: boolean;
  timestamp: string;
}

interface ChatSession {
  id: string;
  title: string;
  timestamp: string;
  messages: Message[];
}

interface ModelItem {
  id: string;
  name: string;
  category: 'Fast & Reliable' | 'Open Instruction (Gemma)' | 'Standard (High Demand)';
  badge: string;
  description: string;
  recommended?: boolean;
}

const AVAILABLE_TEST_MODELS: ModelItem[] = [
  {
    id: 'gemini-3.5-flash-lite',
    name: 'Gemini 3.5 Flash Lite',
    category: 'Fast & Reliable',
    badge: 'Recommended',
    description: 'Ultra-fast inference, high uptime, and dedicated active quota.',
    recommended: true,
  },
  {
    id: 'gemini-3.1-flash-lite',
    name: 'Gemini 3.1 Flash Lite',
    category: 'Fast & Reliable',
    badge: 'Low Latency',
    description: 'Instant answers, lightweight academic reasoning, backup quota.',
  },
  {
    id: 'gemini-flash-lite-latest',
    name: 'Gemini Flash Lite Latest',
    category: 'Fast & Reliable',
    badge: 'Stable',
    description: 'Always points to the newest stable flash-lite release branch.',
  },
  {
    id: 'gemma-4-31b-it',
    name: 'Gemma 4 31B IT',
    category: 'Open Instruction (Gemma)',
    badge: 'Open 31B',
    description: "Google's powerful 31B instruction-tuned open weights model.",
  },
  {
    id: 'gemma-4-26b-a4b-it',
    name: 'Gemma 4 26B-A4B IT',
    category: 'Open Instruction (Gemma)',
    badge: 'Open 26B',
    description: 'Efficient dense instruction-tuned reasoning architecture.',
  },
  {
    id: 'gemini-3.5-flash',
    name: 'Gemini 3.5 Flash',
    category: 'Standard (High Demand)',
    badge: 'Standard',
    description: 'Standard flagship model (shared free-tier quota pool).',
  },
];

const STORAGE_KEY = 'academiaos_socratic_chats_v2';

const REASONING_STAGES = [
  'Querying local LMS syllabus & materials...',
  'Scanning lecture slide decks & formulas...',
  'Synthesizing rigorous academic derivation...',
];

const STARTER_PROMPTS = [
  {
    icon: <BookOpen className="w-3.5 h-3.5 text-sky-600 shrink-0" />,
    badge: 'STAT201',
    title: 'Regression Analysis',
    query: 'for regression analysis how many chapters we have',
    pillBg: 'bg-pastel-blue/70 border-pastel-blue-border',
  },
  {
    icon: <Cpu className="w-3.5 h-3.5 text-purple-600 shrink-0" />,
    badge: 'CS301',
    title: 'Deep Learning',
    query: 'what are the lecture topics and labs in my deep learning course',
    pillBg: 'bg-pastel-purple/70 border-pastel-purple-border',
  },
  {
    icon: <Terminal className="w-3.5 h-3.5 text-emerald-600 shrink-0" />,
    badge: 'DS201',
    title: 'R Programming',
    query: 'for statistical programming using r how many chapters do we have and what are they',
    pillBg: 'bg-pastel-emerald/70 border-pastel-emerald-border',
  },
  {
    icon: <Layers className="w-3.5 h-3.5 text-amber-600 shrink-0" />,
    badge: 'CS309',
    title: 'Cloud Computing',
    query: 'what did we study in cloud computing week 3 and what is our group assignment',
    pillBg: 'bg-pastel-amber/70 border-pastel-amber-border',
  },
];

export const SocraticLab: React.FC<SocraticLabProps> = ({ onBack, courses = [] }) => {
  const starterPrompts = useMemo(() => {
    if (!courses || courses.length === 0) return STARTER_PROMPTS;
    const styles = [
      {
        icon: <BookOpen className="w-3.5 h-3.5 text-sky-600 shrink-0" />,
        pillBg: 'bg-pastel-blue/70 border-pastel-blue-border',
      },
      {
        icon: <Cpu className="w-3.5 h-3.5 text-purple-600 shrink-0" />,
        pillBg: 'bg-pastel-purple/70 border-pastel-purple-border',
      },
      {
        icon: <Terminal className="w-3.5 h-3.5 text-emerald-600 shrink-0" />,
        pillBg: 'bg-pastel-emerald/70 border-pastel-emerald-border',
      },
      {
        icon: <Layers className="w-3.5 h-3.5 text-amber-600 shrink-0" />,
        pillBg: 'bg-pastel-amber/70 border-pastel-amber-border',
      },
    ];
    return courses.slice(0, 4).map((c, idx) => {
      const display = formatCourseDisplay(c);
      const st = styles[idx % styles.length];
      return {
        icon: st.icon,
        badge: display.code,
        title: display.cleanTitle.length > 26 ? `${display.cleanTitle.slice(0, 24)}…` : display.cleanTitle,
        query: `What are the main chapters, lecture topics, and upcoming deadlines for ${display.code} ${display.cleanTitle}?`,
        pillBg: st.pillBg,
      };
    });
  }, [courses]);
  const [query, setQuery] = useState('');
  const [selectedModelId, setSelectedModelId] = useState<string>('gemini-3.5-flash-lite');
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const [modelSearch, setModelSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('All');
  const [isPlanMode, setIsPlanMode] = useState(false);
  const [loading, setLoading] = useState(false);
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);
  const [quotaAlert, setQuotaAlert] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [stageIndex, setStageIndex] = useState(0);

  const [sessions, setSessions] = useState<ChatSession[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) return JSON.parse(saved);
    } catch {
      // ignore
    }
    return [
      {
        id: 'session-default',
        title: 'Academic Study & Schedule Co-Pilot',
        timestamp: 'Just now',
        messages: [],
      },
    ];
  });

  const [activeSessionId, setActiveSessionId] = useState<string>(() => {
    return sessions[0]?.id || 'session-default';
  });

  const currentSession = sessions.find((s) => s.id === activeSessionId) || sessions[0];
  const messages = currentSession ? currentSession.messages : [];
  const chatBottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(sessions));
    } catch {
      // ignore
    }
  }, [sessions]);

  useEffect(() => {
    if (messages.length > 0 || loading) {
      chatBottomRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages.length, loading]);

  useEffect(() => {
    if (!loading) {
      setStageIndex(0);
      return;
    }
    const interval = setInterval(() => {
      setStageIndex((prev) => (prev + 1) % REASONING_STAGES.length);
    }, 1700);
    return () => clearInterval(interval);
  }, [loading]);

  const activeModel =
    AVAILABLE_TEST_MODELS.find((m) => m.id === selectedModelId) || AVAILABLE_TEST_MODELS[0];

  const handleCopyText = (id: string, text: string) => {
    try {
      navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 2000);
    } catch {
      // ignore
    }
  };

  const handleNewChat = () => {
    const newId = `session-${Date.now()}`;
    setSessions((prev) => [
      { id: newId, title: 'New Academic Discussion', timestamp: 'Just now', messages: [] },
      ...prev,
    ]);
    setActiveSessionId(newId);
    setQuery('');
  };

  const handleDeleteSession = (e: React.MouseEvent, idToDelete: string) => {
    e.stopPropagation();
    setSessions((prev) => {
      const filtered = prev.filter((s) => s.id !== idToDelete);
      if (filtered.length === 0) {
        return [
          {
            id: `session-${Date.now()}`,
            title: 'New Academic Discussion',
            timestamp: 'Just now',
            messages: [],
          },
        ];
      }
      return filtered;
    });
    if (activeSessionId === idToDelete) {
      const remaining = sessions.filter((s) => s.id !== idToDelete);
      if (remaining[0]) setActiveSessionId(remaining[0].id);
    }
  };

  const handleRunPipeline = async (overrideQuery?: string) => {
    const targetText = typeof overrideQuery === 'string' ? overrideQuery : query;
    if (!targetText.trim() || loading) return;

    const userText = targetText.trim();
    setQuery('');
    const timeStr = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

    const userMsg: Message = {
      id: `msg-${Date.now()}-u`,
      sender: 'user',
      text: userText,
      timestamp: timeStr,
    };

    setSessions((prev) =>
      prev.map((s) => {
        if (s.id === activeSessionId) {
          const isFirst = s.messages.length === 0;
          return {
            ...s,
            title: isFirst ? userText.slice(0, 38) + (userText.length > 38 ? '...' : '') : s.title,
            messages: [...s.messages, userMsg],
          };
        }
        return s;
      })
    );

    const historyPayload = messages.slice(-12).map((m) => ({
      role: m.sender,
      text: m.text,
    }));

    setLoading(true);

    try {
      const res = await sendSocraticQueryAPI(userText, 'general', selectedModelId, historyPayload, {
        surface: 'lab',
        isPlanMode,
      });
      let assistantMsg: Message;

      if (res && res.reply && res.reply.trim()) {
        if (res.quotaExhausted) {
          setQuotaAlert(`Quota reached for ${res.modelUsed || selectedModelId}. Switch models below.`);
        } else {
          setQuotaAlert(null);
        }

        assistantMsg = {
          id: `msg-${Date.now()}-a`,
          sender: 'assistant',
          text: res.reply,
          sources: res.sources,
          contextDoc: res.contextDocument,
          modelUsed: res.modelUsed || activeModel.name,
          isPlanMode: res.isPlanMode ?? isPlanMode,
          quotaExhausted: res.quotaExhausted,
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        };
      } else {
        assistantMsg = {
          id: `msg-${Date.now()}-a`,
          sender: 'assistant',
          text: `Based on your synced semester syllabi, I recommend breaking this topic into two 45-minute focused study blocks: first review the foundational theorem definitions, then walk through two worked examples before checking your rubric criteria.`,
          modelUsed: activeModel.name,
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        };
      }

      setSessions((prev) =>
        prev.map((s) =>
          s.id === activeSessionId ? { ...s, messages: [...s.messages, assistantMsg] } : s
        )
      );
    } catch {
      const fallbackMsg: Message = {
        id: `msg-${Date.now()}-a`,
        sender: 'assistant',
        text: `Local daemon is currently offline — once started, I can ground every answer directly in your scraped Moodle & Canvas PDFs.`,
        modelUsed: activeModel.name,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      };
      setSessions((prev) =>
        prev.map((s) =>
          s.id === activeSessionId ? { ...s, messages: [...s.messages, fallbackMsg] } : s
        )
      );
    } finally {
      setLoading(false);
    }
  };

  const filteredModels = AVAILABLE_TEST_MODELS.filter((m) => {
    const matchesSearch =
      m.name.toLowerCase().includes(modelSearch.toLowerCase()) ||
      m.id.toLowerCase().includes(modelSearch.toLowerCase()) ||
      m.description.toLowerCase().includes(modelSearch.toLowerCase());
    const matchesCat = selectedCategory === 'All' || m.category === selectedCategory;
    return matchesSearch && matchesCat;
  });

  const categories = ['All', 'Fast & Reliable', 'Open Instruction (Gemma)', 'Standard (High Demand)'];

  return (
    <main className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden p-4 md:p-6">
      <div className="max-w-3xl w-full mx-auto flex-1 flex flex-col min-h-0">
        {/* Top Controls Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4 shrink-0">
          <div className="flex items-center gap-2">
            <button
              onClick={onBack}
              className="btn-tactile flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-white/80 hover:bg-white border border-slate-200/80 text-slate-700 text-xs font-semibold cursor-pointer shadow-sm"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Calendar</span>
            </button>

            <button
              onClick={() => setIsHistoryOpen(!isHistoryOpen)}
              className={`btn-tactile flex items-center gap-1.5 px-3.5 py-2 rounded-full border text-xs font-semibold cursor-pointer shadow-sm ${
                isHistoryOpen
                  ? 'bg-blue-50 border-blue-200 text-blue-700'
                  : 'bg-white/80 hover:bg-white border-slate-200/80 text-slate-600'
              }`}
            >
              <History className="w-3.5 h-3.5" />
              <span>History ({sessions.length})</span>
            </button>
          </div>

          <button
            onClick={handleNewChat}
            className="btn-tactile flex items-center gap-1.5 px-4 py-2 rounded-full bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer shadow-md"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New Chat</span>
          </button>
        </div>

        {/* Slide-out History Drawer */}
        {isHistoryOpen && (
          <div className="glass-card rounded-3xl p-4 mb-4 shadow-glass shrink-0">
            <div className="flex items-center justify-between pb-2.5 border-b border-slate-200/70 mb-3">
              <span className="text-xs font-bold text-slate-800 uppercase tracking-wider flex items-center gap-2">
                <History className="w-3.5 h-3.5 text-blue-600" />
                Saved Discussions
              </span>
              <button
                onClick={() => setIsHistoryOpen(false)}
                className="text-xs font-semibold text-slate-500 hover:text-slate-800 cursor-pointer"
              >
                Close
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-48 overflow-y-auto">
              {sessions.map((sess) => {
                const isActive = sess.id === activeSessionId;
                return (
                  <div
                    key={sess.id}
                    onClick={() => {
                      setActiveSessionId(sess.id);
                      setIsHistoryOpen(false);
                    }}
                    className={`p-3 rounded-2xl border cursor-pointer flex items-center justify-between group transition-all ${
                      isActive
                        ? 'bg-pastel-blue/80 border-pastel-blue-border text-slate-900 shadow-sm'
                        : 'bg-white/75 border-slate-200/70 text-slate-700 hover:bg-white'
                    }`}
                  >
                    <div className="min-w-0 pr-2">
                      <div className="text-xs font-semibold truncate flex items-center gap-1.5">
                        <MessageSquare className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                        <span className="truncate">{sess.title}</span>
                      </div>
                      <div className="text-[10px] text-slate-400 mt-0.5">
                        {sess.messages.length} message{sess.messages.length !== 1 ? 's' : ''}
                      </div>
                    </div>
                    <button
                      onClick={(e) => handleDeleteSession(e, sess.id)}
                      className="opacity-0 group-hover:opacity-100 text-slate-400 hover:text-rose-500 p-1 rounded cursor-pointer"
                      title="Delete Chat"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Quota Alert */}
        {quotaAlert && (
          <div className="mb-3 p-3 rounded-2xl bg-pastel-amber border border-pastel-amber-border text-amber-900 text-xs font-medium flex items-center justify-between gap-2 shrink-0">
            <span>{quotaAlert}</span>
            <button onClick={() => setQuotaAlert(null)} className="cursor-pointer font-bold px-1">
              ✕
            </button>
          </div>
        )}

        {/* Scrollable Middle Area (Empty State OR Conversation Stream) */}
        <div className="flex-1 min-h-0 overflow-y-auto pr-1 flex flex-col">
          {/* Empty State */}
          {messages.length === 0 && (
            <div className="text-center my-auto py-8">
              <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-white/80 border border-white shadow-sm mb-4">
                <Sparkles className="w-3.5 h-3.5 text-blue-600" />
                <span className="text-xs font-semibold text-slate-700">
                  AI Academic &amp; Schedule Co-Pilot
                </span>
              </div>
              <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-slate-900 mb-2">
                What will you master today?
              </h1>
              <p className="text-slate-500 text-sm mb-6 max-w-lg mx-auto">
                Ask about any synced course syllabus, rubric breakdown, or ask me to optimize your
                weekly calendar.
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2.5">
                {starterPrompts.map((p) => (
                  <button
                    key={p.badge}
                    onClick={() => handleRunPipeline(p.query)}
                    className={`btn-tactile flex items-center gap-2 px-3.5 py-2 rounded-full border ${p.pillBg} text-slate-800 text-xs font-semibold cursor-pointer shadow-sm`}
                  >
                    {p.icon}
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-600">
                      {p.badge}
                    </span>
                    <span>{p.title}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Conversation Stream */}
          {messages.length > 0 && (
            <div className="space-y-3.5 pb-4">
              {messages.map((msg) => (
                <div
                  key={msg.id}
                  className={`group p-4 rounded-3xl border text-sm leading-relaxed transition-all select-text ${
                    msg.sender === 'user'
                      ? 'bg-white/90 border-white text-slate-800 ml-10 shadow-sm'
                      : 'bg-white/75 backdrop-blur-md border-white/90 text-slate-800 mr-8 shadow-glass-subtle'
                  }`}
                >
                  <div className="flex items-center gap-2 mb-1.5 text-xs text-slate-500">
                    {msg.sender === 'user' ? (
                      <>
                        <User className="w-3.5 h-3.5 text-blue-600" />
                        <span className="font-semibold text-slate-700">You</span>
                      </>
                    ) : (
                      <>
                        <Bot className="w-3.5 h-3.5 text-blue-600" />
                        <span className="text-blue-700 font-bold">AI Assistant</span>
                        {msg.modelUsed && (
                          <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200/70">
                            {msg.modelUsed}
                          </span>
                        )}
                        {msg.isPlanMode && (
                          <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-pastel-amber text-amber-800 border border-pastel-amber-border">
                            Plan Mode
                          </span>
                        )}
                        <button
                          onClick={() => handleCopyText(msg.id, msg.text)}
                          className="ml-auto flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold text-slate-500 hover:text-slate-800 bg-slate-100 opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"
                        >
                          {copiedId === msg.id ? (
                            <>
                              <Check className="w-3 h-3 text-emerald-600" />
                              <span>Copied</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-3 h-3" />
                              <span>Copy</span>
                            </>
                          )}
                        </button>
                      </>
                    )}
                    <span className="text-[10px] text-slate-400 ml-auto">{msg.timestamp}</span>
                  </div>

                  {msg.sender === 'assistant' ? (
                    <MathMarkdown content={msg.text} />
                  ) : (
                    <div className="whitespace-pre-wrap text-slate-700">{msg.text}</div>
                  )}

                  {msg.sender === 'assistant' && msg.sources && msg.sources.length > 0 && (
                    <div className="mt-3 pt-2.5 border-t border-slate-200/70 flex flex-wrap items-center gap-1.5">
                      {msg.sources.map((src, idx) => (
                        <span
                          key={`${src.courseCode}-${src.fileName}-${idx}`}
                          className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-slate-100/90 border border-slate-200/80 text-[10px] font-medium text-slate-600"
                        >
                          <FileText className="w-3 h-3 text-blue-600 shrink-0" />
                          <span className="font-bold text-slate-700">{src.courseCode}</span>
                          <span className="text-slate-400">·</span>
                          <span className="truncate max-w-[220px]">{src.fileName}</span>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              ))}

              {loading && (
                <div className="p-4 rounded-3xl bg-white/80 border border-white mr-8 shadow-glass-subtle">
                  <div className="flex items-center gap-2 mb-3 text-xs">
                    <Loader2 className="w-4 h-4 text-blue-600 animate-spin" />
                    <span className="font-bold text-blue-700">{REASONING_STAGES[stageIndex]}</span>
                  </div>
                  <div className="space-y-2">
                    <div className="h-3 w-11/12 rounded-full shimmer-skeleton" />
                    <div className="h-3 w-4/5 rounded-full shimmer-skeleton" />
                    <div className="h-3 w-2/3 rounded-full shimmer-skeleton" />
                  </div>
                </div>
              )}
              <div ref={chatBottomRef} />
            </div>
          )}
        </div>

        {/* Interactive Prompt Composer (Always Pinned at Bottom) */}
        <div className="glass-card rounded-3xl p-4 shadow-glass shrink-0 mt-3 relative z-10">
          <textarea
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                handleRunPipeline();
              }
            }}
            className="w-full bg-transparent border-0 resize-none text-slate-800 placeholder-slate-400 focus:ring-0 text-sm leading-relaxed p-1 outline-none"
            placeholder="Ask AI Assistant about any course, deadline, or concept..."
            rows={2}
          />

          <div className="mt-2 pt-3 border-t border-slate-200/70 flex flex-wrap items-center justify-between gap-3">
            <div className="relative">
              <button
                type="button"
                onClick={() => setIsDropdownOpen(!isDropdownOpen)}
                className="flex items-center gap-2 px-3 py-1.5 rounded-full bg-white/85 hover:bg-white border border-slate-200/80 text-xs font-semibold text-slate-700 cursor-pointer shadow-sm"
              >
                <Zap className="w-3.5 h-3.5 text-amber-500 fill-amber-400" />
                <span className="max-w-[150px] truncate">{activeModel.name}</span>
                <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
              </button>

              {isDropdownOpen && (
                <div className="absolute left-0 bottom-full mb-2 w-80 max-w-[85vw] bg-white/95 backdrop-blur-xl border border-slate-200 rounded-2xl shadow-2xl p-3 z-50 text-xs">
                  <div className="relative mb-2">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
                    <input
                      type="text"
                      value={modelSearch}
                      onChange={(e) => setModelSearch(e.target.value)}
                      placeholder="Search models..."
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl pl-8 pr-3 py-1.5 text-xs text-slate-800 outline-none focus:border-blue-500"
                    />
                  </div>
                  <div className="flex gap-1 overflow-x-auto pb-2 mb-2 border-b border-slate-100 text-[10px]">
                    {categories.map((cat) => (
                      <button
                        key={cat}
                        onClick={() => setSelectedCategory(cat)}
                        className={`px-2 py-0.5 rounded-lg whitespace-nowrap cursor-pointer font-semibold ${
                          selectedCategory === cat
                            ? 'bg-blue-50 text-blue-700 border border-blue-200/70'
                            : 'bg-slate-100 text-slate-500 hover:text-slate-800'
                        }`}
                      >
                        {cat.split(' ')[0]}
                      </button>
                    ))}
                  </div>
                  <div className="space-y-1.5 max-h-56 overflow-y-auto">
                    {filteredModels.map((m) => {
                      const isSelected = selectedModelId === m.id;
                      return (
                        <div
                          key={m.id}
                          onClick={() => {
                            setSelectedModelId(m.id);
                            setIsDropdownOpen(false);
                          }}
                          className={`p-2.5 rounded-xl border cursor-pointer flex items-start justify-between gap-2 ${
                            isSelected
                              ? 'bg-pastel-blue/80 border-pastel-blue-border'
                              : 'bg-white border-slate-100 hover:bg-slate-50'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="font-bold text-slate-800 truncate">{m.name}</div>
                            <p className="text-[11px] text-slate-500 line-clamp-1">{m.description}</p>
                          </div>
                          {isSelected && <CheckCircle2 className="w-4 h-4 text-blue-600 shrink-0" />}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setIsPlanMode(!isPlanMode)}
                className={`text-xs font-semibold px-3 py-1.5 rounded-full cursor-pointer transition-all ${
                  isPlanMode
                    ? 'bg-pastel-amber text-amber-800 border border-pastel-amber-border'
                    : 'text-slate-500 hover:bg-white/80'
                }`}
              >
                💡 Plan
              </button>
              <button
                type="button"
                onClick={() => handleRunPipeline()}
                disabled={loading || !query.trim()}
                className="flex items-center gap-1.5 px-4 py-2 rounded-full bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold shadow-md cursor-pointer disabled:opacity-50"
              >
                {loading ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Send className="w-3.5 h-3.5" />
                )}
                <span>Send</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </main>
  );
};
