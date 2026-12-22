import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  type AgentContextEntry,
  type BaseEvent,
  EventType,
  type Message,
  parsePartialJson,
  type ToolCall,
  type ToolMessage,
} from "../../../packages/domain/src/chat";
import { ConversationTurnError, threadLocked } from "./conversation-run";

export type { Message, ToolMessage };

export type ToolRenderStatus = "inProgress" | "executing" | "complete";

export interface ToolRenderProps {
  name: string;
  toolCallId: string;
  args: Record<string, unknown>;
  status: ToolRenderStatus;
  result: unknown;
}

export type ToolRendererFn = (props: ToolRenderProps) => ReactNode;

interface ChatClientContextValue {
  apiUrl: string;
  token: string;
  registerTool: (name: string, render: ToolRendererFn) => () => void;
  getTool: (name: string) => ToolRendererFn | undefined;
  setContextEntry: (id: string, entry: AgentContextEntry | null) => void;
  getContextEntries: () => AgentContextEntry[];
}

const ChatClientContext = createContext<ChatClientContextValue | null>(null);

/**
 * Self-hosted chat client provider replacing `CopilotKitProvider`.
 * Holds registered tool-card renderers, app context entries, and auth/baseUrl for direct SSE.
 */
export function ChatClientProvider({
  apiUrl,
  token,
  children,
}: {
  apiUrl: string;
  token: string;
  children: ReactNode;
}) {
  const toolsRef = useRef(new Map<string, ToolRendererFn>());
  const contextRef = useRef(new Map<string, AgentContextEntry>());
  const [, bumpTools] = useState(0);

  const registerTool = useCallback((name: string, render: ToolRendererFn) => {
    toolsRef.current.set(name, render);
    bumpTools((n) => n + 1);
    return () => {
      if (toolsRef.current.get(name) === render) {
        toolsRef.current.delete(name);
      }
    };
  }, []);

  const getTool = useCallback((name: string) => toolsRef.current.get(name), []);

  const setContextEntry = useCallback((id: string, entry: AgentContextEntry | null) => {
    if (entry === null) contextRef.current.delete(id);
    else contextRef.current.set(id, entry);
  }, []);

  const getContextEntries = useCallback(() => Array.from(contextRef.current.values()), []);

  const value = useMemo<ChatClientContextValue>(
    () => ({ apiUrl, token, registerTool, getTool, setContextEntry, getContextEntries }),
    [apiUrl, token, registerTool, getTool, setContextEntry, getContextEntries],
  );

  return <ChatClientContext.Provider value={value}>{children}</ChatClientContext.Provider>;
}

function useChatClient(): ChatClientContextValue {
  const ctx = useContext(ChatClientContext);
  if (!ctx) throw new Error("ChatClientProvider is missing");
  return ctx;
}

/** Register an application context entry forwarded to the server on each turn. */
export function useAgentContext(entry: { description: string; value: unknown }) {
  const { setContextEntry } = useChatClient();
  const key = entry.description;
  const serialized =
    typeof entry.value === "string" ? entry.value : JSON.stringify(entry.value ?? null);
  useEffect(() => {
    setContextEntry(key, { description: entry.description, value: serialized });
    return () => setContextEntry(key, null);
  }, [setContextEntry, key, entry.description, serialized]);
}

/** Declaratively bind a server tool name to a React card renderer in the transcript. */
export function useRenderTool(spec: {
  name: string;
  description?: string;
  parameters?: unknown;
  render: ToolRendererFn;
}) {
  const { registerTool } = useChatClient();
  const renderRef = useRef(spec.render);
  renderRef.current = spec.render;
  useEffect(
    () => registerTool(spec.name, (props) => renderRef.current(props)),
    [registerTool, spec.name],
  );
}

/** Returns a function that renders a message's tool call card using the registered renderer. */
export function useRenderToolCall() {
  const { getTool } = useChatClient();
  return useCallback(
    ({ toolCall, toolMessage }: { toolCall: ToolCall; toolMessage?: ToolMessage }): ReactNode => {
      const renderer = getTool(toolCall.function.name);
      if (!renderer) return null;
      const args = parsePartialJson(toolCall.function.arguments);
      const status: ToolRenderStatus = toolMessage ? "complete" : "executing";
      let result: unknown = toolMessage?.content;
      if (typeof result === "string") {
        try {
          result = JSON.parse(result);
        } catch {
          // Leave raw string intact if not JSON.
        }
      }
      return renderer({
        name: toolCall.function.name,
        toolCallId: toolCall.id,
        args,
        status,
        result,
      });
    },
    [getTool],
  );
}

function makeId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function findLastIndex<T>(items: readonly T[], predicate: (item: T) => boolean): number {
  for (let i = items.length - 1; i >= 0; i--) {
    if (predicate(items[i])) return i;
  }
  return -1;
}

/** Apply a single incoming AG-UI-compatible SSE event immutably to the message list. */
function applyStreamEvent(prev: Message[], ev: BaseEvent): Message[] {
  switch (ev.type) {
    case EventType.TEXT_MESSAGE_START: {
      const id = ev.messageId ?? makeId("msg");
      if (prev.some((m) => m.id === id)) return prev;
      return [...prev, { id, role: "assistant", content: "", createdAt: new Date().toISOString() }];
    }
    case EventType.TEXT_MESSAGE_CONTENT:
    case EventType.TEXT_MESSAGE_CHUNK: {
      const delta = typeof ev.delta === "string" ? ev.delta : "";
      if (!delta) return prev;
      const lastAssistantIdx = findLastIndex(prev, (m) => m.role === "assistant");
      const id =
        ev.messageId ?? (lastAssistantIdx >= 0 ? prev[lastAssistantIdx].id : makeId("msg"));
      const idx = prev.findIndex((m) => m.id === id);
      if (idx === -1)
        return [
          ...prev,
          { id, role: "assistant", content: delta, createdAt: new Date().toISOString() },
        ];
      const cur = prev[idx];
      if (cur.role !== "assistant") return prev;
      const next = prev.slice();
      next[idx] = { ...cur, content: `${cur.content ?? ""}${delta}` };
      return next;
    }
    case EventType.TOOL_CALL_START: {
      const toolCallId = ev.toolCallId;
      const toolCallName = ev.toolCallName;
      if (!toolCallId || !toolCallName) return prev;
      const parentId = ev.parentMessageId;
      const newCall: ToolCall = {
        id: toolCallId,
        type: "function",
        function: { name: toolCallName, arguments: "" },
      };
      const targetIdx = parentId
        ? prev.findIndex((m) => m.id === parentId)
        : prev.length > 0 && prev[prev.length - 1].role === "assistant"
          ? prev.length - 1
          : -1;
      if (targetIdx >= 0 && prev[targetIdx].role === "assistant") {
        const cur = prev[targetIdx] as Extract<Message, { role: "assistant" }>;
        if (cur.toolCalls?.some((c) => c.id === toolCallId)) return prev;
        const next = prev.slice();
        next[targetIdx] = { ...cur, toolCalls: [...(cur.toolCalls ?? []), newCall] };
        return next;
      }
      return [
        ...prev,
        {
          id: parentId ?? makeId("msg"),
          role: "assistant",
          content: "",
          toolCalls: [newCall],
        },
      ];
    }
    case EventType.TOOL_CALL_ARGS: {
      const toolCallId = ev.toolCallId;
      const delta = typeof ev.delta === "string" ? ev.delta : "";
      if (!toolCallId || !delta) return prev;
      const idx = findLastIndex(
        prev,
        (m) => m.role === "assistant" && Boolean(m.toolCalls?.some((c) => c.id === toolCallId)),
      );
      if (idx === -1) return prev;
      const cur = prev[idx] as Extract<Message, { role: "assistant" }>;
      const next = prev.slice();
      next[idx] = {
        ...cur,
        toolCalls: cur.toolCalls?.map((c) =>
          c.id === toolCallId
            ? { ...c, function: { ...c.function, arguments: `${c.function.arguments}${delta}` } }
            : c,
        ),
      };
      return next;
    }
    case EventType.TOOL_CALL_RESULT: {
      const toolCallId = ev.toolCallId;
      if (!toolCallId) return prev;
      const content =
        typeof ev.content === "string" ? ev.content : JSON.stringify(ev.content ?? {});
      const id = ev.messageId ?? `tool-${toolCallId}`;
      const existingIdx = prev.findIndex((m) => m.role === "tool" && m.toolCallId === toolCallId);
      if (existingIdx >= 0) {
        const next = prev.slice();
        next[existingIdx] = { id, role: "tool", toolCallId, content };
        return next;
      }
      return [...prev, { id, role: "tool", toolCallId, content }];
    }
    default:
      return prev;
  }
}

/**
 * Direct HTTP SSE streaming agent hook (ZERO CopilotKit / AG-UI client SDK).
 * Streams token-by-token straight from `/api/chat/stream` with abort & 409 thread-lock handling.
 */
export function useLocalChatStream(threadId: string) {
  const { apiUrl, token, getContextEntries } = useChatClient();
  const [messages, setMessagesState] = useState<Message[]>([]);
  const [isRunning, setIsRunning] = useState(false);
  const messagesRef = useRef<Message[]>([]);
  const runningRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);

  const setMessages = useCallback((next: Message[] | ((prev: Message[]) => Message[])) => {
    const updated = typeof next === "function" ? next(messagesRef.current) : next;
    messagesRef.current = updated;
    setMessagesState(updated);
  }, []);

  const addMessage = useCallback(
    (msg: Message) => {
      setMessages((prev) => [...prev, msg]);
    },
    [setMessages],
  );

  const stop = useCallback(async () => {
    abortRef.current?.abort();
    abortRef.current = null;
    try {
      await fetch(`${apiUrl}/api/chat/stop/${encodeURIComponent(threadId)}`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      });
    } catch {
      // Best-effort server stop; local abort already closed stream.
    }
  }, [apiUrl, token, threadId]);

  const runTurn = useCallback(async (): Promise<Message[]> => {
    if (runningRef.current) throw new Error("The conversation is already running.");
    runningRef.current = true;
    setIsRunning(true);
    const controller = new AbortController();
    abortRef.current = controller;
    let streamError: Error | null = null;

    try {
      const response = await fetch(`${apiUrl}/api/chat/stream`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
          Accept: "text/event-stream",
        },
        body: JSON.stringify({
          threadId,
          runId: makeId("run"),
          messages: messagesRef.current,
          state: {},
          tools: [],
          context: getContextEntries(),
          forwardedProps: {},
        }),
        signal: controller.signal,
      });

      if (response.status === 409) {
        const body = (await response.json().catch(() => ({}))) as { error?: string };
        const locked = new Error(body.error ?? `Thread ${threadId} is locked`);
        locked.name = "AgentThreadLockedError";
        throw new ConversationTurnError(locked, threadLocked);
      }
      if (!response.ok) {
        const txt = await response.text().catch(() => "");
        throw new ConversationTurnError(
          new Error(txt || `Chat request failed (HTTP ${response.status})`),
        );
      }

      const handleBlock = (raw: string) => {
        for (const line of raw.split(/\r?\n/)) {
          const trimmed = line.trim();
          if (!trimmed.startsWith("data:")) continue;
          const payload = trimmed.slice(5).trim();
          if (!payload || payload === "[DONE]") continue;
          try {
            const ev = JSON.parse(payload) as BaseEvent;
            if (ev.type === EventType.RUN_ERROR) {
              streamError = new ConversationTurnError(
                new Error(typeof ev.message === "string" ? ev.message : "Agent run failed"),
                typeof ev.code === "string" ? ev.code : undefined,
              );
              continue;
            }
            setMessages((prev) => applyStreamEvent(prev, ev));
          } catch {
            // Ignore malformed keepalives.
          }
        }
      };

      if (response.body && typeof response.body.getReader === "function") {
        const reader = response.body.getReader();
        const decoder = new TextDecoder("utf-8");
        let buffer = "";
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split(/\r?\n\r?\n/);
          buffer = frames.pop() ?? "";
          for (const frame of frames) handleBlock(frame);
        }
        if (buffer.trim()) handleBlock(buffer);
      } else {
        const fullText = await response.text();
        for (const frame of fullText.split(/\r?\n\r?\n/)) handleBlock(frame);
      }

      if (streamError) throw streamError;
      return messagesRef.current;
    } catch (error) {
      if (controller.signal.aborted) return messagesRef.current;
      throw error;
    } finally {
      abortRef.current = null;
      runningRef.current = false;
      setIsRunning(false);
    }
  }, [apiUrl, token, threadId, getContextEntries, setMessages]);

  return {
    messages,
    messagesRef,
    isRunning,
    isReady: true,
    setMessages,
    addMessage,
    runTurn,
    stop,
  };
}
