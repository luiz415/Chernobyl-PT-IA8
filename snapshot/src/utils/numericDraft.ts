/** Sintaxe de edição: vazio e separador ao final são rascunhos, não valores salvos. */
export function isUnsignedDecimalDraft(value: string, decimalPlaces: number): boolean {
  if (!Number.isInteger(decimalPlaces) || decimalPlaces < 0) return false;
  if (decimalPlaces === 0) return /^\d*$/.test(value);
  return new RegExp(`^\\d*(?:[.,]\\d{0,${decimalPlaces}})?$`).test(value);
}

/** Rejeita a edição inteira (inclusive colagem), sem remover caracteres silenciosamente. */
export function acceptDecimalDraft(input: HTMLInputElement, previous: string, decimalPlaces: number): boolean {
  if (isUnsignedDecimalDraft(input.value, decimalPlaces)) return true;
  const attempted = input.value;
  const end = input.selectionStart ?? attempted.length;
  let prefix = 0;
  while (prefix < previous.length && prefix < attempted.length && previous[prefix] === attempted[prefix]) prefix++;
  let suffix = 0;
  while (suffix < previous.length - prefix && suffix < attempted.length - prefix && previous[previous.length - 1 - suffix] === attempted[attempted.length - 1 - suffix]) suffix++;
  const cursor = Math.min(previous.length, end <= prefix ? end : end >= attempted.length - suffix ? previous.length - (attempted.length - end) : prefix);
  input.value = previous;
  try { input.setSelectionRange(cursor, cursor); } catch { /* tipo sem seleção */ }
  return false;
}
