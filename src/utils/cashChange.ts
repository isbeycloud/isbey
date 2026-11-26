export function cashDifferenceMinor(total: number, received: number) {
  return Math.round(received * 100) - Math.round(total * 100);
}

export function addCashDenomination(received: number | string, denomination: number) {
  return (cashDifferenceMinor(0, Number(received) || 0) + denomination * 100) / 100;
}
