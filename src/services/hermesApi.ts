import { api } from "./api";

export interface HermesStatus {
  configured: boolean;
  online: boolean;
  model: string;
  latencyMs: number | null;
  reason?: string;
}

export interface HermesChatTurn {
  role: "user" | "assistant";
  content: string;
}

export interface HermesChatResponse {
  reply: string;
  model: string;
  elapsedMs: number;
  contextMeta: {
    monthKey: string;
    balance: number;
    monthIncome: number;
    monthExpense: number;
    goalsCount: number;
  };
}

export async function getHermesStatus(): Promise<HermesStatus> {
  const res = await api.get<{ data: HermesStatus }>("/agent/chat");
  return res.data;
}

export async function sendHermesMessage(params: {
  message: string;
  history: HermesChatTurn[];
  sessionId: string;
}): Promise<HermesChatResponse> {
  const res = await api.post<{ data: HermesChatResponse }>("/agent/chat", params);
  return res.data;
}
