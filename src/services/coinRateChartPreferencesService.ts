import { doc, updateDoc } from "firebase/firestore";
import { auth, db, isSimulationMode } from "../firebase/config";
import type { CoinRateChartPreferences } from "../utils/coinRateChartPreferences";

// Serializa gravações pendentes de um mesmo usuário mesmo que o modal seja
// fechado e reaberto; não toca outros campos do perfil nem outros usuários.
const queues = new Map<string, Promise<void>>();
export function persistCoinRateChartPreferences(uid: string, value: CoinRateChartPreferences): Promise<void> {
  if (!uid || isSimulationMode || !db) return Promise.resolve();
  const previous = queues.get(uid) || Promise.resolve();
  const current = previous.catch(() => {}).then(async () => {
    if (!auth?.currentUser || auth.currentUser.uid !== uid) throw new Error("Sessão mudou antes de salvar as preferências.");
    await updateDoc(doc(db, "users", uid), {rcChartPreferences: value});
  });
  queues.set(uid, current);
  void current.then(() => { if (queues.get(uid) === current) queues.delete(uid); }, () => { if (queues.get(uid) === current) queues.delete(uid); });
  return current;
}
