// SPDX-License-Identifier: GPL-3.0-or-later
// A synthetic saved native route, with no direct browser requests or real credentials.
module.exports = (maxTokens, source='custom', model='fixture') => ({
  maxTokens,
  requestHeaders: () => ({ 'Content-Type':'application/json' }),
  resolveRoutes: async () => [{
    id:'saved', identity:'fixture', name:'Fixture', source, model, native:true, keys:[],
    build: request => ({ ...request, chat_completion_source:source }),
  }],
});
