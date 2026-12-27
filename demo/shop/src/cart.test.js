const test = require('node:test');
const assert = require('node:assert');
const { summary } = require('./cart');
test('adds up an order', () => { assert.strictEqual(summary([{ price: 4.5, quantity: 2 }, { price: 3, quantity: 1 }]), '2 items, 12.00'); });
test('an empty order costs nothing', () => { assert.strictEqual(summary([]), '0 items, 0.00'); });
