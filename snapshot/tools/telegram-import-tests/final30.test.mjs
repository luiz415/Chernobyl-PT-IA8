// ============================================================================
// HARNESS — Aviso "30 segundos antes" (140ª): planFinalCountdownAlerts.
// Valida a lógica PURA de agrupamento/janela/dedupe usada pelo watcher.
// Requer `functions/lib/` compilado: cd functions && npm run build.
// ============================================================================
import * as core from "../../functions/lib/telegramCore.js";

const results = [];
function check(label, pass) {
  results.push({ label, pass });
  console.log(`  ${pass ? "✅" : "❌"} ${label}`);
}

const NOW = 1_760_000_000_000;
const LEAD = core.FINAL_COUNTDOWN_LEAD_MS;

console.log("— Constantes e marcador —");
{
  check("antecedência REAL de 35s (mensagem fala em 30s)", LEAD === 35_000);
  check("texto EXATO exigido", core.FINAL_COUNTDOWN_MESSAGE === "⚠️ Faltam 30 segundos para o Bid! ⚠️");
  check("marcador começa com bazaar_ending_ (limpeza por rotação existente o varre)",
    core.finalCountdownMarkerId(123, "u1").startsWith("bazaar_ending_final30_")
    && core.finalCountdownMarkerId(123, "u1") === "bazaar_ending_final30_123_u1");
}

console.log("\n— Janela do tick —");
{
  const candidate = end => ({ uid: "u1", chatId: "c1", auctionEndMs: end });
  const plan = end => core.planFinalCountdownAlerts({ nowMs: NOW, windowMs: 60_000, candidates: [candidate(end)] });
  check("envio dentro da janela ⇒ 1 plano no instante fim−35s", (() => {
    const plans = plan(NOW + LEAD + 10_000);
    return plans.length === 1 && plans[0].sendAtMs === NOW + 10_000 && plans[0].chatId === "c1";
  })());
  check("envio no limite inicial (fim−35s = agora) ⇒ dispara já", (() => {
    const plans = plan(NOW + LEAD);
    return plans.length === 1 && plans[0].sendAtMs === NOW;
  })());
  check("tick atrasado dentro da graça ⇒ ainda envia (sendAt nunca no passado)", (() => {
    const plans = plan(NOW + LEAD - core.FINAL_COUNTDOWN_GRACE_MS + 1000);
    return plans.length === 1 && plans[0].sendAtMs === NOW;
  })());
  check("atraso além da graça ⇒ não envia (melhor silêncio que aviso errado)", plan(NOW + LEAD - core.FINAL_COUNTDOWN_GRACE_MS - 1000).length === 0);
  check("envio do PRÓXIMO tick ⇒ fora deste", plan(NOW + LEAD + 60_000).length === 0);
  check("leilão já encerrado ⇒ nunca", plan(NOW - 1000).length === 0);
}

console.log("\n— Agrupamento usuário+horário —");
{
  const END_A = NOW + LEAD + 5_000;
  const END_B = NOW + LEAD + 20_000;
  const plans = core.planFinalCountdownAlerts({
    nowMs: NOW,
    windowMs: 60_000,
    candidates: [
      { uid: "u1", chatId: "c1", auctionEndMs: END_A }, // leilão 1
      { uid: "u1", chatId: "c1", auctionEndMs: END_A }, // leilão 2, MESMO fim
      { uid: "u1", chatId: "c1", auctionEndMs: END_B }, // outro horário
      { uid: "u2", chatId: "c2", auctionEndMs: END_A }, // outro usuário
    ],
  });
  check("2 leilões mesmo usuário+fim ⇒ UM plano (uma mensagem)",
    plans.filter(plan => plan.uid === "u1" && plan.auctionEndMs === END_A).length === 1);
  check("horários distintos do mesmo usuário ⇒ planos separados",
    plans.filter(plan => plan.uid === "u1").length === 2);
  check("usuários distintos no mesmo fim ⇒ planos separados (cada chat recebe o seu)",
    plans.filter(plan => plan.auctionEndMs === END_A).length === 2);
  check("saída ordenada pelo instante de envio",
    plans.every((plan, index) => index === 0 || plan.sendAtMs >= plans[index - 1].sendAtMs));
  check("markerId determinístico (reexecução reivindica o MESMO doc ⇒ dedupe)",
    plans[0].markerId === core.finalCountdownMarkerId(plans[0].auctionEndMs, plans[0].uid));
}

console.log("\n— Entradas inválidas —");
{
  const plans = core.planFinalCountdownAlerts({
    nowMs: NOW,
    windowMs: 60_000,
    candidates: [
      { uid: "", chatId: "c", auctionEndMs: NOW + LEAD + 1000 },
      { uid: "u", chatId: "", auctionEndMs: NOW + LEAD + 1000 },
      { uid: "u", chatId: "c", auctionEndMs: NaN },
    ],
  });
  check("uid/chatId vazios e fim inválido são descartados", plans.length === 0);
}

const failed = results.filter(result => !result.pass);
console.log(`\n${failed.length === 0 ? "✅" : "❌"} ${results.length - failed.length}/${results.length} testes passaram.`);
if (failed.length > 0) process.exit(1);
