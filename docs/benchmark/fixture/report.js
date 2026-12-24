'use strict';

const { normalize } = require('./normalize');
const { replay } = require('./replay');

function report(stock, events, at) {
  return replay(stock, normalize(events), at);
}

module.exports = { report };
