/** Works in integer cents so totals never accumulate floating point error. */
export function lineTotal(unitPriceUsd: number, quantity: number): number {
  return (Math.round(unitPriceUsd * 100) * quantity) / 100;
}

export function sumUsd(amounts: number[]): number {
  return amounts.reduce((cents, amount) => cents + Math.round(amount * 100), 0) / 100;
}
