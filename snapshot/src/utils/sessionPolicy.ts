/** A exceção de múltiplos dispositivos é definida pelo cargo remoto, nunca por preferências locais. */
export function permitsConcurrentSessions(role: unknown): boolean {
  return role === "Boss";
}

export function shouldIgnoreCachedSessionProfile(fromCache: boolean, currentBossSession: boolean, cachedRole: unknown): boolean {
  return fromCache && (currentBossSession || permitsConcurrentSessions(cachedRole));
}

export function decideSessionClaim(role: unknown, remoteId: unknown, deviceId: string): "concurrent" | "occupied" | "claim" {
  if (permitsConcurrentSessions(role)) return "concurrent";
  return typeof remoteId === "string" && !!remoteId && remoteId !== deviceId ? "occupied" : "claim";
}

export function hasExclusiveSessionConflict(remoteId: unknown, activeId: string, deviceId: string): boolean {
  return !!activeId && typeof remoteId === "string" && !!remoteId && remoteId !== activeId && remoteId !== deviceId;
}

/** Logout de uma sessão antiga nunca pode apagar a reivindicação de outra. */
export function mayReleaseExclusiveSession(role: unknown, remoteId: unknown, activeId: string): boolean {
  return !permitsConcurrentSessions(role) && !!activeId && remoteId === activeId;
}
