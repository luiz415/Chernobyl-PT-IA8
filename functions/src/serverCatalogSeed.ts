import { catalogNameId, catalogNameKey } from "./serverCatalogCore.js";

type Pvp = "Open PVP" | "Retro PVP" | "Non PVP";
export interface SeedServer { id:string; name:string; aliases:string[]; active:boolean; successorId:string|null; pvpType:Pvp|null; transferOpen:boolean|null }
export interface SeedName { id:string; nameKey:string; serverId:string; reserved?:boolean }

/** Baseline versionado do catálogo legado; não implica valor financeiro. */
export function buildInitialServerCatalog(): {servers:SeedServer[]; names:SeedName[]} {
  const servers: SeedServer[] = [
    ["asterian_1","Asterian 1","Non PVP",false,["Asterian I"]],
    ["asterian_2","Asterian 2","Non PVP",false,["Asterian II"]],
    ["asterian_3","Asterian 3","Non PVP",false,["Asterian III"]],
    ["asterian_4","Asterian 4","Non PVP",false,["Asterian IV"]],
    ["asterian_5","Asterian 5","Non PVP",false,["Asterian V"]],
    ["auroria","Auroria","Open PVP",true,[]], ["belaria","Belaria","Open PVP",true,[]],
    ["bellum","Bellum","Retro PVP",true,[]], ["dominum","Dominum","Retro PVP",false,[]],
    ["drakaria","Drakaria","Open PVP",false,[]], ["eldrian","Eldrian","Non PVP",false,[]],
    ["elysian","Elysian","Non PVP",true,[]], ["infernum","Infernum","Retro PVP",false,[]],
    ["lunarian","Lunarian","Non PVP",true,[]], ["malveria","Malveria","Open PVP",false,[]],
    ["mystian","Mystian","Non PVP",true,[]], ["obsidian","Obsidian","Non PVP",false,[]],
    ["solarian","Solarian","Non PVP",true,[]], ["tenebrium","Tenebrium","Retro PVP",false,["Tormentum"]],
    ["vesperia","Vesperia","Open PVP",true,[]],
  ].map(([id,name,pvpType,transferOpen,aliases]) => ({id:`legacy_${id}`,name:name as string,pvpType:pvpType as Pvp,transferOpen:transferOpen as boolean,aliases:aliases as string[],active:true,successorId:null}));
  // As origens conhecidas permanecem distintas; atributos históricos que o
  // sistema não registrou são null, nunca inferidos do servidor de destino.
  const old: Array<[string,string,string,string[]]> = [
    ["spectrum","Spectrum","bellum",[]], ["serenian","Serenian","eldrian",[]],
    ["halorian","Halorian","eldrian",[]], ["etherian","Etherian","obsidian",[]],
    ["divinian","Divinian","obsidian",[]],
    ["grimoria_i","Grimoria I","drakaria",["Grimoria 1","Grimoria 01"]],
    ["grimoria_ii","Grimoria II","malveria",["Grimoria 2","Grimoria 02"]],
    ["grimoria_iii","Grimoria III","drakaria",["Grimoria 3","Grimoria 03"]],
    ["grimoria_iv","Grimoria IV","malveria",["Grimoria 4","Grimoria 04"]],
  ];
  for (const [id,name,destination,aliases] of old) servers.push({id:`historical_${id}`,name,aliases,active:false,successorId:`legacy_${destination}`,pvpType:null,transferOpen:null});
  const names:SeedName[] = [], seen = new Set<string>(), ids = new Set<string>();
  for (const server of servers) {
    if (ids.has(server.id)) throw new Error("ID duplicado no catálogo inicial.");
    ids.add(server.id);
    for (const label of [server.name,...server.aliases]) {
      const nameKey = catalogNameKey(label), id = catalogNameId(label);
      if (seen.has(id)) throw new Error("Alias duplicado no catálogo inicial.");
      seen.add(id); names.push({id,nameKey,serverId:server.id});
    }
  }
  // Infernum 1/2/3 possuem mais de um sucessor possível; reservar sem resolver.
  for (const label of ["Infernum 1","Infernum 01","Infernum I","Infernum 2","Infernum 02","Infernum II","Infernum 3","Infernum 03","Infernum III"]) {
    const id = catalogNameId(label);
    if (seen.has(id)) throw new Error("Nome reservado duplicado.");
    seen.add(id); names.push({id,nameKey:catalogNameKey(label),serverId:"__reserved__",reserved:true});
  }
  for (const server of servers) if (server.successorId && !ids.has(server.successorId)) throw new Error("Sucessor ausente.");
  return {servers,names};
}
