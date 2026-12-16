// USD cents. Only these SKUs can ever grant access. Never derive terms from a client receipt.
export const catalog = Object.freeze({
  daily: 3, batch: 3, passDays: 7, passMinutes: 30, proMinutes: 80,
  pass: 499, monthly: 999, yearly: 9990, currency: "USD",
});
export const saving = catalog.monthly * 12 - catalog.yearly;
export const usd = cents => "$" + (cents / 100).toFixed(2);
export const minutesFor = seconds => {
  if (!Number.isFinite(seconds) || seconds <= 0) throw new RangeError("Invalid input length");
  return Math.ceil(seconds / 60);
};
