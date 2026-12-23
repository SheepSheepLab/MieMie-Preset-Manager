// SPDX-License-Identifier: GPL-3.0-or-later
// Adapted from MieMie Story Director 1.1.0 product-identity.js; original contributors retain attribution.
// Display names are independent of protocol, script and historical storage identity.
const DIRECTOR_PRODUCT = Object.freeze({
  name: '咩咩故事导演',
  version: '1.1.0',
  englishName: 'MieMie Story Director',
  launcherName: '咩咩导演',
  repository: 'https://github.com/SheepSheepLab/MieMie-Story-Director',
});

const DIRECTOR_IDENTITIES = Object.freeze({
  productId: 'miemie.story-director',
  scriptId: 'fc2d2ead-68af-43fc-904d-a72ece07277b',
  settings: 'meeme_story_planner_v1',
  apiKey: 'meeme_story_director_api_key_v1',
  runtimeMarker: '__meemeStoryPlanner',
  promptFileType: 'meeme-director-requirements',
  promptFileVersion: 1,
  dock: 'miemie_story_director_dock_v1',
});

module.exports = {DIRECTOR_PRODUCT};
