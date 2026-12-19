// Restricted compatibility profile for stock Wallpaper Engine clock/calendar
// text scripts.  The browser runtime intentionally never evaluates author
// JavaScript: it recognises this narrow profile and renders the same semantic
// result from a fresh Date instance.  All other SceneScript stays disabled.
export function createSceneTextRuntime() {
  const DENIED = /\b(?:eval|Function|import\s*\(|fetch|XMLHttpRequest|WebSocket|window|document|globalThis|thisScene|thisLayer|engine|localStorage|setTimeout|setInterval|while\s*\(|for\s*\()/;
  function analyze(script) {
    if (typeof script !== 'string' || !script.length || script.length > 12000 || DENIED.test(script) || !/new\s+Date\s*\(\s*\)/.test(script)) return null;
    if (/getHours\s*\(\)/.test(script) && /getMinutes\s*\(\)/.test(script) && /getSeconds\s*\(\)/.test(script) && /use24hFormat/.test(script) && /showSeconds/.test(script) && /delimiter/.test(script) && /slice\s*\(\s*-2\s*\)/.test(script) && /return\s+value/.test(script)) return 'clock';
    if (/date\.getDay\s*\(\)/.test(script) && /date\.getDate\s*\(\)/.test(script) && /date\.getMonth\s*\(\)/.test(script) && /date\.getFullYear\s*\(\)/.test(script) && /showDay/.test(script) && /monthFormat/.test(script) && /dayFormat/.test(script) && /useDelimiter/.test(script) && /addDelimiter/.test(script)) return /'S U N'/.test(script) ? 'calendar-spaced' : 'calendar-abbreviated';
    return null;
  }
  const textValue = (value, fallback = '') => typeof value === 'string' ? value : value == null ? fallback : String(value);
  const pad = (value) => ('00' + value).slice(-2);
  function calendar(profile, properties, date) {
    const property = (name, fallback) => Object.hasOwn(properties || {}, name) ? properties[name] : fallback;
    const delimiter = property('useDelimiter', false) == true ? textValue(property('addDelimiter', '/'), '/') : ' ';
    const newLine = property('alignVertical', false) == true ? '\n' : '';
    const monthFormat = Number(property('monthFormat', '1')); const dayFormat = Number(property('dayFormat', '1'));
    const spaced = profile === 'calendar-spaced';
    const numeric = ['1','2','3','4','5','6','7','8','9','10','11','12'];
    const shortMonths = spaced ? ['JAN','FEB','MAR','APR','MAY','JUN','JUL','AUG','SEP','OCT','NOV','DEC'] : [' JAN ',' FEB ',' MAR ',' APR ',' MAY ',' JUN ',' JUL ',' AUG ',' SEP ',' OCT ',' NOV ',' DEC '];
    const longMonths = ['January','February','March','April','May','June','July','August','September','October','November','December'];
    const months = monthFormat === 1 ? numeric : monthFormat === 2 ? shortMonths : longMonths;
    const shortDays = spaced ? ['S U N','M O N','T U E','W E D','T H U','F R I','S A T'] : ['Sun','Mon','Tue','Wed','Thu','Fri','\nSat'];
    const longDays = spaced ? ['S U N D A Y','M O N D A Y','T U E S D A Y','W E D N E S D A Y','T H U R S D A Y','F R I D A Y','S A T U R D A Y'] : ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','\nSaturday'];
    const days = dayFormat === 1 ? shortDays : longDays;
    if (property('showDay', false) == true) return days[date.getDay()];
    return date.getDate() + delimiter + months[date.getMonth()] + delimiter + date.getFullYear();
  }
  function evaluate(text, date = new Date()) {
    const definition = typeof text === 'string' ? { script: text } : (text || {}); const profile = analyze(definition.script); if (!profile) return null;
    const properties = definition.scriptproperties && typeof definition.scriptproperties === 'object' ? definition.scriptproperties : {};
    if (profile === 'clock') {
      let hours = date.getHours();
      if (!properties.use24hFormat) { hours %= 12; if (hours === 0) hours = 12; }
      const delimiter = textValue(properties.delimiter, ':');
      let value = '-' + pad(hours) + delimiter + pad(date.getMinutes()) + '-';
      if (properties.showSeconds) value += delimiter + pad(date.getSeconds());
      return value;
    }
    return calendar(profile, properties, date);
  }
  return { analyze, evaluate };
}
