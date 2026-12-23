"use client";

import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, type UIMessage } from "ai";
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Clock,
  CloudRain,
  Mic,
  MicOff,
  Minus,
  Plus,
  Radio,
  RotateCcw,
  Send,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Square,
  Trash2,
  Volume2,
  VolumeX,
  Wrench,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { SafeUser } from "@/lib/auth";
import type { CartView } from "@/lib/services/cart";
import type { UsualPick } from "@/lib/services/usual";
import type { SuggestionResponse } from "@/lib/suggestions";

interface SpeechRecLike {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}

type ToolPart = {
  type: string;
  toolName?: string;
  state?: string;
  input?: unknown;
  output?: unknown;
  errorText?: string;
};

function getToolNameFromPart(part: ToolPart): string {
  if (part.toolName) return part.toolName;
  return part.type.startsWith("tool-") ? part.type.slice(5) : part.type;
}

function isToolError(part: ToolPart): boolean {
  if (part.state === "output-error" || part.errorText) return true;
  const out = part.output as { isError?: boolean; content?: Array<{ text?: string }> } | undefined;
  if (out?.isError) return true;
  const text = out?.content?.[0]?.text;
  if (typeof text === "string" && text.includes('"error":true')) return true;
  return false;
}

function ToolCallTrace({ part }: { part: ToolPart }) {
  const [open, setOpen] = useState(false);
  const name = getToolNameFromPart(part);
  const failed = isToolError(part);
  const done = part.state === "output-available" || part.state === "output-error" || Boolean(part.output);

  return (
    <div className="my-1.5 overflow-hidden rounded-lg border border-[var(--border)] bg-[#fcf9f5] text-xs">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left hover:bg-[#f5efe8]"
      >
        <span className="flex items-center gap-1.5 font-mono font-medium text-[var(--ink)]">
          {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
          <Wrench className="h-3 w-3 text-[var(--muted)]" />
          {name}
        </span>
        <span
          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
            failed
              ? "bg-red-100 text-red-700"
              : done
                ? "bg-emerald-100 text-emerald-700"
                : "bg-amber-100 text-amber-700"
          }`}
        >
          {failed ? "Blocked / Error" : done ? "Done" : "Running"}
        </span>
      </button>
      {open && (
        <div className="space-y-2 border-t border-[var(--border)] bg-white p-2.5 font-mono text-[11px]">
          {part.input !== undefined && (
            <div>
              <p className="mb-0.5 font-sans text-[10px] font-semibold uppercase tracking-wide text-[var(--muted)]">
                Input
              </p>
              <pre className="max-h-36 overflow-auto rounded bg-[#f8f4ef] p-2 whitespace-pre-wrap">
                {JSON.stringify(part.input, null, 2)}
              </pre>
            </div>
          )}
          {(part.output !== undefined || part.errorText) && (
            <div>
              <p className="mb-0.5 font-sans text-[10px] font-semibold uppercase tracking-wide text-[var(--muted)]">
                Output
              </p>
              <pre className="max-h-48 overflow-auto rounded bg-[#f8f4ef] p-2 whitespace-pre-wrap">
                {part.errorText ?? JSON.stringify(part.output, null, 2)}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function getAssistantText(msg: UIMessage): string {
  return msg.parts
    .filter((p): p is { type: "text"; text: string } => p.type === "text" && typeof p.text === "string")
    .map((p) => p.text)
    .join(" ");
}

export function GenieWorkspace({ user }: { user: SafeUser }) {
  const [input, setInput] = useState("");
  const [cart, setCart] = useState<CartView | null>(null);
  const [activeOrder, setActiveOrder] = useState<{
    orderId: string;
    restaurantName: string;
    status: string;
    nextTransitionInSeconds: number | null;
  } | null>(null);
  const [usuals, setUsuals] = useState<UsualPick[]>([]);
  const [suggestions, setSuggestions] = useState<SuggestionResponse | null>(null);
  const [cartBusy, setCartBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const [voiceOut, setVoiceOut] = useState(false);
  const [voiceSupported, setVoiceSupported] = useState(false);
  const recognitionRef = useRef<SpeechRecLike | null>(null);
  const lastSpokenIdRef = useRef<string | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  const transport = useMemo(() => new DefaultChatTransport({ api: "/api/chat" }), []);
  const { messages, sendMessage, status, stop, error } = useChat({ transport });

  const isBusy = status === "submitted" || status === "streaming";

  const refreshCart = useCallback(async () => {
    try {
      const res = await fetch("/api/cart", { cache: "no-store" });
      if (res.ok) setCart(await res.json());
    } catch {
      // Ignore transient refresh failure.
    }
  }, []);

  const refreshSidebarMeta = useCallback(async () => {
    const [uRes, sRes, oRes] = await Promise.allSettled([
      fetch("/api/usual", { cache: "no-store" }),
      fetch("/api/suggestions", { cache: "no-store" }),
      fetch("/api/orders", { cache: "no-store" }),
    ]);
    if (uRes.status === "fulfilled" && uRes.value.ok) {
      const data = await uRes.value.json();
      setUsuals(data.usuals ?? []);
    }
    if (sRes.status === "fulfilled" && sRes.value.ok) {
      setSuggestions(await sRes.value.json());
    }
    if (oRes.status === "fulfilled" && oRes.value.ok) {
      const data = (await oRes.value.json()) as {
        orders?: Array<{
          orderId: string;
          restaurantName: string;
          status: string;
          nextTransitionInSeconds: number | null;
        }>;
      };
      const live = (data.orders ?? []).find(
        (o) => o.status !== "DELIVERED" && o.status !== "CANCELLED"
      );
      setActiveOrder(live ?? null);
    }
  }, []);

  // G3: Push live SSE order status updates directly into the chat view.
  const activeOrderId = activeOrder?.orderId ?? null;
  const activeOrderTerminal =
    activeOrder?.status === "DELIVERED" || activeOrder?.status === "CANCELLED";
  useEffect(() => {
    if (!activeOrderId || activeOrderTerminal) return;
    const es = new EventSource(`/api/orders/${activeOrderId}/stream`);
    es.addEventListener("status", (event) => {
      try {
        const next = JSON.parse((event as MessageEvent).data) as {
          orderId: string;
          restaurantName: string;
          status: string;
          nextTransitionInSeconds: number | null;
        };
        setActiveOrder(next);
        if (next.status === "DELIVERED" || next.status === "CANCELLED") {
          es.close();
        }
      } catch {
        // Ignore malformed SSE chunk.
      }
    });
    return () => es.close();
  }, [activeOrderId, activeOrderTerminal]);

  useEffect(() => {
    void refreshCart();
    void refreshSidebarMeta();
    const w = window as unknown as {
      SpeechRecognition?: new () => SpeechRecLike;
      webkitSpeechRecognition?: new () => SpeechRecLike;
    };
    setVoiceSupported(Boolean(w.SpeechRecognition || w.webkitSpeechRecognition));
  }, [refreshCart, refreshSidebarMeta]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, status]);

  // Refresh live cart & past-order memory after each assistant turn finishes.
  const prevStatusRef = useRef(status);
  useEffect(() => {
    if (prevStatusRef.current !== "ready" && status === "ready") {
      void refreshCart();
      void refreshSidebarMeta();

      if (voiceOut && typeof window !== "undefined" && "speechSynthesis" in window) {
        const lastAssistant = [...messages].reverse().find((m) => m.role === "assistant");
        if (lastAssistant && lastAssistant.id !== lastSpokenIdRef.current) {
          lastSpokenIdRef.current = lastAssistant.id;
          const text = getAssistantText(lastAssistant).slice(0, 400);
          if (text) {
            window.speechSynthesis.cancel();
            const utter = new SpeechSynthesisUtterance(text);
            utter.lang = "en-IN";
            window.speechSynthesis.speak(utter);
          }
        }
      }
    }
    prevStatusRef.current = status;
  }, [status, messages, voiceOut, refreshCart, refreshSidebarMeta]);

  function sendText(text: string) {
    const trimmed = text.trim();
    if (!trimmed || isBusy) return;
    setInput("");
    void sendMessage({ text: trimmed });
  }

  function toggleVoiceInput() {
    if (listening) {
      recognitionRef.current?.stop();
      setListening(false);
      return;
    }
    const w = window as unknown as {
      SpeechRecognition?: new () => SpeechRecLike;
      webkitSpeechRecognition?: new () => SpeechRecLike;
    };
    const Ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
    if (!Ctor) return;

    const rec = new Ctor();
    rec.lang = "en-IN";
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    rec.onresult = (e) => {
      const transcript = e.results[0]?.[0]?.transcript ?? "";
      if (transcript) {
        setInput((prev) => (prev ? `${prev} ${transcript}` : transcript));
      }
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    recognitionRef.current = rec;
    setListening(true);
    rec.start();
  }

  async function updateCartQty(dishId: string, quantity: number) {
    if (!cart?.restaurant) return;
    setCartBusy(true);
    try {
      const res = await fetch("/api/cart", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          restaurantId: cart.restaurant.id,
          dishId,
          quantity,
          mode: "set",
        }),
      });
      if (res.ok) setCart(await res.json());
    } finally {
      setCartBusy(false);
    }
  }

  async function clearUserCart() {
    setCartBusy(true);
    try {
      const res = await fetch("/api/cart", { method: "DELETE" });
      if (res.ok) setCart(await res.json());
    } finally {
      setCartBusy(false);
    }
  }

  const quickPrompts = [
    `Something spicy under ₹300 in 30 minutes, no ${user.allergens[0] ?? "peanuts"}`,
    "Kuch teekha veg 300 ke andar chahiye",
    "I'm hungry",
    "Show my cart",
  ];

  const budgetPct = cart && cart.budgetLimit > 0
    ? Math.min(100, Math.round((cart.totalAmount / cart.budgetLimit) * 100))
    : 0;

  return (
    <div className="mx-auto grid max-w-7xl gap-4 px-4 py-4 lg:grid-cols-[1fr_360px]">
      {/* Left: Streaming Genie Chat */}
      <section className="flex h-[calc(100vh-92px)] flex-col overflow-hidden rounded-2xl border border-[var(--border)] bg-white shadow-sm">
        <div className="flex items-center justify-between border-b border-[var(--border)] px-4 py-3">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-orange-100 text-[var(--accent-dark)]">
              <Sparkles className="h-4 w-4" />
            </div>
            <div>
              <h1 className="text-sm font-bold">Genie Food Agent</h1>
              <p className="text-[11px] text-[var(--muted)]">
                Connected to <code className="font-mono">/mcp</code> · {user.diet} ·{" "}
                {user.allergens.length > 0 ? `blocks ${user.allergens.join(", ")}` : "no allergen blocks"} · budget ₹{user.defaultBudget}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setVoiceOut((v) => !v)}
            title="Toggle spoken replies"
            className={`flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
              voiceOut
                ? "border-[var(--accent)] bg-orange-50 text-[var(--accent-dark)]"
                : "border-[var(--border)] text-[var(--muted)]"
            }`}
          >
            {voiceOut ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
            <span className="hidden sm:inline">Voice out</span>
          </button>
        </div>

        {activeOrder && (
          <div className="flex items-center justify-between gap-2 border-b border-orange-100 bg-orange-50/70 px-4 py-2 text-xs">
            <span className="flex items-center gap-1.5 font-medium text-[var(--ink)]">
              <Radio className="h-3.5 w-3.5 animate-pulse text-[var(--accent)]" />
              Live order ({activeOrder.restaurantName}):{" "}
              <strong className="text-[var(--accent-dark)]">
                {activeOrder.status.replace(/_/g, " ")}
              </strong>
            </span>
            <span className="shrink-0 text-[11px] text-[var(--muted)]">
              {activeOrder.nextTransitionInSeconds !== null
                ? `~${activeOrder.nextTransitionInSeconds}s to next stage · SSE`
                : "Updated live via SSE"}
            </span>
          </div>
        )}

        <div className="flex-1 space-y-4 overflow-y-auto px-4 py-4">
          {messages.length === 0 && (
            <div className="mx-auto max-w-lg py-6 text-center">
              <p className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-xs font-medium text-emerald-700">
                <ShieldCheck className="h-3.5 w-3.5" /> Guardrails enforced in code + MCP
              </p>
              <h2 className="mt-3 text-xl font-bold tracking-tight">
                What are you craving in {user.city}?
              </h2>
              <p className="mt-1 text-xs text-[var(--muted)]">
                Try English, Hinglish, or voice. Every order previews first and waits for your explicit yes.
              </p>
              <div className="mt-4 flex flex-wrap justify-center gap-2">
                {quickPrompts.map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => sendText(p)}
                    className="rounded-full border border-[var(--border)] bg-[#fcf9f5] px-3 py-1.5 text-xs font-medium text-[var(--ink)] transition hover:border-[var(--accent)] hover:bg-orange-50"
                  >
                    {p}
                  </button>
                ))}
              </div>
            </div>
          )}

          {messages.map((msg) => {
            const isUser = msg.role === "user";
            return (
              <div key={msg.id} className={`flex ${isUser ? "justify-end" : "justify-start"}`}>
                <div
                  className={`max-w-[88%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed ${
                    isUser
                      ? "bg-[var(--accent)] text-white"
                      : "border border-[var(--border)] bg-white text-[var(--ink)]"
                  }`}
                >
                  {msg.parts.map((part, idx) => {
                    if (part.type === "text") {
                      return (
                        <p key={idx} className="whitespace-pre-wrap">
                          {part.text}
                        </p>
                      );
                    }
                    if (part.type.startsWith("tool-") || part.type === "dynamic-tool") {
                      return <ToolCallTrace key={idx} part={part as unknown as ToolPart} />;
                    }
                    return null;
                  })}
                </div>
              </div>
            );
          })}

          {isBusy && (
            <p className="text-xs text-[var(--muted)]">Genie is checking safe options…</p>
          )}
          {error && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              {error.message || "Chat request failed."}
            </div>
          )}
          <div ref={bottomRef} />
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            sendText(input);
          }}
          className="flex items-center gap-2 border-t border-[var(--border)] bg-[#fcf9f5] p-3"
        >
          <button
            type="button"
            disabled={!voiceSupported}
            onClick={toggleVoiceInput}
            title={voiceSupported ? "Voice input (en-IN / Hinglish)" : "Voice input requires Chrome/Edge"}
            className={`rounded-xl border p-2.5 transition disabled:opacity-40 ${
              listening
                ? "border-red-400 bg-red-50 text-red-600"
                : "border-[var(--border)] bg-white text-[var(--muted)] hover:text-[var(--ink)]"
            }`}
          >
            {listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
          </button>
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={
              listening
                ? "Listening... speak now"
                : "Ask in English or Hinglish — e.g. 'spicy veg under ₹300 in 30 mins'"
            }
            className="flex-1 rounded-xl border border-[var(--border)] bg-white px-3.5 py-2.5 text-sm outline-none focus:border-[var(--accent)]"
          />
          {isBusy ? (
            <button
              type="button"
              onClick={() => void stop()}
              className="rounded-xl bg-neutral-800 p-2.5 text-white hover:bg-neutral-900"
              title="Stop"
            >
              <Square className="h-4 w-4" />
            </button>
          ) : (
            <button
              type="submit"
              disabled={!input.trim()}
              className="rounded-xl bg-[var(--accent)] p-2.5 text-white transition hover:bg-[var(--accent-dark)] disabled:opacity-50"
              title="Send"
            >
              <Send className="h-4 w-4" />
            </button>
          )}
        </form>
      </section>

      {/* Right Sidebar: Live Cart + Your Usual (G2) + Time/Weather (Bonus) */}
      <aside className="space-y-4">
        {/* Live Cart */}
        <div className="rounded-2xl border border-[var(--border)] bg-white p-4 shadow-sm">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="flex items-center gap-2 text-sm font-bold">
              <ShoppingBag className="h-4 w-4 text-[var(--accent)]" />
              Live Cart {cart && cart.itemCount > 0 ? `(${cart.itemCount})` : ""}
            </h2>
            {cart && cart.items.length > 0 && (
              <button
                type="button"
                disabled={cartBusy}
                onClick={() => void clearUserCart()}
                className="text-xs text-[var(--muted)] hover:text-red-600"
              >
                Clear
              </button>
            )}
          </div>

          {!cart || cart.items.length === 0 ? (
            <p className="rounded-xl bg-[#fcf9f5] p-3 text-xs text-[var(--muted)]">
              Your cart is empty. Ask Genie to search safe dishes and add them here.
            </p>
          ) : (
            <div className="space-y-3">
              {cart.restaurant && (
                <div className="flex items-center justify-between rounded-lg bg-[#fcf9f5] px-2.5 py-1.5 text-xs">
                  <span className="font-semibold">{cart.restaurant.name}</span>
                  <span className="flex items-center gap-1 text-[var(--muted)]">
                    <Clock className="h-3 w-3" /> {cart.estimatedMins}m
                  </span>
                </div>
              )}

              <ul className="space-y-2">
                {cart.items.map((item) => (
                  <li
                    key={item.dishId}
                    className="flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium">{item.name}</p>
                      <p className="text-[var(--muted)]">₹{item.unitPrice} each</p>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={cartBusy}
                        onClick={() => void updateCartQty(item.dishId, item.quantity - 1)}
                        className="rounded border border-[var(--border)] p-1 hover:bg-[#f5efe8]"
                      >
                        {item.quantity === 1 ? (
                          <Trash2 className="h-3 w-3 text-red-500" />
                        ) : (
                          <Minus className="h-3 w-3" />
                        )}
                      </button>
                      <span className="w-5 text-center font-semibold">{item.quantity}</span>
                      <button
                        type="button"
                        disabled={cartBusy}
                        onClick={() => void updateCartQty(item.dishId, item.quantity + 1)}
                        className="rounded border border-[var(--border)] p-1 hover:bg-[#f5efe8]"
                      >
                        <Plus className="h-3 w-3" />
                      </button>
                    </div>
                    <span className="w-12 text-right font-semibold">₹{item.lineTotal}</span>
                  </li>
                ))}
              </ul>

              <div className="space-y-1.5 border-t border-[var(--border)] pt-3 text-xs">
                <div className="flex justify-between text-sm font-bold">
                  <span>Total</span>
                  <span>₹{cart.totalAmount}</span>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-[#f0e8df]">
                  <div
                    className={`h-full transition-all ${
                      cart.withinBudget ? "bg-emerald-500" : "bg-red-500"
                    }`}
                    style={{ width: `${budgetPct}%` }}
                  />
                </div>
                <p className="text-[11px] text-[var(--muted)]">
                  Budget: ₹{cart.totalAmount} / ₹{cart.budgetLimit}
                  {!cart.withinBudget && " (over budget)"}
                </p>
                {cart.requiresHighValueAck && (
                  <p className="flex items-center gap-1 rounded-lg bg-amber-50 px-2 py-1 text-[11px] text-amber-800">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                    Above ₹2,000 — requires a second confirmation before placing.
                  </p>
                )}
              </div>

              <button
                type="button"
                disabled={isBusy}
                onClick={() => sendText("Preview my order")}
                className="w-full rounded-xl bg-[var(--accent)] py-2 text-xs font-semibold text-white transition hover:bg-[var(--accent-dark)] disabled:opacity-50"
              >
                Preview order in chat
              </button>
            </div>
          )}
        </div>

        {/* G2: Your Usual */}
        {usuals.length > 0 && (
          <div className="rounded-2xl border border-[var(--border)] bg-white p-4 shadow-sm">
            <h3 className="mb-2 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-[var(--muted)]">
              <RotateCcw className="h-3.5 w-3.5 text-[var(--accent)]" />
              Your usual
            </h3>
            <ul className="space-y-2">
              {usuals.map((u) => (
                <li
                  key={`${u.restaurantId}-${u.dishId}`}
                  className="flex items-center justify-between gap-2 rounded-lg bg-[#fcf9f5] px-2.5 py-2 text-xs"
                >
                  <div className="min-w-0">
                    <p className="truncate font-semibold">{u.dishName}</p>
                    <p className="truncate text-[11px] text-[var(--muted)]">
                      {u.restaurantName} · ₹{u.price} · {u.orderCount}×
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={!u.isSafe || !u.restaurantOpen || isBusy}
                    onClick={() =>
                      sendText(`Order my usual ${u.dishName} from ${u.restaurantId} and preview it`)
                    }
                    className="shrink-0 rounded-lg border border-[var(--border)] bg-white px-2 py-1 text-[11px] font-semibold hover:border-[var(--accent)] disabled:opacity-40"
                  >
                    Again
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* Bonus: Time of day & Weather suggestions */}
        {suggestions && (
          <div className="rounded-2xl border border-[var(--border)] bg-white p-4 shadow-sm">
            <h3 className="mb-1 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-[var(--muted)]">
              <CloudRain className="h-3.5 w-3.5 text-[var(--accent)]" />
              Right now ({suggestions.timeOfDay.replace("_", " ")})
            </h3>
            <p className="mb-2 text-xs font-medium text-[var(--ink)]">{suggestions.headline}</p>
            <div className="space-y-1.5">
              {suggestions.picks.map((pick) => (
                <button
                  key={pick.dishId}
                  type="button"
                  disabled={isBusy}
                  onClick={() =>
                    sendText(`Add ${pick.dishName} from ${pick.restaurantId} and preview my order`)
                  }
                  className="flex w-full items-center justify-between rounded-lg bg-[#fcf9f5] px-2.5 py-1.5 text-left text-xs transition hover:bg-orange-50"
                >
                  <span className="truncate pr-2 font-medium">{pick.dishName}</span>
                  <span className="shrink-0 text-[11px] text-[var(--muted)]">
                    ₹{pick.price} · {pick.etaMins}m
                  </span>
                </button>
              ))}
            </div>
            <button
              type="button"
              disabled={isBusy}
              onClick={() => sendText(suggestions.promptHint)}
              className="mt-2.5 w-full rounded-lg border border-[var(--border)] py-1.5 text-[11px] font-medium text-[var(--accent-dark)] hover:bg-orange-50"
            >
              Try: &ldquo;{suggestions.promptHint}&rdquo;
            </button>
          </div>
        )}
      </aside>
    </div>
  );
}
