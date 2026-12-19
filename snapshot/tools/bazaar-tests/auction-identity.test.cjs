// Testes locais sem rede; requer `npm --prefix functions run build`.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const Module = require('node:module');
const path = require('node:path');
const core = require('../../functions/lib/telegramCore.js');
function loadTS(file, mocks = {}) {
  const filename = path.resolve(file);
  const js = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText;
  const mod = new Module(filename, module);
  mod.filename = filename; mod.paths = module.paths;
  const original = mod.require.bind(mod);
  mod.require = name => name in mocks ? mocks[name] : original(name);
  mod._compile(js, filename);
  return mod.exports;
}
const mem = new Map();
const storage = {loadUIState:(k,d)=>mem.has(k)?mem.get(k):d, saveUIState:(k,v)=>mem.set(k,v)};
const watched = loadTS('src/utils/bazaarWatchedItems.ts', {
  '../storage':storage,
  '../constants/servers':{OFFICIAL_SERVERS:[], normalizeServerName:x=>x, serverKey:x=>x},
  './expectedProfit':{EXPECTED_ALL_ITEMS:[]},
});
const servers = loadTS('src/constants/servers.ts');
const stats = loadTS('src/utils/bazaarHistoryStats.ts', {'../constants/servers': servers});
const last = loadTS('src/utils/bazaarLastBids.ts', {'../storage':storage,'./bazaarWatchedItems':watched});
const detail = loadTS('src/utils/bazaarItemsDetailView.ts', {'../storage':storage,'./bazaarWatchedItems':watched});
const now = 1770000000000;
const first = {id:'101',name:'Slayer',level:500,vocation:'Knight',server:'A',auctionEndTs:Math.floor((now+60000)/1000),soulwarCompleted:true,sanguineCompleted:false,cryptCompleted:null};
const second = {id:'202',name:'Slayer',level:800,vocation:'Druid',server:'B',auctionEndTs:Math.floor((now+120000)/1000),soulwarCompleted:false,sanguineCompleted:true,cryptCompleted:true};
const interested = {'101':{u1:{}}, '202':{u1:{},u2:{}}};
const select = (chars, u, interests=interested, t=now) => core.selectBidsQuestCharacters({characters:chars,byAuction:interests,uid:u,nowMs:t});
assert.deepEqual(select([first,second],'u1').map(c=>c.id),['101','202']);
assert.deepEqual(select([first,second],'u2').map(c=>c.id),['202']);
assert.equal(select([second],'u1',{'101':{u1:{}}}).length,0);
assert.deepEqual(select([first,second],'u1',interested,now+61000).map(c=>c.id),['202']);
const values = {'slayer|a':{rc:500}, '101':{kk:0.5,rc:500}, '202':{kk:0,rc:0}};
assert.equal(core.auctionItemValue(values,'202').rc,0);
assert.equal(core.auctionItemValue({'slayer|b':{rc:500}},'202'),null);
assert.equal(core.resolveItemsValueRc({personalized:core.auctionItemValue(values,'101'),fallbackTotalKk:1,coinRate:1}),500);
assert.equal(core.resolveItemsValueRc({personalized:core.auctionItemValue(values,'202'),fallbackTotalKk:10,coinRate:1}),0);
assert.equal(core.resolveItemsValueRc({personalized:null,fallbackTotalKk:5,coinRate:10}),500);
assert.equal(core.resolveItemsValueRc({personalized:null,fallbackTotalKk:null,coinRate:10}),null);
assert.deepEqual(core.trustedItemsWatchRows({rows:[first]}),[]);
assert.deepEqual(core.trustedItemsWatchRows({auctionIdentityVersion:2,rows:[second]}),[second]);
const interestsById = core.interestedUidsFromByAuction(interested);
const plan = core.planBazaarEndingWork({nowMs:now,characters:[first,second],interestedUidsByAuction:interestsById,prefsByUid:{},telegramChatIdByUid:{u1:'chat'},existingDocMarkerIds:new Set(),telegramMarkerStateById:{},appUrl:''});
assert.deepEqual(plan.telegramPlans.map(p=>p.auctionId),['101','202']);
assert.equal(plan.telegramPlans[1].level,800); assert.equal(plan.telegramPlans[1].server,'B');
assert.equal(plan.telegramPlans[1].questStates.sanguine,true);
const emptySecond = core.buildTelegramEndingMessage({...plan.telegramPlans[1],itemsValueRc:null}).text;
assert.ok(!emptySecond.includes('500 RC')); assert.ok(emptySecond.includes('Druid'));
const rows = select([first,second],'u1').map(c=>({auctionId:c.id,name:c.name,level:c.level,vocation:c.vocation,server:c.server,auctionEndMs:core.normalizeEndingMs(c.auctionEndTs),itemsValueRc:c.id==='101'?500:0,questStates:{soulwar:c.soulwarCompleted}}));
const bids=core.buildBidsMessages(rows,0,now).join('\n'); assert.ok(bids.includes('ID 101') && bids.includes('ID 202') && bids.includes('500 RC') && bids.includes('0 RC'));
assert.deepEqual(watched.interestedAuctionIdsFrom([{id:'101'}],[first,second]),['101']);
watched.rememberManualTotalForAuction('101',5,'u1');
watched.rememberManualTotalForAuction('202',7,'u2');
assert.deepEqual(watched.carryManualTotalsForward([{...first,manualTotalKk:999},{...second,manualTotalKk:999}],'u1').map(r=>r.manualTotalKk),[5,null]);
assert.deepEqual(watched.carryManualTotalsForward([{...first},{...second}],'u2').map(r=>r.manualTotalKk),[null,7]);
const legacy={'slayer|a':{goldKk:500},'101':{goldKk:4}};
assert.deepEqual(detail.reconcileQuestsViewOverrides(legacy,[{identityKey:'202',legacyKey:'202'}],now).next,legacy);
const base = {origin:'quest',name:'Slayer',vocation:'Knight',level:500,server:'A',url:'',endTs:1,valueKk:5,valueRc:500};
last.recordLastBidSnapshot('u1',{...base,auctionKey:'101',markedAtMs:1});
last.recordLastBidSnapshot('u1',{...base,auctionKey:'202',markedAtMs:2});
assert.equal(last.loadLastBidSnapshots('u1').length,2);
last.removeLastBidSnapshot('u1',{origin:'quest',auctionKey:'202',name:'Slayer',server:'A'});
assert.equal(last.loadLastBidSnapshots('u1')[0].auctionKey,'101');
const raw1={...first,bidRc:1000,itemsRc:500,soulwar:true,sanguine:false,crypt:null};
const raw2={...second,bidRc:2000,itemsRc:0,soulwar:false,sanguine:true,crypt:true};
const docs=[{ym:'2026-01',server:'A',auctions:{'101':stats.entryToTuple(raw1)}},{ym:'2026-01',server:'B',auctions:{'202':stats.entryToTuple(raw2)}}];
const result=stats.computeStatsFromMetricDocs(docs,stats.defaultHistoryFilters(),()=>null);
assert.equal(result.count,2); assert.equal(result.avgWinningBidRc,1500);
const filters=stats.defaultHistoryFilters(); filters.servers=['B'];
assert.equal(stats.computeStatsFromMetricDocs(docs,filters,()=>null).count,1);
assert.equal(docs[0].auctions['101'].i,500); assert.equal(docs[1].auctions['202'].i,0);
// Cenário inverso: antigo sem itens e novo com itens, sem associação por nome.
assert.equal(core.resolveItemsValueRc({personalized:core.auctionItemValue({'202':{rc:500}},'101'),fallbackTotalKk:null,coinRate:1}),null);
assert.equal(core.resolveItemsValueRc({personalized:core.auctionItemValue({'202':{rc:500}},'202'),fallbackTotalKk:null,coinRate:1}),null);
console.log('Identidade de leilões: testes locais passaram');
