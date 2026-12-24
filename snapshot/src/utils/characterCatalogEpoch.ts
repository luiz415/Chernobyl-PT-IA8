// A geração é capturada antes da leitura dos personagens e permanece fixa
// durante a sessão. Nunca substituir por uma geração mais recente sem reler
// os dados, pois um rascunho antigo poderia sobrescrever uma migração.
export interface CharacterCatalogEpoch { uid:string; generation:number }
export function parseCharacterCatalogEpoch(uid:string, raw:unknown):CharacterCatalogEpoch | null {
  if (!uid || !raw || typeof raw!=="object" || Array.isArray(raw)) return null;
  const data=raw as Record<string,unknown>;
  if (data.characterEpochRequired !== true || typeof data.characterCatalogEpoch!=="number" || !Number.isSafeInteger(data.characterCatalogEpoch) || data.characterCatalogEpoch<1) return null;
  return {uid,generation:data.characterCatalogEpoch};
}
export function stampCharacterCatalogEpoch<T extends Record<string,unknown>>(payload:T, epoch:CharacterCatalogEpoch | null, uid:string, nonce:string):T & {characterCatalogEpoch?:number;catalogWriteNonce?:string} {
  if (!epoch || epoch.uid!==uid) return payload;
  if (!nonce || nonce.length>128) throw new Error("Não foi possível identificar a gravação de personagens.");
  return {...payload,characterCatalogEpoch:epoch.generation,catalogWriteNonce:nonce};
}
