const rupees = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", minimumFractionDigits: 0, maximumFractionDigits: 2 });

/** ₹1,20,000, with paise only when there are any. */
export const formatMoney = (amount: number) => (Number.isInteger(amount) ? rupees.format(amount) : rupees.format(amount).replace(/\.(\d)$/, ".$10"));
