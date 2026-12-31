'use client';

import React, { useState, useEffect, useRef } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  X,
  Minus,
  Send,
  ArrowRight,
  ExternalLink,
  RotateCcw,
  MessageSquare,
  BotMessageSquare,
  Package,
  FileText,
  PhoneCall,
  Search,
} from 'lucide-react';
import { ProductCardSuggestion } from '@/app/api/chat/route';
import { getVersionedImageUrl, advanceImageFallbackOnElement, FALLBACK_PRODUCT_IMAGE } from '@/lib/utils/image';

interface Message {
  id: string;
  sender: 'user' | 'assistant';
  text: string;
  timestamp: string;
  productCards?: ProductCardSuggestion[];
  quickLinks?: Array<{ title: string; url: string; external?: boolean }>;
  suggestedActions?: string[];
}

const INITIAL_WELCOME_TEXT =
  "Welcome to the OfficeBazzar Procurement Desk 👋\n\nWe assist corporate purchase managers, facility teams, and institutions across India with bulk wholesale pricing, 100% GST invoices, and delivery schedules.\n\nHow can we help your office today?";

const DEFAULT_SUGGESTIONS = [
  'Request Bulk Quotation',
  'Housekeeping & Hygiene Products',
  'Copier Paper & Office Stationery',
  'Contact Royapettah Sales Desk',
];

/**
 * Helper to clamp robot coordinates strictly within the visible viewport bounds
 */
function clampPosition(
  x: number,
  y: number,
  width: number = 80,
  height: number = 96,
  margin: number = 12
) {
  if (typeof window === 'undefined') return { x, y };
  const minX = margin;
  const maxX = Math.max(margin, window.innerWidth - width - margin);
  const minY = margin;
  const maxY = Math.max(margin, window.innerHeight - height - margin);
  return {
    x: Math.min(Math.max(x, minX), maxX),
    y: Math.min(Math.max(y, minY), maxY),
  };
}

function createMessageId(prefix: string): string {
  return `${prefix}-${Date.now()}`;
}

function formatCurrentTime(): string {
  return new Date().toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

export default function BazzarAIChatbot() {
  const pathname = usePathname();
  const [isAdminHost, setIsAdminHost] = useState(false);
  const [isMounted, setIsMounted] = useState(false);
  const [isOpen, setIsOpen] = useState(false);
  const [inputMessage, setInputMessage] = useState('');
  const [isTyping, setIsTyping] = useState(false);
  const [launcherImgFailed, setLauncherImgFailed] = useState(false);

  useEffect(() => {
    if (typeof window !== 'undefined' && window.location.hostname.includes('admin.officebazzar.com')) {
      setIsAdminHost(true);
    }
  }, []);

  const isHiddenOnAdmin =
    pathname?.startsWith('/blog-admin-panel') ||
    pathname?.startsWith('/product-admin-panel') ||
    pathname?.startsWith('/analytics-admin-panel') ||
    pathname === '/admin' ||
    pathname?.startsWith('/admin/') ||
    isAdminHost;

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const timer = setTimeout(() => {
      setIsMounted(true);
    }, 1200);
    return () => clearTimeout(timer);
  }, []);

  // Draggable robot position and animation states
  const [position, setPosition] = useState<{ x: number; y: number } | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isWaving, setIsWaving] = useState(false);
  const robotRef = useRef<HTMLDivElement>(null);
  const dragStartRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    initialX: number;
    initialY: number;
  } | null>(null);
  const hasMovedRef = useRef<boolean>(false);

  // Restore and clamp position from localStorage
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const getRobotSize = () => {
      const isMobile = window.innerWidth < 640;
      return {
        w: isMobile ? 64 : 80,
        h: isMobile ? 80 : 96,
      };
    };

    const size = getRobotSize();
    const defaultX = Math.max(12, window.innerWidth - size.w - 24);
    const defaultY = Math.max(12, window.innerHeight - size.h - 24);

    try {
      const saved = localStorage.getItem('bazzar_ai_position');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (typeof parsed?.x === 'number' && typeof parsed?.y === 'number') {
          setPosition(clampPosition(parsed.x, parsed.y, size.w, size.h));
        } else {
          setPosition({ x: defaultX, y: defaultY });
        }
      } else {
        setPosition({ x: defaultX, y: defaultY });
      }
    } catch {
      setPosition({ x: defaultX, y: defaultY });
    }

    // Viewport resize listener: ensure robot remains within visible screen bounds
    const handleResize = () => {
      const currentSize = getRobotSize();
      setPosition((prev) => {
        if (!prev) return null;
        return clampPosition(prev.x, prev.y, currentSize.w, currentSize.h);
      });
    };

    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // Periodic subtle attention animation every 25 seconds when idle
  useEffect(() => {
    if (isOpen) return;
    let waveTimer: NodeJS.Timeout | null = null;
    const interval = setInterval(() => {
      setIsWaving(true);
      if (waveTimer) clearTimeout(waveTimer);
      waveTimer = setTimeout(() => setIsWaving(false), 1400);
    }, 25000);
    return () => {
      clearInterval(interval);
      if (waveTimer) clearTimeout(waveTimer);
    };
  }, [isOpen]);

  // Unified Mouse & Touch Dragging via Pointer Events
  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;

    // Prevent default touch scrolling when dragging the robot
    e.preventDefault();

    const isMobile = window.innerWidth < 640;
    const w = isMobile ? 64 : 80;
    const h = isMobile ? 80 : 96;

    const startX = e.clientX;
    const startY = e.clientY;

    const initialPos = position || {
      x: Math.max(12, window.innerWidth - w - 24),
      y: Math.max(12, window.innerHeight - h - 24),
    };

    hasMovedRef.current = false;
    dragStartRef.current = {
      pointerId: e.pointerId,
      startX,
      startY,
      initialX: initialPos.x,
      initialY: initialPos.y,
    };

    setIsDragging(true);

    const onPointerMove = (moveEvent: PointerEvent) => {
      if (!dragStartRef.current || moveEvent.pointerId !== dragStartRef.current.pointerId) return;

      const deltaX = moveEvent.clientX - dragStartRef.current.startX;
      const deltaY = moveEvent.clientY - dragStartRef.current.startY;

      // Distance threshold of 6px to separate drag from click
      if (!hasMovedRef.current && (Math.abs(deltaX) > 6 || Math.abs(deltaY) > 6)) {
        hasMovedRef.current = true;
      }

      const rawX = dragStartRef.current.initialX + deltaX;
      const rawY = dragStartRef.current.initialY + deltaY;

      const clamped = clampPosition(rawX, rawY, w, h);
      setPosition(clamped);
    };

    const onPointerUp = (upEvent: PointerEvent) => {
      if (!dragStartRef.current || upEvent.pointerId !== dragStartRef.current.pointerId) return;

      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);

      const moved = hasMovedRef.current;
      dragStartRef.current = null;
      setIsDragging(false);

      if (moved) {
        // Persist final position in localStorage
        setPosition((curr) => {
          if (curr) {
            try {
              localStorage.setItem('bazzar_ai_position', JSON.stringify(curr));
            } catch {}
          }
          return curr;
        });
      } else {
        // Simple tap / click without drag -> Open chatbot
        handleOpen();
      }
    };

    window.addEventListener('pointermove', onPointerMove, { passive: false });
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
  };

  const handleKeyDownLauncher = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      handleOpen();
    }
  };

  const [messages, setMessages] = useState<Message[]>([
    {
      id: 'msg-welcome',
      sender: 'assistant',
      text: INITIAL_WELCOME_TEXT,
      timestamp: new Date().toLocaleTimeString('en-IN', {
        hour: '2-digit',
        minute: '2-digit',
      }),
      suggestedActions: DEFAULT_SUGGESTIONS,
      quickLinks: [
        { title: 'Browse Catalog', url: '/categories' },
        { title: 'Bulk Order Form', url: '/bulk-orders' },
        { title: 'Quotation Cart', url: '/quote-cart' },
      ],
    },
  ]);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Auto-scroll to bottom of message list
  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  useEffect(() => {
    if (isOpen) {
      scrollToBottom();
      // Auto-focus input on desktop
      if (window.innerWidth > 768) {
        inputRef.current?.focus();
      }
    }
  }, [messages, isOpen, isTyping]);

  // Handle ESC key to close/minimize chat
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isOpen) {
        setIsOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen]);

  const handleOpen = () => {
    setIsOpen(true);
  };

  const handleClose = () => {
    setIsOpen(false);
  };

  const handleMinimize = () => {
    setIsOpen(false);
  };

  const handleResetConversation = () => {
    setMessages([
      {
        id: 'msg-welcome',
        sender: 'assistant',
        text: INITIAL_WELCOME_TEXT,
        timestamp: formatCurrentTime(),
        suggestedActions: DEFAULT_SUGGESTIONS,
        quickLinks: [
          { title: 'Browse Catalog', url: '/categories' },
          { title: 'Bulk Order Form', url: '/bulk-orders' },
          { title: 'Quotation Cart', url: '/quote-cart' },
        ],
      },
    ]);
  };

  const handleSendMessage = async (contentToSend: string) => {
    const trimmed = contentToSend.trim();
    if (!trimmed || isTyping) return;

    const userMessage: Message = {
      id: createMessageId('usr'),
      sender: 'user',
      text: trimmed,
      timestamp: formatCurrentTime(),
    };

    setMessages((prev) => [...prev, userMessage]);
    setInputMessage('');
    setIsTyping(true);

    // Prepare conversation history (last 8 turns) for multi-turn Gemini context
    const historyPayload = messages
      .filter((m) => m.id !== 'msg-welcome' && m.text && m.text.trim())
      .slice(-8)
      .map((m) => ({
        role: m.sender,
        content: m.text,
      }));

    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: trimmed, history: historyPayload }),
      });

      const data = await res.json();

      const assistantMessage: Message = {
        id: createMessageId('ast'),
        sender: 'assistant',
        text: data.reply || "I'm here to assist you with office supplies. How can I help?",
        timestamp: formatCurrentTime(),
        productCards: data.productCards,
        quickLinks: data.quickLinks,
        suggestedActions: data.suggestedActions || DEFAULT_SUGGESTIONS,
      };

      setMessages((prev) => [...prev, assistantMessage]);
    } catch {
      setMessages((prev) => [
        ...prev,
        {
          id: createMessageId('err'),
          sender: 'assistant',
          text:
            "I'm currently unable to reach the server, but our customer support desk is ready to help at **+91 7200800040** or **sales4@officebazzar.com**.",
          timestamp: formatCurrentTime(),
          suggestedActions: ['Find Products', 'Contact Support', 'Get a Quotation'],
          quickLinks: [
            { title: 'Contact Support', url: '/contact' },
            { title: 'Call 7200800040', url: 'tel:7200800040', external: true },
          ],
        },
      ]);
    } finally {
      setIsTyping(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    handleSendMessage(inputMessage);
  };

  const handleSuggestionClick = (suggestion: string) => {
    handleSendMessage(suggestion);
  };

  if (!isMounted || isHiddenOnAdmin) return null;

  return (
    <>
      {/* 1. FLOATING 3D ROBOT AVATAR LAUNCHER (Fully draggable across viewport, saved in localStorage, smooth animations) */}
      {!isOpen && (
        <div
          ref={robotRef}
          onPointerDown={handlePointerDown}
          onKeyDown={handleKeyDownLauncher}
          role="button"
          tabIndex={0}
          aria-label="Open Bazzar AI Chatbot (Click to open, drag to reposition)"
          aria-expanded={isOpen}
          style={
            position
              ? {
                  position: 'fixed',
                  left: `${position.x}px`,
                  top: `${position.y}px`,
                  touchAction: 'none',
                }
              : {
                  position: 'fixed',
                  right: '24px',
                  bottom: '24px',
                  touchAction: 'none',
                }
          }
          className={`z-50 select-none group w-[76px] h-[76px] sm:w-[84px] sm:h-[84px] bg-transparent outline-hidden focus-visible:ring-2 focus-visible:ring-[#00447C] focus-visible:ring-offset-2 rounded-2xl flex items-center justify-center ${
            isDragging ? 'cursor-grabbing' : 'cursor-grab'
          }`}
        >
          {launcherImgFailed ? (
            <div className="w-14 h-14 rounded-[18px] bg-[#00447C] text-white flex items-center justify-center">
              <BotMessageSquare className="w-7 h-7 text-white pointer-events-none" strokeWidth={2} aria-hidden="true" />
            </div>
          ) : (
            <Image
              src="/images/officebazzar-chatbot.png?v=green-ob"
              alt="Office Bazzar Assistant"
              width={84}
              height={84}
              unoptimized
              priority
              draggable={false}
              onError={() => setLauncherImgFailed(true)}
              className="w-full h-full object-contain pointer-events-none select-none"
            />
          )}
          <span
            aria-hidden="true"
            className="absolute top-0.5 right-0.5 w-3.5 h-3.5 bg-[#10B981] ring-2 ring-white rounded-full"
          />
        </div>
      )}

      {/* 2. CHATBOT OPEN INTERFACE */}
      {isOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="OfficeBazzar Procurement Desk"
          className="fixed z-50 bottom-2 right-2 left-2 sm:left-auto sm:bottom-6 sm:right-6 w-auto sm:w-[420px] h-[88vh] sm:h-[620px] max-h-[700px] bg-slate-50 rounded-3xl shadow-2xl border border-slate-200 flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-200"
        >
          {/* A. HEADER: Grounded Corporate Header */}
          <div className="bg-[#0B2545] text-white p-3.5 sm:p-4 border-b border-slate-700/60 shadow-xs flex items-center justify-between shrink-0">
            <div className="flex items-center space-x-3 min-w-0">
              {/* Crisp OB Assistant Header Avatar */}
              <div className="relative w-10 h-10 rounded-xl bg-white/10 border border-white/15 shrink-0 flex items-center justify-center p-0.5">
                {launcherImgFailed ? (
                  <BotMessageSquare className="w-5 h-5 text-white pointer-events-none" strokeWidth={1.75} aria-hidden="true" />
                ) : (
                  <Image
                    src="/images/officebazzar-chatbot.png?v=green-ob"
                    alt="Office Bazzar Assistant"
                    width={36}
                    height={36}
                    unoptimized
                    draggable={false}
                    onError={() => setLauncherImgFailed(true)}
                    className="w-full h-full object-contain pointer-events-none select-none"
                  />
                )}
                <span className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 bg-emerald-400 border-2 border-[#0B2545] rounded-full" />
              </div>

              {/* Title & Location/Hours */}
              <div className="min-w-0">
                <div className="flex items-center space-x-2">
                  <h3 className="font-bold text-sm sm:text-base tracking-tight truncate text-white">
                    Bazzar AI
                  </h3>
                  <span className="inline-flex items-center px-1.5 py-0.2 text-[9px] font-bold uppercase tracking-wider bg-emerald-500/20 text-emerald-300 rounded border border-emerald-400/30">
                    Live
                  </span>
                </div>
                <p className="text-[11px] text-slate-300 truncate font-normal">
                  Royapettah, Chennai • Mon–Sat 9:00 AM–6:30 PM
                </p>
              </div>
            </div>

            {/* Window Controls */}
            <div className="flex items-center space-x-1 shrink-0 ml-2">
              <button
                type="button"
                onClick={handleResetConversation}
                className="p-1.5 text-slate-300 hover:text-white hover:bg-slate-800 rounded-lg transition-colors cursor-pointer"
                title="Restart Conversation"
                aria-label="Restart Conversation"
              >
                <RotateCcw className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={handleMinimize}
                className="p-1.5 text-slate-300 hover:text-white hover:bg-slate-800 rounded-lg transition-colors cursor-pointer"
                title="Minimize Chat"
                aria-label="Minimize Chat"
              >
                <Minus className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={handleClose}
                className="p-1.5 text-slate-300 hover:text-white hover:bg-rose-600 rounded-lg transition-colors cursor-pointer"
                title="Close Chat"
                aria-label="Close Chat"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* B. CHAT BODY */}
          {/* Messages Container (Smooth scroll with hidden native scrollbar) */}
          <div
            className="flex-1 overflow-y-auto overflow-x-hidden scrollbar-none bazzar-chat-messages p-3.5 sm:p-4 space-y-3.5 text-xs bg-slate-50"
            style={{
              scrollbarWidth: 'none',
              msOverflowStyle: 'none',
            }}
          >
                {messages.map((msg) => (
                  <div
                    key={msg.id}
                    className={`flex items-start gap-2.5 animate-in fade-in duration-200 ${
                      msg.sender === 'user' ? 'justify-end' : 'justify-start'
                    }`}
                  >
                    {/* Assistant Avatar */}
                    {msg.sender === 'assistant' && (
                      <div className="w-8 h-8 rounded-lg bg-white border border-slate-200 shrink-0 mt-0.5 flex items-center justify-center p-0.5">
                        {launcherImgFailed ? (
                          <BotMessageSquare className="w-4 h-4 text-[#004b87] pointer-events-none" strokeWidth={1.75} aria-hidden="true" />
                        ) : (
                          <Image
                            src="/images/officebazzar-chatbot.png?v=green-ob"
                            alt="Office Bazzar Assistant"
                            width={28}
                            height={28}
                            unoptimized
                            draggable={false}
                            onError={() => setLauncherImgFailed(true)}
                            className="w-full h-full object-contain pointer-events-none select-none"
                          />
                        )}
                      </div>
                    )}

                    {/* Message Bubble */}
                    <div
                      className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 shadow-2xs leading-relaxed ${
                        msg.sender === 'user'
                          ? 'bg-blue-900 text-white rounded-br-xs font-medium'
                          : 'bg-white text-slate-800 border border-slate-200/90 rounded-tl-xs'
                      }`}
                    >
                      {/* Markdown-like simple formatting */}
                      <div className="whitespace-pre-wrap font-sans text-xs">
                        {renderFormattedText(msg.text)}
                      </div>

                      {/* Product Recommendation Cards (if returned) */}
                      {msg.productCards && msg.productCards.length > 0 && (
                        <div className="mt-2.5 space-y-2 pt-2 border-t border-slate-100">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                            Recommended Products
                          </span>
                          <div className="grid grid-cols-1 gap-2">
                            {msg.productCards.map((prod) => (
                              <Link
                                key={prod.id}
                                href={prod.url}
                                onClick={handleClose}
                                className="p-2 bg-slate-50 hover:bg-blue-50 border border-slate-200 hover:border-blue-300 rounded-xl flex items-center gap-2.5 transition-all group"
                              >
                                {prod.imageUrl ? (
                                  <div className="w-10 h-10 bg-white rounded-lg p-1 border border-slate-200 shrink-0 flex items-center justify-center">
                                    <Image
                                      ref={(el) => {
                                        if (el && el.complete && el.naturalWidth === 0) {
                                          advanceImageFallbackOnElement(el, [getVersionedImageUrl(prod.imageUrl), getVersionedImageUrl(FALLBACK_PRODUCT_IMAGE)]);
                                        }
                                      }}
                                      src={getVersionedImageUrl(prod.imageUrl)}
                                      alt={prod.name}
                                      width={40}
                                      height={40}
                                      className="max-h-full max-w-full object-contain"
                                      onLoad={(e) => {
                                        if (e.currentTarget.naturalWidth === 0) {
                                          advanceImageFallbackOnElement(e.currentTarget, [getVersionedImageUrl(prod.imageUrl), getVersionedImageUrl(FALLBACK_PRODUCT_IMAGE)]);
                                        }
                                      }}
                                      onError={(e) => {
                                        advanceImageFallbackOnElement(e.currentTarget, [getVersionedImageUrl(prod.imageUrl), getVersionedImageUrl(FALLBACK_PRODUCT_IMAGE)]);
                                      }}
                                    />
                                  </div>
                                ) : (
                                  <div className="w-10 h-10 bg-blue-100 text-blue-900 rounded-lg flex items-center justify-center shrink-0">
                                    <Package className="w-5 h-5" />
                                  </div>
                                )}
                                <div className="min-w-0 flex-1">
                                  <div className="font-bold text-slate-900 group-hover:text-blue-900 truncate text-[11px]">
                                    {prod.name}
                                  </div>
                                  <div className="text-[10px] text-slate-500 font-mono">
                                    {prod.packSize} • {prod.sku}
                                  </div>
                                </div>
                                <ArrowRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-blue-900 shrink-0" />
                              </Link>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* Quick Action Navigation Links */}
                      {msg.quickLinks && msg.quickLinks.length > 0 && (
                        <div className="mt-2.5 flex flex-wrap gap-1.5 pt-2 border-t border-slate-100">
                          {msg.quickLinks.map((link, idx) => (
                            <Link
                              key={idx}
                              href={link.url}
                              target={link.external ? '_blank' : undefined}
                              rel={link.external ? 'noopener noreferrer' : undefined}
                              onClick={link.external ? undefined : handleClose}
                              className="inline-flex items-center space-x-1 px-2.5 py-1 bg-blue-50 hover:bg-blue-100 text-blue-900 font-semibold rounded-lg text-[10px] transition-colors border border-blue-200/60"
                            >
                              <span>{link.title}</span>
                              {link.external ? (
                                <ExternalLink className="w-2.5 h-2.5" />
                              ) : (
                                <ArrowRight className="w-2.5 h-2.5" />
                              )}
                            </Link>
                          ))}
                        </div>
                      )}

                      {/* Timestamp */}
                      <div
                        className={`text-[9px] mt-1 text-right ${
                          msg.sender === 'user' ? 'text-blue-200' : 'text-slate-400'
                        }`}
                      >
                        {msg.timestamp}
                      </div>
                    </div>
                  </div>
                ))}

                {/* Assistant Typing Indicator */}
                {isTyping && (
                  <div className="flex items-center space-x-2 text-slate-400 animate-in fade-in">
                    <div className="w-7 h-7 rounded-lg bg-white border border-slate-200 shrink-0 flex items-center justify-center p-0.5">
                      {launcherImgFailed ? (
                        <BotMessageSquare className="w-3.5 h-3.5 text-[#004b87] pointer-events-none" strokeWidth={1.75} aria-hidden="true" />
                      ) : (
                        <Image
                          src="/images/officebazzar-chatbot.png?v=green-ob"
                          alt="Office Bazzar Assistant"
                          width={24}
                          height={24}
                          unoptimized
                          draggable={false}
                          onError={() => setLauncherImgFailed(true)}
                          className="w-full h-full object-contain pointer-events-none select-none"
                        />
                      )}
                    </div>
                    <div className="bg-white border border-slate-200 rounded-2xl px-3.5 py-2 flex items-center space-x-1 shadow-2xs">
                      <div className="w-1.5 h-1.5 bg-blue-600 rounded-full animate-bounce" />
                      <div
                        className="w-1.5 h-1.5 bg-blue-600 rounded-full animate-bounce"
                        style={{ animationDelay: '0.15s' }}
                      />
                      <div
                        className="w-1.5 h-1.5 bg-blue-600 rounded-full animate-bounce"
                        style={{ animationDelay: '0.3s' }}
                      />
                    </div>
                  </div>
                )}

                <div ref={messagesEndRef} />
              </div>

              {/* C. SUGGESTED ACTION CHIPS */}
              {messages.length > 0 &&
                messages[messages.length - 1].suggestedActions && (
                  <div className="p-2.5 bg-white border-t border-slate-200/70 overflow-x-auto scrollbar-none flex items-center gap-1.5">
                    {messages[messages.length - 1].suggestedActions!.map((action, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => handleSuggestionClick(action)}
                        className="whitespace-nowrap px-3 py-1 rounded-full text-[11px] font-semibold bg-slate-100 hover:bg-blue-50 text-slate-700 hover:text-blue-900 border border-slate-200 hover:border-blue-300 transition-all flex items-center space-x-1 shrink-0 shadow-2xs"
                      >
                        {getActionIcon(action)}
                        <span>{action}</span>
                      </button>
                    ))}
                  </div>
                )}

              {/* D. INPUT FORM */}
              <form
                onSubmit={handleSubmit}
                className="p-3 bg-white border-t border-slate-200 flex items-center gap-2"
              >
                <input
                  ref={inputRef}
                  type="text"
                  value={inputMessage}
                  onChange={(e) => setInputMessage(e.target.value)}
                  placeholder="Ask about products, bulk pricing, quotes..."
                  className="flex-1 py-2 px-3.5 text-xs bg-slate-50 border border-slate-300 rounded-xl text-slate-900 focus:bg-white focus:border-blue-600 focus:outline-hidden transition-colors"
                />
                <button
                  type="submit"
                  disabled={!inputMessage.trim() || isTyping}
                  className="p-2.5 bg-blue-900 hover:bg-blue-950 disabled:bg-slate-300 text-white rounded-xl shadow-xs transition-colors flex items-center justify-center cursor-pointer disabled:cursor-not-allowed"
                  aria-label="Send message"
                >
                  <Send className="w-4 h-4" />
                </button>
              </form>

              {/* E. FOOTER BRANDING */}
              <div className="py-1 px-3 bg-slate-100 border-t border-slate-200/50 text-[10px] text-slate-400 text-center flex items-center justify-center space-x-1">
                <span>OfficeBazzar B2B Commerce</span>
                <span>&bull;</span>
                <span className="text-emerald-600 font-semibold">100% Verified Catalog</span>
              </div>
        </div>
      )}
    </>
  );
}

function getActionIcon(action: string) {
  const lower = String(action ?? '').toLowerCase();
  if (lower.includes('find') || lower.includes('product') || lower.includes('search')) {
    return <Search className="w-3 h-3 text-blue-700" />;
  }
  if (lower.includes('bulk') || lower.includes('order')) {
    return <Package className="w-3 h-3 text-emerald-700" />;
  }
  if (lower.includes('quote') || lower.includes('rfq')) {
    return <FileText className="w-3 h-3 text-amber-700" />;
  }
  if (lower.includes('contact') || lower.includes('call') || lower.includes('support')) {
    return <PhoneCall className="w-3 h-3 text-indigo-700" />;
  }
  return <MessageSquare className="w-3 h-3 text-slate-500" />;
}

/**
 * Lightweight formatting for bold, bullets, and line breaks
 */
function renderFormattedText(rawText: string) {
  const lines = rawText.split('\n');
  return lines.map((line, lIdx) => {
    // Process **bold**
    const parts = line.split(/(\*\*.*?\*\*)/g);
    return (
      <span key={lIdx} className="block leading-relaxed">
        {parts.map((part, pIdx) => {
          if (part.startsWith('**') && part.endsWith('**')) {
            return (
              <strong key={pIdx} className="font-bold text-slate-900">
                {part.slice(2, -2)}
              </strong>
            );
          }
          if (part.startsWith('### ')) {
            return (
              <span key={pIdx} className="font-extrabold text-blue-950 block text-[13px] mt-1 mb-0.5">
                {part.slice(4)}
              </span>
            );
          }
          return part;
        })}
      </span>
    );
  });
}

