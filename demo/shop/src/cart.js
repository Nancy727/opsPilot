/** Order totals for the demo shop. */
function summary(items) {
  const order = { count: items.length, total: items.reduce((sum, item) => sum + item.price * item.quantity, 0) };
  return `${order.count} items, ${order.total.toFixed(2)}`;
}
module.exports = { summary };
