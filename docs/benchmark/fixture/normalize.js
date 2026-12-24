'use strict';

function normalize(events) {
  return events.slice().sort((a, b) => a.at - b.at);
}

module.exports = { normalize };
