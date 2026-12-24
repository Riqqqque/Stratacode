'use strict';

function replay(stock, sorted, at) {
  const rows = stock.map(([sku, n]) => [sku, n, 0, 0]);
  return { rows, active: [], rejected: [] };
}

module.exports = { replay };
