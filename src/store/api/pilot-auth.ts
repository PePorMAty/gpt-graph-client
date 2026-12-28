import axios from "axios";
import { useSyncExternalStore } from "react";
import type { GraphRole, SavedGraphMeta } from "../types";

export type PilotRole = GraphRole;
export type PilotGraph = SavedGraphMeta & { pilotRole: PilotRole };
type Account = {
  id: string;
  name: string;
  email: string;
  siteRole: "user" | "admin";
  organization?: string;
  createdAt?: string;
  lastLoginAt?: string | null;
};
type Session = { user: Account | null; revision: number; ready: boolean };

let session: Session = { user: null, revision: 0, ready: false };
let refreshPromise: Promise<Account | null> | null = null;
let initialized = false;
const listeners = new Set<() => void>();

const base = () => import.meta.env.VITE_API_URL;
export function supportsPilotAuth() {
  const api = base();
  return Boolean(api && new URL(api, window.location.href).origin === window.location.origin);
}

const getSnapshot = () => session;
export const getPilotSession = getSnapshot;
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
export const usePilotSession = () => useSyncExternalStore(subscribe, getSnapshot);

function setSession(user: Account | null) {
  const changed = session.user?.id !== user?.id;
  session = { user, revision: session.revision + Number(changed), ready: true };
  listeners.forEach((listener) => listener());
}

class AuthError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function call<T>(route: string, body?: object): Promise<T> {
  const response = await fetch(`${base()}/auth/${route}`, {
    ...(body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
    credentials: "same-origin",
    cache: "no-store",
  }).catch(() => {
    throw new Error("Не удалось подключиться к сервису входа. Попробуйте ещё раз.");
  });
  if (response.status === 204) return undefined as T;
  if (response.status >= 500) {
    throw new AuthError(`Сервис входа временно недоступен (HTTP ${response.status}). Попробуйте ещё раз.`, response.status);
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new AuthError(data?.error || "Сервер не ответил на запрос входа.", response.status);
  return data;
}

async function withSessionLock<T>(action: () => Promise<T>): Promise<T> {
  return navigator.locks ? await navigator.locks.request("graph-pilot-session", action) : action();
}

function refreshSession() {
  if (refreshPromise) return refreshPromise;
  refreshPromise = withSessionLock(async () => {
    try {
      const { user } = await call<{ user: Account }>("me");
      setSession(user);
      return user;
    } catch (error) {
      if (!(error instanceof AuthError) || error.status !== 401) throw error;
    }
    try {
      const { user } = await call<{ user: Account }>("refresh", {});
      setSession(user);
      return user;
    } catch (error) {
      if (!(error instanceof AuthError) || error.status !== 401) throw error;
      setSession(null);
      return null;
    }
  }).finally(() => { refreshPromise = null; });
  return refreshPromise;
}

export const refreshPilotSession = refreshSession;

export function initializePilotSession() {
  if (initialized || !supportsPilotAuth()) return;
  initialized = true;
  void refreshSession().catch(() => { if (!session.ready) setSession(null); });
  window.addEventListener("focus", () => {
    void refreshSession().catch(() => {});
  });
  window.setInterval(() => {
    if (session.user && document.visibilityState === "visible") void refreshSession().catch(() => {});
  }, 60_000);
  axios.interceptors.response.use(undefined, async (error) => {
    const req = error.config;
    if (!req || req.pilotRetry || error.response?.status !== 401 || error.response?.data?.code !== "session_expired") throw error;
    const url = new URL(req.url, window.location.href);
    const path = new URL(`${base()}/graph-files`, window.location.href).pathname;
    if (url.origin !== window.location.origin || (url.pathname !== path && !url.pathname.startsWith(`${path}/`))) throw error;
    const priorUser = session.user?.id;
    const user = await refreshSession();
    if (!user || user.id !== priorUser) throw error;
    return axios.request({ ...req, pilotRetry: true });
  });
}

export function signIn(input: { email: string; password: string; name?: string; organization?: string }) {
  return withSessionLock(async () => {
    const { user } = await call<{ user: Account }>(input.name ? "register" : "login", input);
    setSession(user);
  });
}

export function signOut() {
  return withSessionLock(async () => {
    await call("logout", {});
    setSession(null);
  });
}

async function authorizedCall<T>(route: string, body?: object): Promise<T> {
  const previous = session.user?.id;
  try {
    return await call<T>(route, body);
  } catch (error) {
    if (!(error instanceof AuthError) || error.status !== 401 || !previous || (await refreshSession())?.id !== previous) throw error;
    return call<T>(route, body);
  }
}

export async function updatePilotProfile(input: { name: string; organization: string }) {
  const priorUser = session.user?.id;
  const { user } = await authorizedCall<{ user: Account }>("profile", input);
  if (session.user?.id === priorUser) setSession(user);
}

export async function listPilotGraphs(): Promise<PilotGraph[]> {
  return (await authorizedCall<{ data: PilotGraph[] }>("pilot-graphs")).data;
}

export async function inviteToPilotGraph(graphId: string, email: string, role: "editor" | "viewer") {
  const { invite, notified } = await authorizedCall<{ invite: string; notified?: boolean }>("invites", { graphId, email, role });
  if (notified) return { link: null };
  const link = new URL(import.meta.env.BASE_URL, window.location.origin);
  link.hash = new URLSearchParams({ invite }).toString();
  return { link: link.href };
}

export const acceptPilotInvite = (invite: string) => authorizedCall<void>("accept-invite", { invite });

export type InviteNotification = {
  id: string;
  graphName: string;
  senderName: string;
  role: "editor" | "viewer";
  createdAt: string;
  status: "pending" | "accepted" | "expired";
};

export async function listInviteNotifications() {
  return (await authorizedCall<{ data: InviteNotification[] }>("invite-notifications")).data;
}

export const acceptInviteNotification = (id: string) => authorizedCall<void>(`invite-notifications/${encodeURIComponent(id)}/accept`, {});

export type GraphMember = { id: string; name: string; email: string; role: GraphRole };

export type GraphLiveSyncSettings = { enabled: boolean; available: boolean };

export function getGraphSharing(graphId: string) {
  return authorizedCall<{ data: GraphMember[]; liveSync?: GraphLiveSyncSettings }>(`graph-access/${encodeURIComponent(graphId)}`);
}

export function getMyGraphAccess(graphId: string) {
  return authorizedCall<{ role: GraphRole | null; liveSync?: boolean }>(`graph-access/${encodeURIComponent(graphId)}/me`);
}

export const setGraphLiveSync = (graphId: string, enabled: boolean) =>
  authorizedCall<GraphLiveSyncSettings>(`graph-access/${encodeURIComponent(graphId)}/live-sync`, { enabled });

export const changeGraphMember = (graphId: string, userId: string, role: Exclude<GraphRole, "owner"> | null) =>
  authorizedCall<void>(`graph-access/${encodeURIComponent(graphId)}/${encodeURIComponent(userId)}`, { role });

export const revokeGraphSharing = (graphId: string) =>
  authorizedCall<void>(`graph-access/${encodeURIComponent(graphId)}/revoke-all`, {});

export type DeletedGraph = { id: string; name: string; deletedAt: string };
export const listTrash = async () => (await authorizedCall<{data: DeletedGraph[]}>("trash")).data;
export const restoreGraph = (id: string) => authorizedCall<void>(`trash/${encodeURIComponent(id)}/restore`, {});
