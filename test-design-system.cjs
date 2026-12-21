const fs=require('fs'),assert=require('assert');
const css=fs.readFileSync('src/design-system.css','utf8');
const pref=fs.readFileSync('src/preferences.js','utf8');
assert(css.includes('--radius:14px')&&css.includes('--radius-sm:10px'),'radius scale');
assert(css.includes('--well:none'),'no neumorphic inset');
assert(css.includes('.btn-primary')&&css.includes('.btn-ghost'),'button hierarchy');
assert(css.includes('#fab-dock'),'dock unified');
assert(pref.indexOf('design-system.css')>pref.indexOf('ui-fix.css'),'design system loads last');
console.log('design-system ok');
